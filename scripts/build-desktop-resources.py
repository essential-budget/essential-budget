"""Build and inspect a desktop package with a previously verified database manifest."""

import argparse
import importlib.util
import json
import os
import plistlib
import re
import shlex
import subprocess
from pathlib import Path
import sys

spec = importlib.util.spec_from_file_location("database_resources", Path(__file__).with_name("database-resources.py"))
resources = importlib.util.module_from_spec(spec)
spec.loader.exec_module(resources)


def build(args, *, config="src-tauri/tauri.database.conf.json", product_name="Essential Budget", instrumented_fixture=False):
    if sys.platform != "darwin":
        raise RuntimeError("Production package verification currently requires macOS; other targets remain pending")
    tool = resources.resource_tool()
    plan = json.loads(resources.run([str(tool), "plan", args.target]))
    source = resources.ROOT / "apps/desktop/src-tauri/resources/postgres"
    resources.run([str(tool), "verify", args.target, str(source), args.manifest_sha256])
    resources.audit_native(source, plan)
    env = os.environ.copy()
    env["EB_DATABASE_MANIFEST_SHA256"] = args.manifest_sha256
    cargo = Path(env.get("CARGO_HOME", Path.home() / ".cargo")).resolve()
    mappings = [f"--remap-path-prefix={resources.ROOT}=/essential-budget-source",
                f"--remap-path-prefix={cargo}=/cargo-source"]
    if env.get("CARGO_TARGET_DIR"):
        env["CARGO_TARGET_DIR"] = str(Path(env["CARGO_TARGET_DIR"]).resolve())
        mappings.append(f"--remap-path-prefix={env['CARGO_TARGET_DIR']}=/native-build")
    env["CARGO_ENCODED_RUSTFLAGS"] = "\x1f".join(filter(None, [env.get("CARGO_ENCODED_RUSTFLAGS", ""), *mappings]))
    native_maps = [value.replace("--remap-path-prefix=", "-ffile-prefix-map=", 1) for value in mappings]
    env["CC_SHELL_ESCAPED_FLAGS"] = "1"
    for name in ("CFLAGS", "CXXFLAGS"):
        env[name] = shlex.join([*shlex.split(env.get(name, "")), *native_maps])
    arguments = ["bun", "x", "--no-install", "tauri", "build", "--target", args.target,
                 "--config", config, "--bundles", "app"]
    if args.mode == "debug":
        arguments.append("--debug")
    resources.run([*arguments, "--", "--locked", "--offline"], cwd=resources.ROOT / "apps/desktop", env=env)
    target = Path(env.get("CARGO_TARGET_DIR", resources.ROOT / "apps/desktop/src-tauri/target"))
    if not target.is_absolute():
        target = resources.ROOT / "apps/desktop" / target
    package = target / args.target / args.mode / "bundle/macos" / (product_name + ".app")
    with (package / "Contents/Info.plist").open("rb") as source_info:
        info = plistlib.load(source_info)
    if info.get("LSMinimumSystemVersion") != "13.0" or info.get("CFBundleExecutable") != "essential-budget-desktop":
        raise RuntimeError("Unexpected desktop package identity or deployment floor")
    executable = package / "Contents/MacOS/essential-budget-desktop"
    if not instrumented_fixture:
        tree = resources.run(["cargo", "tree", "--manifest-path", str(resources.MANIFEST), "--locked", "--offline",
                              "--target", args.target, "--features", "bundled-database", "--edges", "normal"], env=env)
        if "tauri-plugin-wdio-webdriver" in tree:
            raise RuntimeError("Test driver remains in the production dependency graph")
        contents = executable.read_bytes()
        if any(marker in contents for marker in [b"EB_LIFECYCLE_DRIVER_PORT", b"TAURI_WEBDRIVER_PORT",
                                                  b"org.essentialbudget.lifecycle.", b"/wdio/eval"]):
            raise RuntimeError("Test lifecycle capability remains in the production executable")
    architecture = "arm64" if args.target == "aarch64-apple-darwin" else "x86_64"
    if resources.run(["lipo", "-archs", str(executable)]).strip() != architecture:
        raise RuntimeError("Desktop package architecture does not match its database target")
    headers = resources.run(["otool", "-l", str(executable)])
    floor = re.search(r"\bminos ([0-9.]+)", headers)
    if floor is None or tuple(map(int, floor[1].split("."))) > (13, 0):
        raise RuntimeError("Desktop executable exceeds the macOS deployment floor")
    packaged = package / "Contents/Resources/postgres"
    resources.run([str(tool), "verify", args.target, str(packaged), args.manifest_sha256])
    resources.audit_native(packaged, plan)
    names = [path.relative_to(package).as_posix() for path in package.rglob("*") if path.is_file()]
    if any(path.is_symlink() for path in package.rglob("*")):
        raise RuntimeError("Unexpected link in desktop package")
    resources.audit_privacy(package, names)
    resources.run(["codesign", "--verify", "--deep", "--strict", str(package)])
    # The inspection executable uses the same compiled trust anchor as app setup.
    output = resources.run(["cargo", "build", "--manifest-path", str(resources.MANIFEST), "--locked", "--offline", "--no-default-features",
                            "--target", args.target,
                            "--features", "resource-tools,bundled-database", "--bin", "essential-budget-resources",
                            "--message-format=json"], env=env)
    binaries = [Path(record["executable"]) for line in output.splitlines()
                if (record := json.loads(line)).get("reason") == "compiler-artifact"
                and record.get("target", {}).get("name") == "essential-budget-resources" and record.get("executable")]
    if len(binaries) != 1:
        raise RuntimeError("Packaged verifier artifact is ambiguous")
    resources.run([str(binaries[0]), "verify-packaged", str(packaged)])
    resources.run([sys.executable, str(resources.ROOT / "scripts/check-packaged-resource-controls.py"),
                   "--verifier", str(binaries[0]), "--resources", str(packaged)])
    print(json.dumps({"verified": True, "target": args.target, "mode": args.mode,
                      "packageFiles": len(names), "databaseFiles": len(plan["files"]), "manifestSha256": args.manifest_sha256,
                      "productionDriverAbsent": not instrumented_fixture}))
    return package


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--target", required=True)
    parser.add_argument("--manifest-sha256", required=True)
    parser.add_argument("--mode", choices=["debug", "release"], default="debug")
    try:
        build(parser.parse_args())
    except (OSError, RuntimeError, subprocess.SubprocessError, ValueError) as error:
        print(str(error) if isinstance(error, RuntimeError) else "Desktop resource package verification failed", file=sys.stderr)
        raise SystemExit(1) from None


if __name__ == "__main__":
    main()
