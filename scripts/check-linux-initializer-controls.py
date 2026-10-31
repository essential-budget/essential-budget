"""Opt-in actual-process controls for Linux packaged initializer ownership."""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time

spec = importlib.util.spec_from_file_location("initializer", Path(__file__).with_name("linux-initializer.py"))
initializer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(initializer)


def run(args):
    if sys.platform != "linux":
        raise RuntimeError("Actual Linux execution is required")
    resources = args.resources.resolve(strict=True)
    manifest = (resources / "manifest.json").read_bytes()
    if hashlib.sha256(manifest).hexdigest() != args.manifest_sha256:
        raise RuntimeError("Initializer resource trust anchor mismatch")
    plan = json.loads(manifest)
    if plan["target"] != args.target:
        raise RuntimeError("Initializer target mismatch")
    executable = resources / "bin/initdb"
    expected = next(entry for entry in plan["files"] if entry["path"] == "bin/initdb")
    if executable.is_symlink() or hashlib.sha256(executable.read_bytes()).hexdigest() != expected["sha256"]:
        raise RuntimeError("Initializer resource bytes differ")
    root = Path(tempfile.mkdtemp(prefix="eb-initializer-control-", dir="/tmp"))
    children = []
    checks = 0
    try:
        def observe_arguments(child):
            deadline = time.monotonic() + 5
            while time.monotonic() < deadline and child.poll() is None:
                try:
                    if Path(f"/proc/{child.pid}/cmdline").read_bytes().split(b"\0", 1)[0] == os.fsencode(executable):
                        return
                except FileNotFoundError:
                    pass
                time.sleep(0.01)
            raise RuntimeError("Initializer control process did not reach its expected arguments")

        def spawn(private_group):
            child = subprocess.Popen([str(executable), "-D", str(root / "data"), "--username=synthetic",
                                      "--pwfile=/dev/fd/0", "--auth-local=scram-sha-256", "--auth-host=reject",
                                      "--encoding=UTF8", "--locale=C", "--no-clean"],
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                     start_new_session=private_group)
            children.append(child)
            return child

        child = spawn(True)
        options = {"allow_emulated_x64": args.allow_emulated_x64}
        deadline = time.monotonic() + 5
        while not initializer.matches(child.pid, os.getpid(), executable, args.target, **options):
            if child.poll() is not None or time.monotonic() >= deadline:
                raise RuntimeError("Owned initializer identity was not established")
            time.sleep(0.01)
        checks += 1
        direct = initializer.matches(child.pid, os.getpid(), executable, args.target)
        if direct == args.allow_emulated_x64:
            raise RuntimeError("Native and explicitly emulated observations were not distinguished")
        checks += 1
        copied = root / "different inode initdb"
        shutil.copyfile(executable, copied)
        cases = [(child.pid, os.getpid() + 1, executable, args.target, options),
                 (child.pid, os.getpid(), copied, args.target, options),
                 (0, os.getpid(), executable, args.target, options),
                 (child.pid, 0, executable, args.target, options)]
        if args.allow_emulated_x64:
            cases.append((child.pid, os.getpid(), executable, "aarch64-unknown-linux-gnu", options))
        for pid, parent, binary, target, mode in cases:
            if initializer.matches(pid, parent, binary, target, **mode):
                raise RuntimeError("Initializer ownership refusal control was accepted")
            checks += 1
        grouped = spawn(False)
        observe_arguments(grouped)
        if initializer.matches(grouped.pid, os.getpid(), executable, args.target, **options):
            raise RuntimeError("Initializer without a private process group was accepted")
        checks += 1
        # Deliberately matching argv and parent/group must not authorize a
        # different executable, including when both use the same interpreter.
        # Multicall system utilities can rewrite argv before the observation.
        impostor = subprocess.Popen([str(executable), "-c", "import time; time.sleep(30)"], executable=sys.executable,
                                    start_new_session=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        children.append(impostor)
        observe_arguments(impostor)
        if initializer.matches(impostor.pid, os.getpid(), executable, args.target, **options):
            raise RuntimeError("Matching argv authorized an unrelated executable")
        checks += 1
        child.kill()
        child.communicate(timeout=10)
        if initializer.matches(child.pid, os.getpid(), executable, args.target, **options):
            raise RuntimeError("Retired initializer was accepted")
        checks += 1
    finally:
        for child in children:
            if child.poll() is None:
                child.kill()
            child.communicate(timeout=10)
        shutil.rmtree(root)
        if root.exists():
            raise RuntimeError("Owned initializer control scope remains")
    print(json.dumps({"verified": True, "controls": checks, "target": args.target,
                      "emulatedInitializerValidation": args.allow_emulated_x64, "ownedScopeAbsent": True}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-local-database-validation", action="store_true", required=True)
    parser.add_argument("--resources", type=Path, required=True)
    parser.add_argument("--manifest-sha256", required=True)
    parser.add_argument("--target", choices=("aarch64-unknown-linux-gnu", "x86_64-unknown-linux-gnu"), required=True)
    parser.add_argument("--allow-emulated-x64", action="store_true")
    run(parser.parse_args())
