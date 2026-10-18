"""Measure native unit coverage and prove rejection controls in disposable copies."""

import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile


package = Path(__file__).resolve().parent
workspace = package.parents[1]
toolchain = "nightly-2026-10-14"
metrics = ("regions", "branches", "functions", "lines")


class CoverageFailure(Exception):
    pass


def measure(source, inventory, output, test_filter=None, cargo_target=None):
    output.mkdir()
    actual = set()
    for directory, children, names in os.walk(source):
        if Path(directory) == source:
            children[:] = [name for name in children if name not in {"target", "resources"}]
        for name in names:
            if name.endswith(".rs"):
                actual.add((Path(directory) / name).relative_to(source).as_posix())
    if inventory.get("schemaVersion") != 1 or not isinstance(inventory.get("files"), dict):
        raise CoverageFailure("Invalid native source inventory")
    files = inventory["files"]
    if set(files) != actual or any(
        kind not in {"pure", "unit-test", "fixture", "wiring"} for kind in files.values()
    ):
        raise CoverageFailure("Native source classification is incomplete")
    pure = sorted(source / name for name, kind in files.items() if kind == "pure")
    if not pure or any(path.is_symlink() or not path.is_file() for path in pure):
        raise CoverageFailure("Native pure source inventory is empty or invalid")
    # Compile every classified pure source, even if no runtime/test module imports it.
    harness = output / "unit-harness.rs"
    # Retain module names so measured modules share the production policy graph.
    # Refuse ambiguous module names instead of silently measuring different code.
    names = [path.stem for path in pure]
    if len(set(names)) != len(names) or any(not name.isidentifier() for name in names):
        raise CoverageFailure("Native pure module names are ambiguous")
    harness.write_text("\n".join(
        f'#[path = {json.dumps(str(path), ensure_ascii=False)}] pub mod {path.stem};'
        for path in pure
    ) + "\n")
    if cargo_target is None:
        binary = output / "unit-tests"
        subprocess.run([
            "rustc", "+" + toolchain, "--test", "--crate-name", "native_probe_unit",
            "--edition=2021", "-C", "instrument-coverage", "-C", "link-dead-code",
            "-Z", "coverage-options=branch", str(harness), "-o", str(binary),
        ], check=True)
    else:
        # Preserve the production dependency graph and exact lock. Only the
        # library entry changes to include every classified pure source.
        manifest = (source / "Cargo.toml").read_text()
        if "[lib]" in manifest or "[workspace]" in manifest:
            raise CoverageFailure("Native coverage harness requires an explicit isolated library owner")
        (output / "Cargo.toml").write_text(manifest + '\n[lib]\npath = "unit-harness.rs"\n')
        shutil.copyfile(source / "Cargo.lock", output / "Cargo.lock")
        built = subprocess.run([
            "cargo", "+" + toolchain, "test", "--manifest-path", str(output / "Cargo.toml"),
            "--lib", "--no-run", "--locked", "--offline", "--message-format=json",
        ], check=True, capture_output=True, text=True, env={
            **os.environ,
            "CARGO_TARGET_DIR": str(cargo_target),
            "RUSTFLAGS": "-C instrument-coverage -C link-dead-code -Z coverage-options=branch",
        })
        artifacts = [json.loads(line) for line in built.stdout.splitlines()]
        executables = [item["executable"] for item in artifacts if item.get("reason") == "compiler-artifact"
                       and item.get("profile", {}).get("test") and item.get("executable")]
        if len(executables) != 1:
            raise CoverageFailure("Native unit harness executable is ambiguous")
        binary = Path(executables[0])
    raw = output / "unit.profraw"
    subprocess.run(
        [str(binary), *([test_filter] if test_filter else [])], check=True,
        env={**os.environ, "LLVM_PROFILE_FILE": str(raw)},
    )
    target_lib = Path(subprocess.check_output(
        ["rustc", "+" + toolchain, "--print", "target-libdir"], text=True,
    ).strip())
    llvm = target_lib.parent / "bin"
    profile = output / "unit.profdata"
    subprocess.run([
        str(llvm / "llvm-profdata"), "merge", "-sparse", str(raw), "-o", str(profile),
    ], check=True)
    report = subprocess.check_output([
        str(llvm / "llvm-cov"), "export", str(binary),
        "-instr-profile=" + str(profile), *map(str, pure),
    ], text=True)
    (output / "report.json").write_text(report)
    observed = {
        Path(item["filename"]).resolve(): item["summary"]
        for data in json.loads(report)["data"] for item in data["files"]
    }
    if set(observed) != set(pure):
        raise CoverageFailure("Native report omitted or added measured source")
    failures = []
    for path in pure:
        summary = observed[path]
        for metric in metrics:
            value = summary[metric]
            print(f"{path.relative_to(source)} {metric}: {value['covered']}/{value['count']}")
            if value["covered"] != value["count"] or (
                metric in {"functions", "lines", "regions"} and value["count"] == 0
            ):
                failures.append(f"{path.relative_to(source)}: {metric}")
    if failures:
        raise CoverageFailure("Native unit coverage is incomplete: " + ", ".join(failures))
    return {
        path.relative_to(workspace).as_posix(): {
            metric: {key: observed[path][metric][key] for key in ("count", "covered", "percent")}
            for metric in metrics
        }
        for path in pure
    }


def verify_owner(source, inventory_path, work, test_filter, cargo=False):
    work.mkdir()
    inventory = json.loads(inventory_path.read_text())
    cargo_target = work / "target" if cargo else None
    report = measure(source, inventory, work / "baseline", cargo_target=cargo_target)
    controls = (
        ("uncovered-branch", "Native unit coverage is incomplete"),
        ("unimported-pure", "Native unit coverage is incomplete"),
        ("unclassified-source", "Native source classification is incomplete"),
        ("unclassified-root-source", "Native source classification is incomplete"),
    )
    for name, expected in controls:
        copy = work / name
        shutil.copytree(source, copy, ignore=shutil.ignore_patterns("target", "resources", "gen"))
        classification = json.loads(json.dumps(inventory))
        if name != "uncovered-branch":
            added = "unimported.rs" if name == "unclassified-root-source" else "src/unimported.rs"
            (copy / added).write_text("pub fn unimported_value() -> u32 { 7 }\n")
        if name == "unimported-pure":
            classification["files"]["src/unimported.rs"] = "pure"
        try:
            measure(copy, classification, work / (name + "-report"),
                    test_filter if name == "uncovered-branch" else None, cargo_target)
        except CoverageFailure as error:
            if not str(error).startswith(expected):
                raise
            print(f"Negative control rejected: {name}")
        else:
            raise CoverageFailure("Negative control incorrectly passed: " + name)
    return report


def verify():
    local = workspace / ".local"
    local.mkdir(exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix="native-coverage-", dir=local))
    report = verify_owner(package / "src-tauri", package / "native-source-inventory.json",
                          work / "probe", "accepts_the_exact_fixture_marker")
    report.update(verify_owner(workspace / "apps/desktop/src-tauri/native",
                              workspace / "apps/desktop/native-source-inventory.json",
                              work / "desktop", "accepts_every_bounded_operation_without_selecting_an_actor", cargo=True))
    public_reports = workspace / ".reports"
    public_reports.mkdir(exist_ok=True)
    (public_reports / "native-coverage.json").write_text(json.dumps(report, indent=2) + "\n")
    print("Native per-file unit coverage and all four negative controls passed for both owners.")


if __name__ == "__main__":
    try:
        verify()
    except CoverageFailure as error:
        raise SystemExit(str(error)) from error
