"""Opt-in physical backup proof against a newly initialized disposable cluster."""

import json
import os
from pathlib import Path
import secrets
import shutil
import socket as network
import subprocess
import tempfile
import time
import uuid


repository = Path(__file__).resolve().parents[3]
binary = repository / "packages/native-probe/src-tauri/resources/postgres/bin"
if os.name not in ("posix", "nt"):
    raise SystemExit("The physical recovery fixture requires a supported native host.")
if not (binary / ("pg_waldump.exe" if os.name == "nt" else "pg_waldump")).is_file():
    raise SystemExit("Rebuild native PostgreSQL resources with pg_waldump before this proof.")
if shutil.disk_usage(tempfile.gettempdir()).free < 2300 * 1024 * 1024:
    raise SystemExit("Physical recovery proof needs at least 2300 MiB of free scratch space.")

environment = {key: value for key, value in os.environ.items() if not key.upper().startswith("PG")}
environment.update({"LC_ALL": "C", "LANG": "C", "PGCONNECT_TIMEOUT": "5"})
# Short socket path also avoids the operating system's Unix socket length limit.
root = Path(tempfile.mkdtemp(prefix="eb-backup-"))
marker = str(uuid.uuid4())
(root / ".disposable-fixture").write_text(marker)
root.chmod(0o700)
socket = root / "socket"
socket.mkdir(mode=0o700)
source = root / "source"
scratch = root / "scratch"
full = root / "full"
incremental = root / "incremental"
fallback = root / "fallback"
started = time.monotonic()
stage = "initialization"
receipt = {"proof": "native-physical-recovery", "postgres": "17.11"}
host = socket
command_number = 0


def run(program, arguments, input_text=None, expected=0, command_environment=None):
    global command_number
    command_number += 1
    # PostgreSQL descendants on Windows can inherit pg_ctl's output handles.
    # Files avoid waiting for pipe EOF after the short-lived parent has exited.
    with (root / f"command-{command_number}.stdout").open("w+") as output, \
            (root / f"command-{command_number}.stderr").open("w+") as errors:
        result = subprocess.run([str(binary / program), *map(str, arguments)], input=input_text,
                                env=command_environment or environment, text=True,
                                stdout=output, stderr=errors, timeout=180)
        output.seek(0)
        errors.seek(0)
        stdout, stderr = output.read(), errors.read()
    if result.returncode != expected:
        receipt["commandFailure"] = {"program": program, "actualExit": result.returncode, "expectedExit": expected}
        # Retain diagnostics locally, without copying paths into public evidence.
        (repository / ".local").mkdir(exist_ok=True)
        (repository / ".local/recovery-postgres-failure.log").write_text(stdout + stderr)
        raise RuntimeError(f"{program} failed during {stage}; exit {result.returncode}")
    return stdout.strip()


def guard():
    if root.is_symlink() or (root / ".disposable-fixture").read_text() != marker:
        raise RuntimeError("Disposable fixture identity changed; cleanup refused")


def sql(statement, variables=()):
    return run("psql", ["-X", "-A", "-t", "--no-password", "-v", "ON_ERROR_STOP=1",
                        "-h", host, "-U", "fixture", "-d", "postgres", *variables], statement)


def start(data):
    guard()
    run("pg_ctl", ["-D", data, "-l", root / (data.name + ".log"), "-w", "start"])


def stop(data):
    guard()
    run("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"])


def fingerprint():
    return sql("SELECT count(*) || '|' || sum(octet_length(payload)) || '|' || "
               "md5(string_agg(md5(payload), '' ORDER BY id)) FROM synthetic;")


try:
    password_file = root / "init-password"
    if os.name == "nt":
        # A protected explicit user SID remains usable by initdb's restricted
        # token; an Administrators-only rule does not. Never use inherited ACLs.
        acl_script = "$ErrorActionPreference='Stop'; $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User; " \
            "$acl=[Security.AccessControl.DirectorySecurity]::new(); $acl.SetOwner($sid); " \
            "$acl.SetAccessRuleProtection($true,$false); " \
            "$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow')); " \
            "Set-Acl -LiteralPath $env:EB_RECOVERY_ROOT -AclObject $acl; " \
            "$actual=Get-Acl -LiteralPath $env:EB_RECOVERY_ROOT; " \
            "if (-not $actual.AreAccessRulesProtected -or $actual.Access.Count -ne 1 -or " \
            "$actual.Access[0].IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -ne $sid.Value) { throw 'Fixture ACL mismatch' }"
        subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", acl_script],
                       env={**environment, "EB_RECOVERY_ROOT": str(root)},
                       check=True, capture_output=True, timeout=30)
        environment["PGPASSWORD"] = secrets.token_urlsafe(32)
        password_file.write_text(environment["PGPASSWORD"])
        with network.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            environment["PGPORT"] = str(listener.getsockname()[1])
        host = "127.0.0.1"
    assert run("postgres", ["--version"]) == "postgres (PostgreSQL) 17.11"
    run("initdb", ["-D", source, "-U", "fixture", "--auth-local=trust",
                   *(["--auth-host=scram-sha-256", "--pwfile", password_file] if os.name == "nt" else ["--auth-host=reject"]),
                   "--no-locale", "--encoding=UTF8", "--data-checksums"])
    if password_file.exists(): password_file.unlink()
    with (source / "postgresql.conf").open("a") as config:
        config.write(("\nlisten_addresses='127.0.0.1'\nunix_socket_directories=''\nport=" + environment["PGPORT"] if os.name == "nt" else
                      "\nlisten_addresses=''\nunix_socket_directories='" + str(socket).replace("'", "''") + "'") +
                     "\nsummarize_wal=on\nmax_wal_size='128MB'\nmin_wal_size='32MB'\n")
    start(source)
    if os.name == "nt":
        run("psql", ["-X", "--no-password", "-h", host, "-U", "fixture", "-d", "postgres", "-c", "SELECT 1"],
            expected=2, command_environment={**environment, "PGPASSWORD": "invalid-synthetic-password"})
        receipt["wrongPasswordRejected"] = True
    sql("CREATE TABLE fixture_marker (value text NOT NULL); "
        "INSERT INTO fixture_marker VALUES (:'marker'); "
        "CREATE TABLE synthetic (id integer PRIMARY KEY, payload bytea NOT NULL); "
        "ALTER TABLE synthetic ALTER COLUMN payload SET STORAGE EXTERNAL; "
        "INSERT INTO synthetic SELECT i, decode(repeat(md5(i::text), 4096), 'hex') "
        "FROM generate_series(1, 8192) AS i; CHECKPOINT;", ["-v", "marker=" + marker])
    assert sql("SELECT value FROM fixture_marker;") == marker
    stage = "baseline maintenance"
    # Establish a quiescent full-backup baseline. Insert-triggered autovacuum
    # can dirty the initial heap during a slower platform's backup, obscuring
    # the one-row change this incremental-efficiency fixture measures.
    # Keep autovacuum and all durability settings enabled.
    sql("VACUUM (FREEZE, ANALYZE) synthetic; CHECKPOINT;")
    receipt["baselineVacuum"] = True
    receipt["baselineMaintenance"] = json.loads(sql(
        "SELECT json_build_object('manualVacuumCount', vacuum_count, "
        "'autoVacuumCount', autovacuum_count, 'autoAnalyzeCount', autoanalyze_count) "
        "FROM pg_stat_user_tables WHERE relname='synthetic';"))
    original = fingerprint()
    stage = "full backup verification"
    connection = ["-h", host, "-U", "fixture", "--no-password", "--checkpoint=fast", "--wal-method=stream"]
    run("pg_basebackup", [*connection, "-D", full])
    run("pg_verifybackup", [full])
    # A byte-level corruption must fail verification without weakening WAL parsing.
    manifest = json.loads((full / "backup_manifest").read_text())
    relation = next(entry["Path"] for entry in manifest["Files"]
                    if entry["Path"].startswith("base/") and entry["Size"] > 1024 * 1024)
    target = full / relation
    with target.open("r+b") as file:
        original_byte = file.read(1)
        file.seek(0)
        file.write(bytes([original_byte[0] ^ 1]))
    try:
        run("pg_verifybackup", [full], expected=1)
    finally:
        with target.open("r+b") as file:
            file.write(original_byte)
    run("pg_verifybackup", [full])
    receipt["corruptionRejected"] = True
    stage = "incremental backup verification"
    sql("UPDATE synthetic SET payload=decode(repeat('abcd',32768),'hex') WHERE id=4096; CHECKPOINT;")
    changed = fingerprint()
    assert changed != original
    run("pg_basebackup", [*connection, "-D", incremental, "--incremental=" + str(full / "backup_manifest")])
    run("pg_verifybackup", [incremental])
    storage = {}
    for name, directory in (("full", full), ("incremental", incremental)):
        total_bytes = 0
        wal_file_bytes = []
        for path in directory.rglob("*"):
            if path.is_file():
                size = path.stat().st_size
                total_bytes += size
                if path.relative_to(directory).parts[0] == "pg_wal":
                    wal_file_bytes.append(size)
        wal_bytes = sum(wal_file_bytes)
        storage[name] = {"totalBytes": total_bytes, "walBytes": wal_bytes,
                         "nonWalBytes": total_bytes - wal_bytes,
                         "walFileBytes": sorted(wal_file_bytes)}
    full_bytes = storage["full"]["totalBytes"]
    incremental_bytes = storage["incremental"]["totalBytes"]
    receipt.update({"fullBytes": full_bytes, "incrementalBytes": incremental_bytes,
                    "incrementalRatio": incremental_bytes / full_bytes,
                    "storage": storage,
                    "nonWalIncrementalRatio": storage["incremental"]["nonWalBytes"] / storage["full"]["nonWalBytes"]})
    receipt["postIncrementalMaintenance"] = json.loads(sql(
        "SELECT json_build_object('manualVacuumCount', vacuum_count, "
        "'autoVacuumCount', autovacuum_count, 'autoAnalyzeCount', autoanalyze_count) "
        "FROM pg_stat_user_tables WHERE relname='synthetic';"))
    stop(source)
    stage = "full scratch restore"
    shutil.copytree(full, scratch)
    scratch.chmod(0o700)
    start(scratch)
    assert sql("SELECT value FROM fixture_marker;") == marker
    assert fingerprint() == original
    stop(scratch)
    receipt["fullRestore"] = True
    guard()
    shutil.rmtree(scratch)
    stage = "combined scratch restore"
    run("pg_combinebackup", ["-o", scratch, full, incremental])
    run("pg_verifybackup", [scratch])
    scratch.chmod(0o700)
    start(scratch)
    assert sql("SELECT value FROM fixture_marker;") == marker
    assert fingerprint() == changed
    stop(scratch)
    receipt["incrementalRestore"] = True
    stage = "invalid chain rejection"
    run("pg_combinebackup", ["-o", root / "invalid-chain", incremental], expected=1)
    receipt["missingBaseRejected"] = True
    guard()
    shutil.rmtree(scratch)
    stage = "missing manifest full fallback"
    start(source)
    run("pg_basebackup", [*connection, "-D", root / "invalid-incremental",
                          "--incremental=" + str(root / "missing-manifest")], expected=1)
    run("pg_basebackup", [*connection, "-D", fallback])
    run("pg_verifybackup", [fallback])
    stop(source)
    fallback.chmod(0o700)
    start(fallback)
    assert sql("SELECT value FROM fixture_marker;") == marker
    assert fingerprint() == changed
    stop(fallback)
    receipt.update({"missingManifestFullFallbackRestore": True,
                    "elapsedMs": round((time.monotonic() - started) * 1000)})
    # The approved efficiency gate measures all non-WAL files, including backup
    # metadata. Preserve every WAL file and report total/WAL bytes separately.
    # Always complete correctness checks before evaluating this size benchmark.
    stage = "incremental efficiency"
    receipt["efficiencyMetric"] = "non-wal-bytes"
    receipt["nonWalEfficiencyPassed"] = receipt["nonWalIncrementalRatio"] < 0.05
    assert receipt["nonWalEfficiencyPassed"], "Small-change non-WAL incremental exceeded 5% of full fixture"
except Exception as error:
    print(json.dumps({**receipt, "stage": stage, "error": type(error).__name__}))
    raise SystemExit(1)
finally:
    guard()
    for data in (source, scratch, fallback):
        if (data / "postmaster.pid").exists():
            stop(data)
    shutil.rmtree(root)
print(json.dumps(receipt, sort_keys=True))
