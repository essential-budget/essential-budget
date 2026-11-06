"""Preserve verified database bytes through Linux AppImage dependency staging."""

import json
import os
from pathlib import Path
import shutil
import stat
import tempfile


def stage_tools(resources, target, supplied, workspace):
    configuration = json.loads((resources.ROOT / "config/linux-appimage-tools.json").read_text())
    package = json.loads((resources.ROOT / "apps/desktop/package.json").read_text())
    if package["devDependencies"]["@tauri-apps/cli"] != configuration["tauriCliVersion"]:
        raise RuntimeError("AppImage tool pins require review for this bundler version")
    if target not in configuration["targets"]:
        raise RuntimeError("Unsupported AppImage tool target")
    expected = configuration["targets"][target]
    source = Path(supplied)
    if not source.is_dir() or source.is_symlink():
        raise RuntimeError("Verified AppImage tools directory is required")
    cache = workspace / "cache" / "tauri"
    cache.mkdir(parents=True)
    result = {}
    for name, item in expected.items():
        original = source / item["file"]
        if (original.is_symlink() or not original.is_file()
                or original.stat().st_size != item["bytes"]
                or resources.checksum(original) != item["sha256"]):
            raise RuntimeError("AppImage build tool does not match its pinned digest")
        destination = cache / item["cacheName"]
        shutil.copyfile(original, destination)
        if resources.checksum(destination) != item["sha256"]:
            raise RuntimeError("AppImage tool copy differs from its verified input")
        destination.chmod(0o755)
        result[name] = destination
    if resources.run(["bun", "x", "--no-install", "tauri", "--version"],
                     cwd=resources.ROOT / "apps/desktop").strip() != "tauri-cli " + configuration["tauriCliVersion"]:
        raise RuntimeError("Actual AppImage bundler does not match the reviewed tool pins")
    return result, {"XDG_CACHE_HOME": str(cache.parent),
                    "APPIMAGE_EXTRACT_AND_RUN": "1", "LDAI_RUNTIME_FILE": str(result["runtime"])}


def inventory(resources, root):
    """Read actual files and links; reject escapes, broken links and special entries."""
    if root.is_symlink() or not root.is_dir():
        raise RuntimeError("AppImage directory must be an actual directory")
    resolved = root.resolve(strict=True)
    result = {}
    for path in sorted(root.rglob("*")):
        name = path.relative_to(root).as_posix()
        metadata = path.lstat()
        if stat.S_ISLNK(metadata.st_mode):
            link = os.readlink(path)
            try:
                destination = path.resolve(strict=True)
            except (OSError, RuntimeError) as error:
                raise RuntimeError("AppImage link does not resolve within its directory") from error
            if Path(link).is_absolute() or not destination.is_relative_to(resolved):
                raise RuntimeError("AppImage link escapes its verified directory")
            result[name] = {"link": link}
        elif stat.S_ISREG(metadata.st_mode):
            result[name] = {"sha256": resources.checksum(path), "bytes": metadata.st_size,
                            "mode": stat.S_IMODE(metadata.st_mode)}
        elif stat.S_ISDIR(metadata.st_mode):
            result[name] = {"directory": True, "mode": stat.S_IMODE(metadata.st_mode)}
        else:
            raise RuntimeError("Unexpected special file in AppImage directory")
    return result


def preserve(resources, *, appdir, source, destination, product_name, target,
             manifest_sha256, verifier, tools, environment, evidence):
    """Restore only the verified resource tree, repack, and verify the extracted result."""
    if os.path.lexists(destination):
        raise RuntimeError("AppImage publication destination already exists")
    if (product_name in ("", ".", "..") or "/" in product_name
            or "\\" in product_name or "\x00" in product_name):
        raise RuntimeError("AppImage product name must be a single path component")
    root = appdir.resolve(strict=True)
    if appdir.is_symlink() or root.stat().st_uid != os.getuid() or root.stat().st_mode & 0o022:
        raise RuntimeError("AppImage staging directory is not owned")
    relative = Path("usr/lib") / product_name / "postgres"
    packaged = appdir / relative
    if (not packaged.is_dir() or packaged.is_symlink()
            or packaged.resolve(strict=True) != root / relative):
        raise RuntimeError("Unexpected database directory in AppImage staging")
    resources.run([str(verifier), "verify", target, str(source), manifest_sha256])
    before = inventory(resources, appdir)
    resource_prefix = relative.as_posix() + "/"
    outside = {name: value for name, value in before.items()
               if name != relative.as_posix() and not name.startswith(resource_prefix)}
    # The caller retains the original rejected image before this owned staging edit.
    shutil.rmtree(packaged)
    shutil.copytree(source, packaged, symlinks=True)
    resources.run([str(verifier), "verify", target, str(packaged), manifest_sha256])
    after = inventory(resources, appdir)
    if outside != {name: value for name, value in after.items()
                   if name != relative.as_posix() and not name.startswith(resource_prefix)}:
        raise RuntimeError("AppImage resource preservation changed unrelated package entries")
    (evidence / "staged-inventory.json").write_text(json.dumps(after, indent=2) + "\n")
    output = evidence / "preserved.AppImage"
    if os.path.lexists(output):
        raise RuntimeError("AppImage repack evidence already exists")
    arch = "aarch64" if target.startswith("aarch64-") else "x86_64"
    env = {**environment, "ARCH": arch, "LDAI_OUTPUT": str(output),
           "APPIMAGE_EXTRACT_AND_RUN": "1", "LDAI_RUNTIME_FILE": str(tools["runtime"])}
    resources.run([str(tools["plugin"]), "--appimage-extract-and-run", "--appdir", str(appdir)],
                  cwd=evidence, env=env, timeout=300)
    if not output.is_file() or output.is_symlink():
        raise RuntimeError("AppImage repack did not produce a regular artifact")
    extracted = Path(tempfile.mkdtemp(prefix="verified-image-", dir=evidence))
    offset = int(resources.run([str(output), "--appimage-offset"], env=env, timeout=30).strip())
    if not 0 < offset < output.stat().st_size:
        raise RuntimeError("AppImage filesystem offset is outside its artifact")
    package = extracted / "squashfs-root"
    # The runtime's convenience extractor creates directories with mode 0700.
    # Inspect the actual filesystem metadata without discarding permission checks.
    resources.run(["unsquashfs", "-offset", str(offset), "-no-progress", "-d", str(package), str(output)],
                  cwd=extracted, env=env, timeout=90)
    actual = inventory(resources, package)
    (evidence / "repacked-inventory.json").write_text(json.dumps(actual, indent=2) + "\n")
    if actual != after:
        raise RuntimeError("Repacked AppImage differs from its verified staged files")
    resources.run([str(verifier), "verify", target, str(package / relative), manifest_sha256])
    result = {"verified": True, "resourceManifestUnchanged": True,
              "nonDatabaseEntriesUnchanged": len(outside), "packageEntries": len(after),
              "appImageSha256": resources.checksum(output), "mountedLifecycleProof": False}
    (evidence / "resource-preservation.json").write_text(json.dumps(result, indent=2) + "\n")
    resources.publish(output, destination)
    return package
