"""Opt-in Linux package lifecycle on a private session bus and synthetic keyring."""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]


def load(name, filename):
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / filename)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


common = load("shared_packaged_lifecycle", "check-packaged-local-lifecycle.py")
credentials = load("isolated_packaged_credentials", "check-linux-secrets.py")
isolation = load("owned_packaged_session", "run-linux-secrets.py")
resources = load("linux_packaged_resources", "database-resources.py")
initializer = load("linux_initializer_identity", "linux-initializer.py")


class LinuxFixture(common.Fixture):
    def __init__(self, args):
        super().__init__(args)
        app_data = Path(os.environ["XDG_DATA_HOME"]) / self.identifier
        self.storage = app_data / "database"
        self.coordination = app_data.with_name(self.identifier + ".credentials")
        self.system_paths = [app_data, self.coordination,
                             Path(os.environ["XDG_CONFIG_HOME"]) / self.identifier,
                             Path(os.environ["XDG_CACHE_HOME"]) / self.identifier]
        self.secret_binary = credentials.LinuxSecretTests.binary

    def reserve(self):
        app_data = self.storage.parent
        self.application_mode = app_data.stat().st_mode & 0o777
        if app_data.is_symlink() or app_data.stat().st_uid != os.getuid() or self.application_mode & 0o022:
            raise RuntimeError("Unexpected application parent ownership")
        self.layout_control = app_data / "owned-webview-layout-control"
        with self.layout_control.open("x") as output:
            output.write("Synthetic non-database application entry")
        super().reserve()
        if self.storage.stat().st_mode & 0o777 != 0o700:
            raise RuntimeError("Database leaf is not private")

    def scenario(self):
        super().scenario()
        self.relocated_package_scenario()
        if (self.storage.parent.stat().st_mode & 0o777 != self.application_mode
                or self.storage.stat().st_mode & 0o777 != 0o700
                or self.layout_control.read_text() != "Synthetic non-database application entry"):
            raise RuntimeError("Database lifecycle changed unrelated application storage")

    def relocated_package_scenario(self):
        self.launch()
        committed = self.bootstrap()
        if committed["status"] != "ok" or not committed["value"]["localRecoveryRequired"]:
            raise RuntimeError("Relocation requires an existing committed recovery-required identity")
        metadata = (self.storage / "installation.json").read_bytes()
        previous = self.postmaster()
        self.child.kill()
        self.child.wait(timeout=10)
        self.child = None
        original = self.package
        executable = self.executable.relative_to(original)
        resources = self.resources.relative_to(original)
        relocated = self.work / "relocated package ñ 数据"
        if os.path.lexists(relocated):
            raise RuntimeError("Relocated package destination already exists")
        original.rename(relocated)
        self.package = relocated
        self.executable = relocated / executable
        self.resources = relocated / resources
        self.launch()
        if (self.bootstrap() != committed or self.postmaster() == previous
                or (self.storage / "installation.json").read_bytes() != metadata
                or os.path.lexists(original)):
            raise RuntimeError("Packaged resource handover did not preserve committed identity")
        self.quit()
        (self.work / "resource-handover.json").write_text(json.dumps({
            "verified": True, "originalResourcePathAbsent": True,
            "committedIdentityPreserved": True, "authenticatedServerRestarted": True,
            "actualAppImageMountProof": False,
        }) + "\n")

    def keychain(self, operation, purpose):
        result = subprocess.run([str(self.secret_binary), "read" if operation == "find" else "delete",
                                 self.installation, purpose], capture_output=True, timeout=35,
                                env={**os.environ, "EB_SECRET_FIXTURE_COORDINATION": str(self.coordination)})
        if result.returncode or result.stderr:
            raise RuntimeError("Owned Linux credential observation failed")
        observed = json.loads(result.stdout)
        if operation == "find":
            if observed == {"missing": True}:
                return False
            if set(observed) == {"fingerprint"}:
                return True
        elif observed == {"removed": True}:
            return True
        raise RuntimeError("Unexpected owned credential response")

    def preflight(self):
        if any(os.path.lexists(path) for path in [*self.system_paths, self.namespace]):
            raise RuntimeError("Disposable application scope already exists")
        owned = {"installation": self.installation, "identifier": self.identifier,
                 "socket": self.namespace.name, "systemPathsObservedAbsent": True,
                 "keychainScopesObservedAbsent": []}

        def publish():
            with self.ledger.open("w") as output:
                json.dump(owned, output)
                output.flush()
                os.fsync(output.fileno())

        # Credential reads create their coordination lease. Record filesystem
        # ownership first; a pre-existing keychain item never becomes owned.
        publish()
        self.owned = True
        for purpose in ("supervisor", "application"):
            if self.keychain("find", purpose):
                raise RuntimeError("Disposable keychain scope already exists")
            owned["keychainScopesObservedAbsent"].append(purpose)
            publish()

    def build(self):
        probe = self.work / "local-bootstrap.js"
        subprocess.run(["bun", "build", "packages/platform/probes/local-bootstrap.ts", "--target", "browser",
                        "--format", "iife", "--outfile", str(probe)], cwd=ROOT, check=True,
                       capture_output=True, timeout=60)
        self.adapter_probe = probe.read_text()
        config = json.loads((ROOT / "apps/desktop/src-tauri/tauri.database.conf.json").read_text())
        config.update(identifier=self.identifier, productName=common.PRODUCT)
        config["build"]["features"].append("native-lifecycle-test")
        configuration = self.work / "tauri.fixture.json"
        configuration.write_text(json.dumps(config) + "\n")
        environment = {**os.environ, "EB_DATABASE_MANIFEST_SHA256": self.args.manifest_sha256}
        command = ["bun", "x", "--no-install", "tauri", "build", "--target", self.args.target,
                   "--config", str(configuration), "--bundles", "deb"]
        if self.args.mode == "debug":
            command.append("--debug")
        with (self.work / "build.log").open("xb") as output:
            subprocess.run([*command, "--", "--locked", "--offline"], cwd=ROOT / "apps/desktop",
                           env=environment, stdout=output, stderr=subprocess.STDOUT, check=True, timeout=600)
        target = Path(os.environ.get("CARGO_TARGET_DIR", ROOT / "apps/desktop/src-tauri/target"))
        if not target.is_absolute():
            raise RuntimeError("The packaged fixture requires an absolute build output directory")
        candidates = list((target / self.args.target / self.args.mode / "bundle/deb").glob(common.PRODUCT + "_*.deb"))
        if len(candidates) != 1:
            raise RuntimeError("Linux fixture package is ambiguous")
        archive = self.work / "package.deb"
        shutil.copyfile(candidates[0], archive)
        architecture = "arm64" if self.args.target.startswith("aarch64") else "amd64"
        if subprocess.check_output(["dpkg-deb", "--field", str(archive), "Architecture"], text=True).strip() != architecture:
            raise RuntimeError("Linux fixture package architecture mismatch")
        self.package = self.work / "extracted package ñ 数据"
        subprocess.run(["dpkg-deb", "--extract", str(archive), str(self.package)], check=True, timeout=30)
        if any(path.is_symlink() for path in self.package.rglob("*")):
            raise RuntimeError("Unexpected link in Linux fixture package")
        self.executable = self.package / "usr/bin/essential-budget-desktop"
        self.resources = self.package / "usr/lib" / common.PRODUCT / "postgres"
        tool = resources.resource_tool()
        plan = json.loads(resources.run([str(tool), "plan", self.args.target]))
        resources.run([str(tool), "verify", self.args.target, str(self.resources), self.args.manifest_sha256])
        resources.audit_native(self.resources, plan)
        names = [str(path.relative_to(self.package)) for path in self.package.rglob("*") if path.is_file()]
        resources.audit_privacy(self.package, names)
        (self.work / "package-review.json").write_text(json.dumps({
            "packageSha256": hashlib.sha256(archive.read_bytes()).hexdigest(),
            "files": len(names), "resourceManifestVerified": True,
            "glibcRuntime": subprocess.check_output(["getconf", "GNU_LIBC_VERSION"], text=True).strip(),
            "minimumRuntimeProof": False,
            "emulatedInitializerValidation": self.args.allow_emulated_x64,
        }) + "\n")

    def initializer_process(self, pid):
        if self.child is None:
            return False
        return initializer.matches(pid, self.child.pid, self.resources / "bin/initdb", self.args.target,
                                   allow_emulated_x64=self.args.allow_emulated_x64)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-local-database-validation", action="store_true", required=True)
    parser.add_argument("--allow-local-keychain-validation", action="store_true", required=True)
    parser.add_argument("--target", choices=("aarch64-unknown-linux-gnu", "x86_64-unknown-linux-gnu"), required=True)
    parser.add_argument("--manifest-sha256", required=True)
    parser.add_argument("--mode", choices=("debug", "release"), default="debug")
    parser.add_argument("--owned-session", action="store_true")
    parser.add_argument("--allow-emulated-x64", action="store_true")
    args = parser.parse_args()
    if sys.platform != "linux":
        raise RuntimeError("Actual Linux execution is required")
    if args.allow_emulated_x64 and args.target != "x86_64-unknown-linux-gnu":
        raise RuntimeError("Initializer emulation is supported only for the verified x64 fixture")
    if not args.owned_session:
        if shutil.which("xvfb-run") is None:
            raise RuntimeError("The isolated display fixture is unavailable")
        return isolation.run(["xvfb-run", "-a", sys.executable, __file__, *sys.argv[1:], "--owned-session"])
    fixture = None
    passed = False
    try:
        credentials.LinuxSecretTests.setUpClass()
        fixture = LinuxFixture(args)
        fixture.preflight()
        fixture.build()
        control = [sys.executable, str(ROOT / "scripts/check-linux-initializer-controls.py"),
                   "--allow-local-database-validation", "--resources", str(fixture.resources),
                   "--manifest-sha256", args.manifest_sha256, "--target", args.target]
        if args.allow_emulated_x64:
            control.append("--allow-emulated-x64")
        subprocess.run(control, check=True, timeout=90)
        fixture.scenario()
        passed = True
    finally:
        try:
            if fixture is not None:
                fixture.cleanup()
                (fixture.work / "result.json").write_text(json.dumps({"verified": passed, "target": args.target,
                    "mode": args.mode, "instrumentedPackage": True, "minimumRuntimeProof": False,
                    "emulatedInitializerValidation": args.allow_emulated_x64}) + "\n")
        finally:
            credentials.LinuxSecretTests.doClassCleanups()
            if credentials.LinuxSecretTests.tearDown_exceptions:
                raise RuntimeError("Owned Linux credential daemon cleanup failed")
    print(json.dumps({"verified": True, "packagedWebViewLifecycle": True, "ownedResourcesRemoved": True,
                      "minimumRuntimeProof": False, "emulatedInitializerValidation": args.allow_emulated_x64}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
