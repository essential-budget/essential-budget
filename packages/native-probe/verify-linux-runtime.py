"""Inspect actual linked runtime requirements separately from direct package symbols."""

import os
from pathlib import Path
import re
import subprocess

app = Path(__file__).resolve().parent / "src-tauri/target/release/essential-budget-native-probe"
floor = (2, 34)
runtime = subprocess.check_output(["getconf", "GNU_LIBC_VERSION"], text=True).strip()
match = re.fullmatch(r"glibc ([0-9]+)\.([0-9]+)", runtime)
if match is None:
    raise SystemExit("Unrecognized Linux runtime version.")
minimum = os.environ.get("PROBE_MINIMUM_RUNTIME") == "true"
if minimum and tuple(map(int, match.groups())) > floor:
    raise SystemExit("The minimum-runtime fixture exceeds the approved glibc floor.")
linked = subprocess.check_output(["ldd", str(app)], text=True)
if "not found" in linked:
    raise SystemExit("A required Linux runtime library is missing.")
paths = {app, *(Path(p) for p in re.findall(r"(?:=>\s+)?(/[^\s]+)", linked))}
above = []
for path in sorted(paths):
    symbols = subprocess.check_output(["readelf", "--dyn-syms", "--wide", str(path)], text=True)
    versions = [tuple(map(int, version.split(".")))
        for line in symbols.splitlines() if " UND " in line
        for version in re.findall(r"@GLIBC_([0-9.]+)", line)]
    if versions and max(versions) > floor:
        above.append(path.name)
print(f"Runtime: {runtime}; inspected {len(paths)} app/library files.")
if above:
    print("Libraries above the declared floor: " + ", ".join(above))
    if minimum:
        raise SystemExit("Minimum-runtime dependency verification failed.")
else:
    print("All inspected runtime symbol requirements fit the declared glibc floor.")
for component in ["gtk+-3.0", "webkit2gtk-4.1"]:
    version = subprocess.check_output(["pkg-config", "--modversion", component], text=True).strip()
    print(component + ": " + version)
