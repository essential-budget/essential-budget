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


def measure(source, inventory, output, test_filter=None):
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
    harness.write_text("\n".join(
        f'#[path = {json.dumps(str(path), ensure_ascii=False)}] pub mod measured_{index};'
        for index, path in enumerate(pure)
    ) + "\n")
    binary = output / "unit-tests"
    subprocess.run([
        "rustc", "+" + toolchain, "--test", "--crate-name", "native_probe_unit",
        "--edition=2021", "-C", "instrument-coverage", "-C", "link-dead-code",
        "-Z", "coverage-options=branch", str(harness), "-o", str(binary),
    ], check=True)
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


def verify():
    inventory = json.loads((package / "native-source-inventory.json").read_text())
    local = workspace / ".local"
    local.mkdir(exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix="native-coverage-", dir=local))
    report = measure(package / "src-tauri", inventory, work / "baseline")
    controls = (
        ("uncovered-branch", "Native unit coverage is incomplete"),
        ("unimported-pure", "Native unit coverage is incomplete"),
        ("unclassified-source", "Native source classification is incomplete"),
        ("unclassified-root-source", "Native source classification is incomplete"),
    )
    for name, expected in controls:
        copy = work / name
        copy.mkdir()
        shutil.copytree(package / "src-tauri/src", copy / "src")
        shutil.copyfile(package / "src-tauri/build.rs", copy / "build.rs")
        classification = json.loads(json.dumps(inventory))
        if name != "uncovered-branch":
            added = "unimported.rs" if name == "unclassified-root-source" else "src/unimported.rs"
            (copy / added).write_text(
                "pub fn unimported_value() -> u32 { 7 }\n"
            )
        if name == "unimported-pure":
            classification["files"]["src/unimported.rs"] = "pure"
        try:
            measure(
                copy, classification, work / (name + "-report"),
                "accepts_the_exact_fixture_marker" if name == "uncovered-branch" else None,
            )
        except CoverageFailure as error:
            if not str(error).startswith(expected):
                raise
            print(f"Negative control rejected: {name}")
        else:
            raise CoverageFailure("Negative control incorrectly passed: " + name)
    public_reports = workspace / ".reports"
    public_reports.mkdir(exist_ok=True)
    (public_reports / "native-coverage.json").write_text(json.dumps(report, indent=2) + "\n")
    print("Native per-file unit coverage and all four negative controls passed.")


if __name__ == "__main__":
    try:
        verify()
    except CoverageFailure as error:
        raise SystemExit(str(error)) from error
