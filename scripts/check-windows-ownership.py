"""Compile real Windows ownership boundaries in an isolated source copy."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import posixpath
import re
import subprocess
import sys
import tempfile
import time

if not __debug__:
    raise RuntimeError("Ownership controls require Python assertions")

ROOT = Path(__file__).resolve().parents[1]
NATIVE = ROOT / "apps/desktop/src-tauri"
PROBE = "probes/ownership-check.rs"
SERVER = "src/windows_server_process.rs"
DESTRUCTOR = """impl Drop for WindowsServerProcess<'_> {
    fn drop(&mut self) {
        // Drop checking retains the borrowed data, resources and environment
        // through supported shutdown, including error and unwind paths.
        let _ = self.stop();
    }
}
"""
PRELUDE = """#[cfg(not(windows))]
compile_error!("Windows compiler target required");
use essential_budget_desktop::{
    local_environment::LocalEnvironment,
    local_libpq::LocalDatabaseResources,
    local_secrets::DatabaseSecretStore,
    windows_supervisor::WindowsSetup,
    local_installation::{persist, finish_pending, split_ownership, InstallationWriter},
    local_storage::LocalStorageLock,
    windows_data_directory::WindowsDataDirectory,
    windows_locations::{WindowsInstallationLocations, WindowsInstallationAccess},
    windows_resources::WindowsPreparedResources,
    windows_server_process::WindowsServerProcess,
};
use essential_budget_native::{DatabaseSecret, LocalInstallation};
use std::sync::atomic::AtomicBool;
fn main() {}
"""
LIFETIME = """
pub fn verify_order(
    locations: WindowsInstallationLocations,
    resources: WindowsPreparedResources,
    environment: Box<LocalEnvironment>,
    password: DatabaseSecret,
) -> Result<(), &'static str> {
    let data = WindowsDataDirectory::reopen(locations.selected())?;
    CREATE
    ORDER
    Ok(())
}
"""


GENERATOR = "scripts/build-local-baseline.ts"
# Static and re-export specifiers. A relative one names a source the copy must hold; `zod` is
# copied as files below and `node:` modules are built in, so any other package is refused.
SPECIFIER = re.compile(r"""\b(?:from|import)\s*["']([^"']+)["']""")


def generator_sources():
    """The baseline generator and every source it reaches through relative imports."""
    pending, found = [GENERATOR], set()
    while pending:
        name = pending.pop()
        if name in found:
            continue
        path = ROOT / name
        assert path.is_file() and not path.is_symlink(), "Baseline generator source missing: " + name
        found.add(name)
        specifiers = SPECIFIER.findall(path.read_text(encoding="utf-8"))
        assert specifiers or name != GENERATOR, "Baseline generator imports were not found"
        for specifier in specifiers:
            if specifier == "zod" or specifier.startswith("node:"):
                continue
            assert specifier.startswith("./") or specifier.startswith("../"), \
                "Baseline generator imports a package the copy lacks: " + specifier
            target = posixpath.normpath(posixpath.join(posixpath.dirname(name), specifier))
            assert not target.startswith("../"), "Baseline generator imports outside the repository"
            pending.append(re.sub(r"\.js$", ".ts", target))
    return sorted(found)


def check_diagnostics(messages, returncode, expected, statement):
    errors = [item["message"] for item in messages
              if item.get("reason") == "compiler-message" and item["message"]["level"] == "error"]
    if expected is None:
        assert returncode == 0 and not errors, "Valid ownership order did not compile"
        assert any(item.get("reason") == "compiler-artifact" and
                   item["target"]["name"] == "ownership-check" for item in messages), "Missing checked fixture artifact"
        return
    assert returncode != 0 and len(errors) == 1, "Expected exactly one ownership error"
    error = errors[0]
    assert error.get("code", {}).get("code") == expected, "Unexpected compiler error"
    assert any(span["is_primary"] and span["file_name"].replace("\\", "/") == PROBE and
               any(statement in line["text"] for line in span["text"])
               for span in error["spans"]), "Ownership error did not identify the intended statement"


def run(target):
    (ROOT / ".local").mkdir(exist_ok=True)
    output = Path(tempfile.mkdtemp(prefix="windows-ownership-", dir=ROOT / ".local"))
    receipt = {"status": "running", "target": target, "checks": [], "startedAt": time.time()}

    def publish():
        pending = output / "result.pending"
        with pending.open("w", encoding="utf-8") as destination:
            destination.write(json.dumps(receipt, indent=2) + "\n")
            destination.flush()
            os.fsync(destination.fileno())
        pending.replace(output / "result.json")

    publish()
    print("Ownership receipts:", output.relative_to(ROOT).as_posix(), flush=True)
    try:
        gate_inputs = {name: (ROOT / name).read_bytes() for name in [
            "scripts/check-windows-ownership.py", "scripts/check-windows-ownership-controls.py",
            "scripts/run-windows-ownership.mjs", "package.json", "apps/desktop/package.json",
            "turbo.json", ".github/workflows/validate.yml", "rust-toolchain.toml",
        ]}
        receipt["gateInputs"] = {name: hashlib.sha256(content).hexdigest() for name, content in gate_inputs.items()}
        # Only handwritten package inputs enter the copy, never prepared database
        # resources, credentials, previous receipts, or a target directory.
        names = ["Cargo.toml", "Cargo.lock", "build.rs", "native/Cargo.toml", "native/Cargo.lock",
                 "native/assets/postgresql-policy.json", "native/assets/local-initialize.sql"]
        for directory in ["src", "probes", "native/src"]:
            names.extend(path.relative_to(NATIVE).as_posix() for path in sorted((NATIVE / directory).rglob("*.rs")))
        inputs = {}
        for name in names:
            path = NATIVE / name
            assert path.is_file() and not path.is_symlink(), "Source input must be a regular file"
            inputs[name] = path.read_bytes()
        assert PROBE not in inputs, "Ownership fixture must not replace an existing input"
        receipt["inputs"] = {name: hashlib.sha256(content).hexdigest() for name, content in sorted(inputs.items())}
        # The generator's sources are derived from its imports, so a new import enters the copy.
        baseline_names = generator_sources() + ["supabase/migrations.json", "package.json", "bun.lock"]
        baseline_names.extend(path.relative_to(ROOT).as_posix() for path in sorted((ROOT / "supabase/migrations").iterdir()))
        baseline = {name: (ROOT / name).read_bytes() for name in baseline_names}
        # Copy the checked generator's sole package dependency as ordinary files,
        # so the gate needs no Windows symlink privilege or network installation.
        dependency = ROOT / "node_modules/zod"
        assert dependency.is_dir(), "Frozen dependencies must be installed"
        for path in sorted(dependency.rglob("*")):
            if path.is_file():
                baseline["node_modules/zod/" + path.relative_to(dependency).as_posix()] = path.read_bytes()
        receipt["baselineInputs"] = {name: hashlib.sha256(content).hexdigest() for name, content in sorted(baseline.items())}
        with tempfile.TemporaryDirectory(prefix="source-", dir=output) as directory:
            workspace = Path(directory)
            source = workspace / "apps/desktop/src-tauri"
            for name, content in baseline.items():
                path = workspace / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(content)
            for name, content in inputs.items():
                path = source / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(content)
            manifest = inputs["Cargo.toml"] + b'\n[[bin]]\nname = "ownership-check"\npath = "probes/ownership-check.rs"\ntest = false\n'
            (source / "Cargo.toml").write_bytes(manifest)
            # Run the generator the crate's build script runs, so its own error is reported here;
            # the build script reports only that generation failed.
            generated = subprocess.run(["bun", "run", "--silent", GENERATOR], cwd=workspace, capture_output=True)
            if generated.returncode != 0:
                sys.stderr.write(generated.stderr.decode("utf-8", "replace")[-8000:])
            assert generated.returncode == 0 and generated.stdout, "Local baseline generation failed in the source copy"
            target_directory = Path(os.environ.get("CARGO_TARGET_DIR", str(NATIVE / "target"))).resolve()
            environment = {**os.environ, "CARGO_TARGET_DIR": str(target_directory),
                           "CARGO_NET_OFFLINE": "true"}

            # The supervisor has an additional feature dependency. Its private
            # helpers must not break the resource-only package/preparation path.
            minimal = subprocess.run([
                "cargo", "clippy", "--target", target, "--locked", "--offline", "--no-default-features",
                "--features", "resource-tools", "--lib", "--bin", "essential-budget-resources",
                "--message-format=json", "--", "-D", "warnings",
            ], cwd=source, env=environment, capture_output=True, text=True, timeout=300)
            (output / "resource-only.stdout").write_text(minimal.stdout, encoding="utf-8")
            (output / "resource-only.stderr").write_text(minimal.stderr, encoding="utf-8")
            receipt["resourceOnly"] = {"exitCode": minimal.returncode, "verified": False}
            publish()
            assert minimal.returncode == 0, "Resource-only Windows configuration failed"
            messages = [json.loads(line) for line in minimal.stdout.splitlines()]
            assert not any(item.get("reason") == "compiler-message" and item["message"]["level"] == "error" for item in messages)
            artifacts = {item["target"]["name"] for item in messages if item.get("reason") == "compiler-artifact"}
            assert {"essential_budget_desktop", "essential-budget-resources"} <= artifacts, "Resource-only artifacts unavailable"
            receipt["resourceOnly"]["verified"] = True
            publish()

            def check(name, body, expected=None, statement=""):
                text = PRELUDE + body.replace("; ", ";\n    ")
                (source / PROBE).write_text(text, encoding="utf-8")
                (output / (name + ".rs")).write_text(text, encoding="utf-8")
                started = time.monotonic()
                result = subprocess.run([
                    "cargo", "check", "--target", target, "--locked", "--offline", "--no-default-features",
                    "--features", "resource-tools,local-baseline", "--bin", "ownership-check", "--message-format=json",
                ], cwd=source, env=environment, capture_output=True, text=True, timeout=300)
                # Private compiler output is retained even when validation fails.
                (output / (name + ".stdout")).write_text(result.stdout, encoding="utf-8")
                (output / (name + ".stderr")).write_text(result.stderr, encoding="utf-8")
                item = {"case": name, "exitCode": result.returncode, "expected": expected or "compile",
                        "seconds": round(time.monotonic() - started, 3), "verified": False}
                receipt["checks"].append(item)
                publish()
                messages = [json.loads(line) for line in result.stdout.splitlines()]
                try:
                    check_diagnostics(messages, result.returncode, expected, statement)
                except AssertionError:
                    # CI keeps no receipts, so a refused control prints why the compiler refused it.
                    errors = [item["message"] for item in messages
                              if item.get("reason") == "compiler-message" and item["message"]["level"] == "error"]
                    for error in errors:
                        print(error.get("rendered") or error["message"], file=sys.stderr, flush=True)
                    if not errors:
                        print(result.stderr[-8000:], file=sys.stderr, flush=True)
                    raise
                item["verified"] = True
                publish()
                print("Verified ownership control:", name, flush=True)

            constructions = {
                "created": "let server = WindowsServerProcess::start(&resources, &data, &environment, 5432)?;",
                "adopted": "let (server, _identity) = WindowsServerProcess::adopt(&resources, &data, &environment, &password)?;",
            }
            for label, construction in constructions.items():
                body = LIFETIME.replace("CREATE", construction)
                check(label + "-valid", body.replace("ORDER", "drop(server); drop(data); locations.release()?; drop(resources); drop(environment);"))
                for owner in ["locations", "resources", "data", "environment"]:
                    statement = f"drop({owner});"
                    check(label + "-early-" + owner, body.replace("ORDER", statement), "E0505", statement)

            # An unused borrowed value without Drop can release its borrow early.
            # Prove the rejection above is due to the actual shutdown destructor,
            # then restore it and require the same exact errors again.
            original = inputs[SERVER].decode("utf-8")
            assert original.count(DESTRUCTOR) == 1, "Shutdown destructor control requires source review"
            try:
                (source / SERVER).write_text(original.replace(DESTRUCTOR, ""), encoding="utf-8")
                for label, construction in constructions.items():
                    for owner in ["locations", "resources", "data", "environment"]:
                        check(label + "-missing-destructor-" + owner,
                              LIFETIME.replace("CREATE", construction).replace("ORDER", f"drop({owner});"))
            finally:
                (source / SERVER).write_bytes(inputs[SERVER])
            for label, construction in constructions.items():
                for owner in ["locations", "resources", "data", "environment"]:
                    statement = f"drop({owner});"
                    check(label + "-restored-" + owner,
                          LIFETIME.replace("CREATE", construction).replace("ORDER", statement), "E0505", statement)

            for operation in ["persist", "finish_pending"]:
                body = """
pub fn publish(lease: LEASE, next: &LocalInstallation) -> Result<(), &'static str> {
    OPERATION(lease, next)
}
""".replace("OPERATION", operation)
                check(operation + "-exclusive", body.replace("LEASE", "&mut LocalStorageLock"))
                check(operation + "-shared", body.replace("LEASE", "&LocalStorageLock"), "E0308", operation + "(lease, next)")

            for label, construction in constructions.items():
                body = LIFETIME.replace("locations: WindowsInstallationLocations", "mut locations: WindowsInstallationLocations")
                body = body.replace("    password: DatabaseSecret,", "    password: DatabaseSecret,\n    next: &LocalInstallation,")
                body = body.replace("let data = WindowsDataDirectory::reopen(locations.selected())?;", "let mut access = locations.access();\n    let data = WindowsDataDirectory::reopen(access.storage())?;")
                check(label + "-writer-with-live-server", body.replace("CREATE", construction).replace("ORDER", "access.persist(next)?; drop(server); drop(data); locations.release()?;"))

            for owner in ["InstallationWriter", "WindowsInstallationAccess"]:
                for operation in ["persist", "finish_pending"]:
                    body = "pub fn write(writer: &MUT OWNER<'_>, next: &LocalInstallation) -> Result<(), &'static str> { writer.OPERATION(next) }"
                    body = body.replace("OWNER", owner).replace("OPERATION", operation)
                    check(owner + "-" + operation + "-exclusive", body.replace("MUT", "mut"))
                    check(owner + "-" + operation + "-shared", body.replace("MUT", ""), "E0596", "writer." + operation + "(next)")

            writer_cases = [
                ("unique-writer", "pub fn check(lease: &mut LocalStorageLock, next: &LocalInstallation) -> Result<(), &'static str> { let (_, mut first) = split_ownership(lease); let (_, mut second) = split_ownership(lease); first.persist(next)?; second.persist(next) }", "E0499", "let (_, mut second) = split_ownership(lease)"),
                ("shared-lease-split", "pub fn check(lease: &LocalStorageLock) { let _ = split_ownership(lease); }", "E0308", "split_ownership(lease)"),
                ("writer-not-clone", "pub fn check(writer: InstallationWriter<'_>) { let _ = writer.clone(); }", "E0599", "writer.clone()"),
                ("access-not-clone", "pub fn check(access: WindowsInstallationAccess<'_>) { let _ = access.clone(); }", "E0599", "access.clone()"),
                ("unique-access", "pub fn check(locations: &mut WindowsInstallationLocations, next: &LocalInstallation) -> Result<(), &'static str> { let mut first = locations.access(); let mut second = locations.access(); first.persist(next)?; second.persist(next) }", "E0499", "let mut second = locations.access()"),
                ("direct-writer-overlap", "pub fn check(lease: &mut LocalStorageLock, next: &LocalInstallation) -> Result<(), &'static str> { let (_, mut writer) = split_ownership(lease); persist(lease, next)?; writer.persist(next) }", "E0499", "persist(lease, next)"),
                ("direct-access-overlap", "pub fn check(locations: &mut WindowsInstallationLocations, next: &LocalInstallation) -> Result<(), &'static str> { let mut access = locations.access(); persist(locations.selected_mut(), next)?; access.persist(next) }", "E0499", "persist(locations.selected_mut(), next)"),
                ("lease-before-writer", "pub fn check(mut lease: LocalStorageLock, next: &LocalInstallation) -> Result<(), &'static str> { let (_, mut writer) = split_ownership(&mut lease); lease.release()?; writer.persist(next) }", "E0505", "lease.release()"),
                ("writer-reacquire", "pub fn check(lease: &mut LocalStorageLock, next: &LocalInstallation) -> Result<(), &'static str> { { let (_, mut first) = split_ownership(lease); first.persist(next)?; } let (_, mut second) = split_ownership(lease); second.persist(next) }", None, ""),
                ("access-reacquire", "pub fn check(locations: &mut WindowsInstallationLocations, next: &LocalInstallation) -> Result<(), &'static str> { { let mut first = locations.access(); first.persist(next)?; } let mut second = locations.access(); second.persist(next) }", None, ""),
            ]
            for case, body, expected, statement in writer_cases:
                check(case, body, expected, statement)
            for getter in ["storage", "resource_lease"]:
                body = "pub fn check(mut locations: WindowsInstallationLocations) -> Result<(), &'static str> { let access = locations.access(); let lease = access.GETTER(); locations.release()?; lease.directory(); Ok(()) }".replace("GETTER", getter)
                check(getter + "-locations-retained", body, "E0505", "locations.release()")

            supervisor_body = """
pub fn supervise(mut locations: WindowsInstallationLocations, environment: Box<LocalEnvironment>,
    packaged: LocalDatabaseResources<'_>, secrets: &impl DatabaseSecretStore,
    cancelled: &AtomicBool) -> Result<(), &'static str> {
    let mut setup = WindowsSetup::prepare(&mut locations, packaged, &environment, secrets, cancelled, |_| ())?;
    let supervisor = setup.start(cancelled, |_| ())?;
    ORDER
    Ok(())
}
"""
            for name, order, expected, statement in [
                ("normal-order", "supervisor.shutdown()?; drop(setup); locations.release()?;", None, ""),
                ("bootstrap-while-held", "supervisor.check_ready()?; let _ = supervisor.bootstrap()?; drop(supervisor); drop(setup); locations.release()?;", None, ""),
                ("setup-before-server", "drop(setup); drop(supervisor);", "E0505", "drop(setup)"),
                ("locations-before-server", "drop(locations); drop(supervisor);", "E0505", "drop(locations)"),
                ("environment-before-server", "drop(environment); drop(supervisor);", "E0505", "drop(environment)"),
                ("second-server", "let other = setup.start(cancelled, |_| ())?; drop(supervisor); drop(other);", "E0499", "let other = setup.start"),
                ("second-writer", "let access = locations.access(); drop(supervisor); let _ = access.inspect()?;", "E0499", "let access = locations.access"),
                ("release-roots", "locations.release()?; drop(supervisor);", "E0505", "locations.release()"),
            ]:
                check("supervisor-" + name, supervisor_body.replace("ORDER", order), expected, statement)

            for name, content in baseline.items():
                assert (workspace / name).read_bytes() == content, "Baseline copy changed during controls"
                assert (ROOT / name).read_bytes() == content, "Baseline input changed during controls"
            receipt["baselineInputsUnchanged"] = True
            for name, content in inputs.items():
                assert (source / name).read_bytes() == (manifest if name == "Cargo.toml" else content), "Control source was not restored"
                assert (NATIVE / name).read_bytes() == content, "Production input changed during ownership controls"
            receipt["sourceRestored"] = True
            receipt["productionInputsUnchanged"] = True
            for name, content in gate_inputs.items():
                assert (ROOT / name).read_bytes() == content, "Gate input changed during ownership controls"
            receipt["gateInputsUnchanged"] = True
        receipt["temporarySourceAbsent"] = not source.exists()
        assert receipt["temporarySourceAbsent"], "Temporary compiler source remains"
        receipt["status"] = "passed"
    except BaseException as error:
        receipt["status"] = "failed"
        receipt["errorType"] = type(error).__name__
        raise
    finally:
        receipt["finishedAt"] = time.time()
        publish()
    print(f"All {len(receipt['checks'])} Windows ownership controls passed", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--target", choices=["x86_64-pc-windows-msvc", "x86_64-pc-windows-gnu"], default="x86_64-pc-windows-msvc")
    run(parser.parse_args().target)
