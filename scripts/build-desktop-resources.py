"""Build and inspect a desktop package with a previously verified database manifest."""

import argparse
import importlib.util
import json
import os
import plistlib
import re
import shlex
import subprocess
import shutil
import tempfile
from pathlib import Path
import sys

spec = importlib.util.spec_from_file_location("database_resources", Path(__file__).with_name("database-resources.py"))
resources = importlib.util.module_from_spec(spec)
spec.loader.exec_module(resources)


def build(args, *, config="src-tauri/tauri.database.conf.json", product_name="Essential Budget", instrumented_fixture=False):
    if sys.platform not in ("darwin", "linux"):
        raise RuntimeError("Production package verification requires macOS or Linux; other targets remain pending")
    linux = sys.platform == "linux"
    targets = ("aarch64-unknown-linux-gnu", "x86_64-unknown-linux-gnu") if linux else ("aarch64-apple-darwin", "x86_64-apple-darwin")
    if args.target not in targets:
        raise RuntimeError("Desktop package target does not match the actual host platform")
    bundle = getattr(args, "bundle", None) or ("deb" if linux else "app")
    if bundle not in (("deb", "appimage") if linux else ("app",)):
        raise RuntimeError("Desktop bundle format does not match the actual host platform")
    appimage = bundle == "appimage"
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
    if linux:
        evidence_root = resources.ROOT / ".local"
        evidence_root.mkdir(exist_ok=True)
        output = Path(tempfile.mkdtemp(prefix="linux-production-package-", dir=evidence_root))
    if appimage:
        supplied = getattr(args, "appimage_tools", None)
        if supplied is None:
            raise RuntimeError("AppImage builds require the digest-pinned tools directory")
        spec = importlib.util.spec_from_file_location("linux_appimage", Path(__file__).with_name("linux-appimage.py"))
        appimage_tools = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(appimage_tools)
        # Both configuration layers must use the private staged cache.
        for candidate in (resources.ROOT / "apps/desktop/src-tauri/tauri.conf.json", Path(config) if Path(config).is_absolute() else resources.ROOT / "apps/desktop" / config):
            if json.loads(candidate.read_text()).get("bundle", {}).get("useLocalToolsDir", False):
                raise RuntimeError("AppImage verification requires its private tools cache")
        tools, tool_environment = appimage_tools.stage_tools(resources, args.target, supplied, output / "tools")
        env.update(tool_environment)
    arguments = ["bun", "x", "--no-install", "tauri", "build", "--target", args.target,
                 "--config", config, "--bundles", bundle]
    if args.mode == "debug":
        arguments.append("--debug")
    resources.run([*arguments, "--", "--locked", "--offline"], cwd=resources.ROOT / "apps/desktop", env=env)
    target = Path(env.get("CARGO_TARGET_DIR", resources.ROOT / "apps/desktop/src-tauri/target"))
    if not target.is_absolute():
        target = resources.ROOT / "apps/desktop" / target
    if linux:
        if appimage:
            directory = target / args.target / args.mode / "bundle/appimage"
            candidates = list(directory.glob(product_name + "_*.AppImage"))
            if len(candidates) != 1 or candidates[0].is_symlink() or not candidates[0].is_file():
                raise RuntimeError("Linux AppImage artifact is ambiguous")
            if candidates[0].with_suffix(candidates[0].suffix + ".sig").exists():
                raise RuntimeError("AppImage signing must follow verified resource preservation")
            original = output / "original-before-preservation.AppImage"
            shutil.copyfile(candidates[0], original)
            if resources.checksum(original) != resources.checksum(candidates[0]):
                raise RuntimeError("Original AppImage evidence copy differs")
            candidates[0].unlink()
            package = appimage_tools.preserve(resources, appdir=directory / (product_name + ".AppDir"),
                source=source, destination=candidates[0], product_name=product_name, target=args.target,
                manifest_sha256=args.manifest_sha256, verifier=tool, tools=tools, environment=env, evidence=output)
        else:
            candidates = list((target / args.target / args.mode / "bundle/deb").glob(product_name + "_*.deb"))
            if len(candidates) != 1:
                raise RuntimeError("Linux production package is ambiguous")
            architecture = "arm64" if args.target.startswith("aarch64") else "amd64"
            if resources.run(["dpkg-deb", "--field", str(candidates[0]), "Architecture"]).strip() != architecture:
                raise RuntimeError("Linux package architecture does not match its database target")
            archive = output / "package.deb"
            shutil.copyfile(candidates[0], archive)
            package = output / "extracted package ñ 数据"
            resources.run(["dpkg-deb", "--extract", str(archive), str(package)])
        executable = package / "usr/bin/essential-budget-desktop"
        packaged = package / "usr/lib" / product_name / "postgres"
        headers = resources.run(["readelf", "--file-header", str(executable)])
        machine = "AArch64" if args.target.startswith("aarch64") else "Advanced Micro Devices X86-64"
        if not re.search(r"Machine:\s+" + machine + r"\b", headers):
            raise RuntimeError("Linux executable architecture does not match its database target")
        info = resources.run(["readelf", "--version-info", str(executable)])
        versions = [tuple(map(int, value.split("."))) for value in re.findall(r"Name: GLIBC_([0-9.]+)", info)]
        if not versions or max(versions) > (2, 34) or "GLIBC_PRIVATE" in info:
            raise RuntimeError("Linux executable exceeds the declared direct glibc floor")
        linked = resources.run(["ldd", str(executable)])
        if "not found" in linked:
            raise RuntimeError("A required Linux application library is unavailable")
        runtime = resources.run(["getconf", "GNU_LIBC_VERSION"]).strip()
        libraries = {executable, *(Path(path) for path in re.findall(r"(?:=>\s+)?(/[^\s]+)", linked))}
        above = []
        for path in sorted(libraries):
            symbols = resources.run(["readelf", "--dyn-syms", "--wide", str(path)])
            versions = [tuple(map(int, value.split(".")))
                        for line in symbols.splitlines() if " UND " in line
                        for value in re.findall(r"@GLIBC_([0-9.]+)", line)]
            if versions and max(versions) > (2, 34):
                above.append(path.name)
        runtime_review = {"glibcRuntime": runtime, "resolvedLibraries": len(libraries),
                          "librariesAboveFloor": above, "minimumRuntimeProof": False}
        # Binary inspection is not execution on the supported minimum runtime.
        (output / "runtime-review.json").write_text(json.dumps(runtime_review) + "\n")
    else:
        package = target / args.target / args.mode / "bundle/macos" / (product_name + ".app")
        with (package / "Contents/Info.plist").open("rb") as source_info:
            info = plistlib.load(source_info)
        if info.get("LSMinimumSystemVersion") != "13.0" or info.get("CFBundleExecutable") != "essential-budget-desktop":
            raise RuntimeError("Unexpected desktop package identity or deployment floor")
        executable = package / "Contents/MacOS/essential-budget-desktop"
        packaged = package / "Contents/Resources/postgres"
    if not instrumented_fixture:
        tree = resources.run(["cargo", "tree", "--manifest-path", str(resources.MANIFEST), "--locked", "--offline",
                              "--target", args.target, "--features", "bundled-database", "--edges", "normal"], env=env)
        if "tauri-plugin-wdio-webdriver" in tree:
            raise RuntimeError("Test driver remains in the production dependency graph")
        contents = executable.read_bytes()
        if any(marker in contents for marker in [b"EB_LIFECYCLE_DRIVER_PORT", b"TAURI_WEBDRIVER_PORT",
                                                  b"org.essentialbudget.lifecycle.", b"/wdio/eval"]):
            raise RuntimeError("Test lifecycle capability remains in the production executable")
    if not linux:
        architecture = "arm64" if args.target == "aarch64-apple-darwin" else "x86_64"
        if resources.run(["lipo", "-archs", str(executable)]).strip() != architecture:
            raise RuntimeError("Desktop package architecture does not match its database target")
        headers = resources.run(["otool", "-l", str(executable)])
        floor = re.search(r"\bminos ([0-9.]+)", headers)
        if floor is None or tuple(map(int, floor[1].split("."))) > (13, 0):
            raise RuntimeError("Desktop executable exceeds the macOS deployment floor")
    resources.run([str(tool), "verify", args.target, str(packaged), args.manifest_sha256])
    resources.audit_native(packaged, plan)
    names = [path.relative_to(package).as_posix() for path in package.rglob("*") if path.is_file()]
    if not appimage and any(path.is_symlink() for path in package.rglob("*")):
        raise RuntimeError("Unexpected link in desktop package")
    resources.audit_privacy(package, names)
    if not linux:
        resources.run(["codesign", "--verify", "--deep", "--strict", str(package)])
    # The inspection executable uses the same compiled trust anchor as app setup.
    compiled_output = resources.run(["cargo", "build", "--manifest-path", str(resources.MANIFEST), "--locked", "--offline", "--no-default-features",
                            "--target", args.target,
                            "--features", "resource-tools,bundled-database", "--bin", "essential-budget-resources",
                            "--message-format=json"], env=env)
    binaries = [Path(record["executable"]) for line in compiled_output.splitlines()
                if (record := json.loads(line)).get("reason") == "compiler-artifact"
                and record.get("target", {}).get("name") == "essential-budget-resources" and record.get("executable")]
    if len(binaries) != 1:
        raise RuntimeError("Packaged verifier artifact is ambiguous")
    resources.run([str(binaries[0]), "verify-packaged", str(packaged)])
    resources.run([sys.executable, str(resources.ROOT / "scripts/check-packaged-resource-controls.py"),
                   "--verifier", str(binaries[0]), "--resources", str(packaged)])
    verification = {"verified": True, "target": args.target, "mode": args.mode, "bundle": bundle,
                    "packageFiles": len(names), "databaseFiles": len(plan["files"]), "manifestSha256": args.manifest_sha256,
                    "productionDriverAbsent": not instrumented_fixture,
                    **(runtime_review if linux else {})}
    if linux:
        verification["artifactSha256"] = resources.checksum(candidates[0])
        (output / "verification.json").write_text(json.dumps(verification, indent=2) + "\n")
    print(json.dumps(verification))
    return package


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--target", required=True)
    parser.add_argument("--manifest-sha256", required=True)
    parser.add_argument("--bundle", choices=["app", "deb", "appimage"])
    parser.add_argument("--appimage-tools", type=Path)
    parser.add_argument("--mode", choices=["debug", "release"], default="debug")
    try:
        build(parser.parse_args())
    except (OSError, RuntimeError, subprocess.SubprocessError, ValueError) as error:
        print(str(error) if isinstance(error, RuntimeError) else "Desktop resource package verification failed", file=sys.stderr)
        raise SystemExit(1) from None


if __name__ == "__main__":
    main()
