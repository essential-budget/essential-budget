"""Acquire only the pinned standalone age tools for the local recovery proof."""

import hashlib
import io
from pathlib import Path
import platform
import tarfile
import urllib.request


version = "1.3.2"
targets = {
    ("Darwin", "arm64"): ("darwin-arm64", "e2020b073c44f692685a24d6abc378817eb81ffaaf49fd0531ef8565f767f2f5"),
    ("Linux", "x86_64"): ("linux-amd64", "cbe24006683f8eb669266162894b9a522a1af52f2665fbc63a4bb032ed26ac10"),
    ("Linux", "aarch64"): ("linux-arm64", "6b8dc4333c53a5a57c9e5834e3a48f92605d7154014cd07269ff3327db5d37f4"),
}
target = targets.get((platform.system(), platform.machine()))
if target is None:
    raise SystemExit("This initial recovery CLI fixture supports macOS arm64 and Linux x64/arm64 only.")
name, digest = target
root = Path(__file__).resolve().parents[3] / ".local" / "age" / version / name
root.mkdir(parents=True, exist_ok=True)
archive_path = root / "release.tar.gz"
if not archive_path.exists():
    url = f"https://github.com/FiloSottile/age/releases/download/v{version}/age-v{version}-{name}.tar.gz"
    with urllib.request.urlopen(url, timeout=30) as response:
        archive_bytes = response.read(32 * 1024 * 1024 + 1)
    if len(archive_bytes) > 32 * 1024 * 1024 or hashlib.sha256(archive_bytes).hexdigest() != digest:
        raise SystemExit("Standalone age release failed integrity verification.")
    archive_path.write_bytes(archive_bytes)
archive_bytes = archive_path.read_bytes()
if hashlib.sha256(archive_bytes).hexdigest() != digest:
    raise SystemExit("Cached standalone age release failed integrity verification.")
with tarfile.open(fileobj=io.BytesIO(archive_bytes), mode="r:gz") as archive:
    for filename in ("age", "age-keygen", "LICENSE"):
        matches = [entry for entry in archive.getmembers() if entry.name == "age/" + filename]
        if len(matches) != 1 or not matches[0].isfile() or matches[0].size > 16 * 1024 * 1024:
            raise SystemExit("Unexpected standalone age archive contents.")
        member = archive.extractfile(matches[0])
        if member is None:
            raise SystemExit("Standalone age archive entry unavailable.")
        content = member.read()
        destination = root / filename
        if destination.is_symlink():
            raise SystemExit("Refusing a symlink in the standalone age tool directory.")
        destination.write_bytes(content)
        destination.chmod(0o644 if filename == "LICENSE" else 0o755)
print("Pinned standalone age 1.3.2 tools verified and prepared.")
