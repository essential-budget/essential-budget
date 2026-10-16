"""Opt-in signed Safari test package; all signing material and outputs stay ignored."""

import argparse
import datetime
import hashlib
import json
import os
import pathlib
import plistlib
import re
import shutil
import subprocess
import uuid
import zipfile


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--signing-context", type=pathlib.Path, required=True)
    parser.add_argument("--scenario", choices=["archive", "cancellation", "pressure", "all"], required=True)
    args = parser.parse_args()
    source = pathlib.Path(__file__).resolve().parent
    repository = source.parents[3]
    context = json.loads(args.signing_context.read_text())
    team = context["teamId"]
    device = context["deviceId"]
    if not re.fullmatch(r"[A-Z0-9]{10}", team) or not re.fullmatch(r"[A-Fa-f0-9-]{20,40}", device):
        raise ValueError("Invalid private signing context")
    os.umask(0o077)
    work = repository / ".local" / "ios-public" / uuid.uuid4().hex
    work.mkdir(parents=True, mode=0o700)
    inputs = [
        "FixtureServer.h", "FixtureServer.m", "FixturePressure.h", "FixturePressure.m",
        "FixtureExport.h", "FixtureExport.m", "FixtureInfo.plist", "driver.m", "SafariAccessTests.m",
        "AccessFixture.xcodeproj/project.pbxproj",
        "AccessFixture.xcodeproj/xcshareddata/xcschemes/AccessFixture.xcscheme",
    ]
    for name in inputs:
        destination = work / name
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source / name, destination)
    with (work / "build.log").open("wb") as log:
        subprocess.run(["bun", "run", "--cwd", "packages/feasibility", "build:recovery"],
                       cwd=repository, stdout=log, stderr=subprocess.STDOUT, check=True, timeout=120)
        shutil.copytree(source.parent / "browser" / "dist", work / "WebFixture")
        subprocess.run([
            "xcodebuild", "-project", str(work / "AccessFixture.xcodeproj"), "-scheme", "AccessFixture",
            "-configuration", "Debug", "-destination", "generic/platform=iOS", "-derivedDataPath",
            str(work / "derived"), "DEVELOPMENT_TEAM=" + team, "-allowProvisioningUpdates", "build-for-testing",
        ], stdout=log, stderr=subprocess.STDOUT, check=True, timeout=300)
    products = work / "derived" / "Build" / "Products"
    for name in ["AccessFixture.app", "SafariAccessTests-Runner.app"]:
        app = products / "Debug-iphoneos" / name
        subprocess.run(["codesign", "--verify", "--deep", "--strict", str(app)], check=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        profile = plistlib.loads(subprocess.run(
            ["security", "cms", "-D", "-i", str(app / "embedded.mobileprovision")],
            capture_output=True, check=True, timeout=30).stdout)
        if (profile["TeamIdentifier"] != [team] or device not in profile.get("ProvisionedDevices", []) or
                profile["ExpirationDate"] <= datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)):
            raise ValueError("Signing profile ownership, device, or expiry check failed")
        if name == "AccessFixture.app":
            info = plistlib.loads((app / "Info.plist").read_bytes())
            if info.get("UIFileSharingEnabled") is not True or info.get("LSSupportsOpeningDocumentsInPlace") is not True:
                raise ValueError("Effective document-sharing flags missing")
    manifests = list(products.glob("*.xctestrun"))
    if len(manifests) != 1:
        raise ValueError("Expected one test manifest")
    manifest = plistlib.loads(manifests[0].read_bytes())
    tests = {"archive": "testSafariArchiveDownload", "cancellation": "testSafariDownloadCancellation",
             "pressure": "testSafariPhysicalStoragePressure"}
    selected = list(tests.values()) if args.scenario == "all" else [tests[args.scenario]]
    manifest["SafariAccessTests"]["OnlyTestIdentifiers"] = ["SafariAccessTests/" + name for name in selected]
    manifests[0].write_bytes(plistlib.dumps(manifest))
    files = sorted(p for p in (products / "Debug-iphoneos").rglob("*") if p.is_file()) + manifests
    for path in files:
        if path.is_symlink() or any(value in path.read_bytes() for value in
                                    [str(pathlib.Path.home()).encode(), str(repository).encode()]):
            raise ValueError("Package contains a symlink or private build path")
    archive = work / "SafariRecovery.zip"
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as output:
        for path in files:
            output.write(path, path.relative_to(products))
    with zipfile.ZipFile(archive) as output:
        if output.testzip() is not None:
            raise ValueError("Package integrity failed")
    receipt = {
        "sha256": hashlib.sha256(archive.read_bytes()).hexdigest(), "bytes": archive.stat().st_size,
        "fileCount": len(files), "codesignVerified": True, "privatePathMatches": 0,
        "tests": selected, "scenario": args.scenario,
        "sourceHashes": {name: hashlib.sha256((source / name).read_bytes()).hexdigest() for name in inputs},
        "resourceHashes": {str(p.relative_to(work)): hashlib.sha256(p.read_bytes()).hexdigest()
                           for p in sorted((work / "WebFixture").rglob("*")) if p.is_file()},
    }
    (work / "package-receipt.json").write_text(json.dumps(receipt, indent=2))
    print("Verified signed test package: " + str(archive.relative_to(repository)), flush=True)


if __name__ == "__main__":
    main()
