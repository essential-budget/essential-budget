"""Opt-in native VM proof. Requires explicit authorization for billed test resources."""

import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tarfile
import time
import uuid

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--project", required=True)
parser.add_argument("--zone", default="us-central1-a")
parser.add_argument("--platform", choices=("linux", "windows"), default="linux")
parser.add_argument("--architecture", choices=("x64", "arm64"), default="x64")
parser.add_argument("--exercise-missing-instance-cleanup", action="store_true",
    help="Create and guard a disposable VM, remove it, then exercise remaining cleanup")
parser.add_argument("--linux-minimum-runtime", action="store_true")
args = parser.parse_args()
if args.architecture == "arm64" and args.platform != "linux":
    parser.error("Native arm64 VM proofs apply only to Linux.")
if args.linux_minimum_runtime and args.platform != "linux":
    parser.error("The minimum-runtime environment applies only to Linux.")
if not re.fullmatch(r"[a-z][a-z0-9-]{4,28}[a-z0-9]", args.project):
    parser.error("Invalid project ID.")
if not re.fullmatch(r"[a-z]+-[a-z]+[0-9]-[a-z]", args.zone):
    parser.error("Invalid zone.")

root = Path(__file__).resolve().parents[2]
os.chdir(root)
os.umask(0o077)
token = str(uuid.uuid4())
name = "eb-native-" + token
region = args.zone.rsplit("-", 1)[0]
private = Path(subprocess.check_output(
    ["git", "rev-parse", "--git-path", "native-cloud"], text=True,
).strip()).resolve() / token
private.mkdir(parents=True)
ledger = {"project": args.project, "zone": args.zone, "token": token,
          "platform": args.platform, "architecture": args.architecture, "resources": [],
          "runner_sha256": hashlib.sha256(Path(__file__).read_bytes()).hexdigest()}
sequence = 0


def persist():
    (private / "ledger.json").write_text(json.dumps(ledger, indent=2))


def gcloud(step, command, timeout=180, parse=True, project=None, stdin=None, input_text=None):
    global sequence
    sequence += 1
    print(step + "...", flush=True)
    with (private / f"{sequence:02d}-{step}.stdout").open("w+") as output:
        with (private / f"{sequence:02d}-{step}.stderr").open("w") as errors:
            try:
                result = subprocess.run(
                    ["gcloud", *command, "--project=" + (project or args.project), "--quiet",
                     *(["--format=json"] if parse else [])],
                    stdin=stdin, input=input_text, stdout=output, stderr=errors,
                    text=True, timeout=timeout,
                )
            except subprocess.TimeoutExpired:
                errors.write("\nBounded cloud command timed out.\n")
                # Do not print a command containing private project/key paths.
                raise RuntimeError(step + " timed out; details retained in private Git metadata.") from None
        if result.returncode:
            raise RuntimeError(step + " failed; details retained in private Git metadata.")
        output.seek(0)
        return json.load(output) if parse else output.read()


def guard(instance):
    expected = {key: ledger[key] for key in ("project", "zone", "token")}
    expected["id"] = ledger["instance_id"]
    subprocess.run(
        ["bun", "run", "--cwd", "packages/feasibility", "verify:cloud-target"],
        input=json.dumps({"observation": instance, "expected": expected}),
        text=True, check=True, timeout=30,
    )


persist()
try:
    family = ("windows-2022" if args.platform == "windows" else
        "ubuntu-2204-lts-arm64" if args.architecture == "arm64" else "ubuntu-2204-lts")
    image = gcloud("resolve-image", ["compute", "images", "describe-from-family", family],
        project="windows-cloud" if args.platform == "windows" else "ubuntu-os-cloud")
    if image.get("architecture", "X86_64") != ("ARM64" if args.architecture == "arm64" else "X86_64"):
        raise RuntimeError("Resolved image architecture mismatch; VM creation refused.")
    ledger["image"] = image["selfLink"]
    persist()
    for kind, scope, creation in (
        ("networks", [], ["--subnet-mode=custom"]),
        ("subnets", ["--region=" + region],
         ["--network=" + name, "--range=10.77.0.0/24"]),
        ("firewall-rules", [],
         ["--network=" + name, "--direction=INGRESS", "--action=ALLOW",
          "--rules=tcp:22", "--source-ranges=35.235.240.0/20", "--target-tags=" + name]),
    ):
        group = ["compute", "networks", "subnets"] if kind == "subnets" else ["compute", kind]
        [resource] = gcloud("create-" + kind, [*group, "create", name, *scope,
            *creation, "--description=Disposable native test " + token])
        ledger["resources"].append({"group": group, "scope": scope,
            "id": resource["id"], "selfLink": resource["selfLink"]})
        persist()
    metadata = "block-project-ssh-keys=TRUE,enable-oslogin=FALSE"
    if args.platform == "windows":
        metadata += ",enable-windows-ssh=TRUE,sysprep-specialize-script-cmd=googet -noconfirm=true install google-compute-engine-ssh"
    [instance] = gcloud("create-instance", ["compute", "instances", "create", name,
        "--zone=" + args.zone,
        "--machine-type=" + ("t2a-standard-4" if args.architecture == "arm64" else "e2-standard-4"),
        "--image=" + image["selfLink"],
        "--boot-disk-size=100GB", "--boot-disk-type=pd-balanced", "--boot-disk-auto-delete",
        "--network=" + name, "--subnet=" + name, "--tags=" + name,
        "--labels=essential-budget-native-run=" + token,
        "--metadata=" + metadata,
        "--no-service-account", "--no-scopes", "--no-deletion-protection",
        "--no-restart-on-failure",
        "--max-run-duration=2h", "--instance-termination-action=DELETE"], timeout=300)
    ledger["instance_id"] = instance["id"]
    persist()
    instance = gcloud("observe-instance", ["compute", "instances", "describe", name,
        "--zone=" + args.zone])
    guard(instance)

    if args.exercise_missing_instance_cleanup:
        # Model a deadline deletion without waiting two hours or weakening the
        # ownership guard. The finally block must clean the remaining resources.
        gcloud("remove-instance-for-cleanup-control", ["compute", "instances", "delete", name,
            "--zone=" + args.zone], timeout=300, parse=False)
        ledger["cleanup_control"] = "instance-removed-before-finally"
        persist()
        raise SystemExit(0)

    files = ["package.json", "bun.lock", "turbo.json", "tsconfig.json", "eslint.config.mjs"]
    files += subprocess.check_output(["git", "ls-files", "--cached",
        "packages/native-probe", "packages/feasibility"], text=True).splitlines()
    archive = private / "source.tar.gz"
    with tarfile.open(archive, "w:gz") as output:
        for filename in sorted(set(files)):
            source = root / filename
            if not source.is_file() or source.is_symlink():
                raise RuntimeError("A reviewed source input is missing or is a symlink.")
            # Neutral archive ownership; no source timestamps or private paths.
            entry = tarfile.TarInfo(filename)
            entry.size = source.stat().st_size
            entry.mode = 0o644
            with source.open("rb") as content:
                output.addfile(entry, content)
    ledger["source_sha256"] = hashlib.sha256(archive.read_bytes()).hexdigest()
    ledger["index_tree"] = subprocess.check_output(["git", "write-tree"], text=True).strip()
    persist()
    key = private / "ssh-key"
    subprocess.run(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-C",
        "disposable-native-probe", "-f", str(key)], check=True)
    connection = ["--zone=" + args.zone, "--tunnel-through-iap", "--ssh-key-file=" + str(key)]
    if args.platform == "linux":
        preparation = (
            "sudo timeout 300 cloud-init status --wait && "
            "sudo apt-get update --error-on=any && "
            "sudo DEBIAN_FRONTEND=noninteractive apt-get -o DPkg::Lock::Timeout=120 install -y docker.io docker-buildx git python3 && "
            "sudo mkdir /work && sudo chown probe:probe /work"
        )
        transfer = "cat > /work/source.tar.gz && sha256sum /work/source.tar.gz"
        source = archive.open("rb")
        build = ("cd /work && tar -xzf source.tar.gz && rm source.tar.gz && "
            "git init --quiet && git add . && sudo python3 packages/native-probe/linux-probe.py" +
            (" --minimum-runtime" if args.linux_minimum_runtime else ""))
    else:
        preparation = "powershell.exe -NoProfile -NonInteractive -Command \"$ErrorActionPreference='Stop'; if (-not (Test-Path C:/work)) { New-Item C:/work -ItemType Directory | Out-Null }\""
        encoded_archive = private / "source.base64"
        encoded = base64.b64encode(archive.read_bytes())
        terminator = "EB_SOURCE_END_" + ledger["source_sha256"]
        transfer_script = (
            "$ErrorActionPreference='Stop'; $buffer=[Text.StringBuilder]::new(); "
            "while ($true) { $line=[Console]::In.ReadLine(); "
            "if ($null -eq $line) { throw 'Incomplete source frame' }; "
            "if ($line -eq '" + terminator + "') { break }; "
            "if ($line.Length -gt 76 -or $line -notmatch '^[A-Za-z0-9+/=]+$') { throw 'Invalid source frame' }; "
            "[void]$buffer.Append($line); "
            "if ($buffer.Length -gt " + str(len(encoded)) + ") { throw 'Oversized source frame' } }; "
            "if ($buffer.Length -ne " + str(len(encoded)) + ") { throw 'Incomplete source frame' }; "
            "[IO.File]::WriteAllBytes('C:/work/source.tar.gz', [Convert]::FromBase64String($buffer.ToString())); "
            "(Get-FileHash C:/work/source.tar.gz -Algorithm SHA256).Hash"
        )
        transfer = "powershell.exe -NoProfile -NonInteractive -EncodedCommand " + base64.b64encode(transfer_script.encode("utf-16le")).decode()
        # Bound console lines and use an explicit end marker instead of relying
        # on remote console EOF. Feed a pipe, as in the verified correction path.
        encoded_archive.write_bytes(b"\n".join(
            encoded[offset:offset + 76] for offset in range(0, len(encoded), 76)
        ) + b"\n" + terminator.encode("ascii") + b"\n")
        source = encoded_archive.open("rb")
        build = ("powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "
            "\"Set-Location C:/work; tar -xzf source.tar.gz; if ($LASTEXITCODE -ne 0) { exit 1 }; "
            "Remove-Item source.tar.gz; & ./packages/native-probe/windows-probe.ps1 "
            "-RunToken " + token + " -SourceSha256 " + ledger["source_sha256"] +
            " -InstanceId " + ledger["instance_id"] + "\"")
    for attempt in range(6 if args.platform == "windows" else 1):
        try:
            gcloud("prepare-host", ["compute", "ssh", "probe@" + name, *connection,
                "--ssh-key-expire-after=2h", "--command=" + preparation], timeout=180 if args.platform == "windows" else 1800, parse=False)
            break
        except (RuntimeError, subprocess.TimeoutExpired):
            if args.platform != "windows" or attempt == 5:
                raise
            time.sleep(15)
    with source:
        receipt = gcloud("copy-source", ["compute", "ssh", "probe@" + name, *connection,
            "--ssh-key-expire-after=2h", "--ssh-flag=-T", "--command=" +
            transfer],
            timeout=180, parse=False,
            stdin=source if args.platform == "linux" else None,
            input_text=source.read().decode("ascii") if args.platform == "windows" else None)
    if receipt.split()[0].lower() != ledger["source_sha256"]:
        raise RuntimeError("Remote source archive checksum mismatch; build refused.")
    gcloud("build-and-test", ["compute", "ssh", "probe@" + name, *connection,
        "--ssh-key-expire-after=2h", "--command=" + build],
        timeout=1800 if args.platform == "windows" else 4800, parse=False)
    if args.platform == "windows":
        # The setup command schedules a reboot. Only the interactive task's
        # completed result can establish success; SSH setup success cannot.
        poll_script = (
            "$ErrorActionPreference='Stop'; "
            "Get-Content C:/work/.local/windows-interactive-result.json -Raw"
        )
        poll_command = "powershell.exe -NoProfile -NonInteractive -EncodedCommand " + base64.b64encode(poll_script.encode("utf-16le")).decode()
        deadline = time.monotonic() + 3600
        proof = None
        while time.monotonic() < deadline:
            try:
                raw = gcloud("read-desktop-result", ["compute", "ssh", "probe@" + name,
                    *connection, "--ssh-key-expire-after=2h", "--command=" + poll_command],
                    timeout=90, parse=False)
                proof = json.loads(raw.lstrip("\ufeff"))
            except (RuntimeError, subprocess.TimeoutExpired, json.JSONDecodeError):
                # Reboot and the deliberate outbound block temporarily interrupt
                # SSH. Neither interruption counts as a passing test.
                time.sleep(15)
                continue
            if not isinstance(proof, dict) or proof.get("status") not in ("pending", "running", "passed", "failed"):
                raise RuntimeError("Invalid interactive desktop result.")
            if proof["status"] in ("passed", "failed"):
                break
            time.sleep(15)
        # Keep raw build/native output private even when verification fails.
        logs_script = (
            "$ErrorActionPreference='Stop'; "
            "function Read-ProbeLog([string]$path) { "
            "$stream=[IO.File]::Open($path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite); "
            "$buffer=[IO.MemoryStream]::new(); try { $stream.CopyTo($buffer); "
            "return [Convert]::ToBase64String($buffer.ToArray()) "
            "} finally { $stream.Dispose(); $buffer.Dispose() } }; "
            "@{stdoutBase64=(Read-ProbeLog 'C:/work/.local/windows-interactive.stdout'); "
            "stderrBase64=(Read-ProbeLog 'C:/work/.local/windows-interactive.stderr')} | ConvertTo-Json"
        )
        logs_command = "powershell.exe -NoProfile -NonInteractive -EncodedCommand " + base64.b64encode(logs_script.encode("utf-16le")).decode()
        gcloud("collect-desktop-output", ["compute", "ssh", "probe@" + name,
            *connection, "--command=" + logs_command], timeout=120, parse=False)
        expected = {"schemaVersion": 1, "runToken": token,
            "sourceSha256": ledger["source_sha256"], "instanceId": ledger["instance_id"]}
        subprocess.run(["bun", "run", "--cwd", "packages/feasibility", "verify:desktop-proof"],
            input=json.dumps({"observation": proof, "expected": expected}),
            text=True, check=True, timeout=30)
        ledger["desktop_proof"] = proof
    ledger["proof"] = "passed"
    persist()
    print("VM build and native proof passed.", flush=True)
finally:
    # Re-observe immediately before deletion. A failed guard retains resources.
    if "instance_id" in ledger:
        instances = gcloud("observe-before-delete", ["compute", "instances", "list",
            "--filter=name=" + name])
        if instances:
            if len(instances) != 1:
                raise RuntimeError("Ambiguous cloud instance identity; cleanup refused.")
            guard(instances[0])
            gcloud("delete-instance", ["compute", "instances", "delete", name,
                "--zone=" + args.zone], timeout=300, parse=False)
        # The deadline may already have deleted the VM. Only an authoritative
        # successful list with no match permits continuing to disk/network checks.
        ledger["instance_deleted"] = True
        persist()
        disks = gcloud("verify-boot-disk-deletion", ["compute", "disks", "list",
            "--filter=name=" + name])
        if disks:
            raise RuntimeError("The disposable boot disk remains; retained cleanup evidence.")
    for resource in reversed(ledger["resources"]):
        observed = gcloud("observe-" + resource["group"][-1],
            [*resource["group"], "describe", name, *resource["scope"]])
        if (observed["id"] != resource["id"] or observed["selfLink"] != resource["selfLink"]
                or observed.get("description") != "Disposable native test " + token):
            raise RuntimeError("Cloud network ownership mismatch; cleanup refused.")
        gcloud("delete-" + resource["group"][-1],
            [*resource["group"], "delete", name, *resource["scope"]], parse=False)
        resource["deleted"] = True
        persist()
    print("Disposable cloud resource cleanup completed.", flush=True)
