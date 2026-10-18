"""Exercise verified packaged database tools in a positively owned disposable database."""

import argparse
import importlib.util
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import sys
import tempfile

spec = importlib.util.spec_from_file_location("database_resources", Path(__file__).with_name("database-resources.py"))
resources = importlib.util.module_from_spec(spec)
spec.loader.exec_module(resources)


def verify(args):
    if sys.platform not in ("darwin", "linux"):
        raise RuntimeError("This fixture requires private Unix sockets; Windows fixture remains pending")
    tool = resources.resource_tool()
    resources.run([str(tool), "verify", args.target, str(args.resources), args.manifest_sha256])
    root = Path(tempfile.mkdtemp(prefix="eb-resource-", dir="/tmp"))
    root.chmod(0o700)
    marker = root / "owned-disposable-fixture"
    identity = secrets.token_hex(24)
    marker.write_text(identity)
    data = root / "data"
    socket = root / "socket"
    socket.mkdir(mode=0o700)
    password = secrets.token_hex(32)
    password_file = root / "password"
    password_file.write_text(password + "\n")
    password_file.chmod(0o600)
    pgpass = root / "pgpass"
    pgpass.write_text("*:*:*:resource_owner:" + password + "\n")
    pgpass.chmod(0o600)
    env = {name: value for name, value in os.environ.items() if not name.startswith("PG")}
    env.update(PGPASSFILE=str(pgpass), PGHOST=str(socket), PGPORT="5432", PGUSER="resource_owner", PGDATABASE="postgres")
    binaries = args.resources / "bin"
    started = False
    stopped = False
    try:
        resources.run([str(binaries / "initdb"), "-D", str(data), "--username=resource_owner", "--locale=C",
                       "--encoding=UTF8", "--auth-local=scram-sha-256", "--auth-host=reject",
                       "--pwfile=" + str(password_file)], env=env)
        options = f"-c listen_addresses='' -c unix_socket_directories='{socket}' -c unix_socket_permissions=0700 -c fsync=on -c synchronous_commit=on -c full_page_writes=on"
        # The fixture alone has a bounded start wait. Production crash recovery
        # and progress handling belong to the durable supervisor.
        started = True
        resources.run([str(binaries / "pg_ctl"), "-D", str(data), "-l", str(root / "server.log"),
                       "-o", options, "-w", "-t", "30", "start"], env=env)
        sql = """
CREATE EXTENSION pg_trgm;
CREATE TABLE fixture_rows(id integer PRIMARY KEY, amount_minor integer NOT NULL, label text NOT NULL);
INSERT INTO fixture_rows VALUES (1,1250,'Presupuesto español');
DO $$ BEGIN
 IF current_setting('server_encoding') <> 'UTF8'
 OR current_setting('fsync') <> 'on'
 OR current_setting('synchronous_commit') <> 'on'
 OR current_setting('full_page_writes') <> 'on'
 OR similarity('budget','budgets') <= 0
 OR convert_from(convert_to('Español','LATIN1'),'LATIN1') <> 'Español'
 OR to_tsvector('spanish','presupuestos') = ''::tsvector
 OR NOT EXISTS (SELECT FROM pg_timezone_names WHERE name='America/New_York')
 THEN RAISE EXCEPTION 'Resource runtime mismatch'; END IF;
END $$;
"""
        resources.run([str(binaries / "psql"), "-X", "-v", "ON_ERROR_STOP=1", "-c", sql], env=env)
        # A missing password must not be accepted by the supposedly private fixture.
        denied = env.copy()
        denied["PGPASSFILE"] = str(root / "absent-password")
        refusal = subprocess.run([str(binaries / "psql"), "-X", "-w", "-c", "SELECT 1"],
                                 env=denied, capture_output=True, timeout=10)
        if refusal.returncode == 0 or b"no password supplied" not in refusal.stderr:
            raise RuntimeError("Database authentication negative control failed")
        archive = root / "fixture.dump"
        resources.run([str(binaries / "pg_dump"), "--format=custom", "--file=" + str(archive)], env=env)
        resources.run([str(binaries / "psql"), "-X", "-v", "ON_ERROR_STOP=1", "-c", "CREATE DATABASE resource_restore"], env=env)
        resources.run([str(binaries / "pg_restore"), "--exit-on-error", "--dbname=resource_restore", str(archive)], env=env)
        restored = env.copy()
        restored["PGDATABASE"] = "resource_restore"
        row = resources.run([str(binaries / "psql"), "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c",
                             "SELECT amount_minor::text || ':' || label FROM fixture_rows WHERE id=1"], env=restored).strip()
        if row != "1250:Presupuesto español":
            raise RuntimeError("Packaged dump and restore changed committed data")
        backup = root / "physical"
        resources.run([str(binaries / "pg_basebackup"), "--pgdata=" + str(backup), "--checkpoint=fast", "--wal-method=stream"], env=env)
        resources.run([str(binaries / "pg_verifybackup"), str(backup)], env=env)
        resources.run([str(binaries / "pg_controldata"), str(data)], env=env)
    finally:
        if marker.read_text() != identity or data.parent != root:
            raise RuntimeError("Disposable database ownership mismatch; cleanup refused")
        if started:
            status = subprocess.run([str(binaries / "pg_ctl"), "-D", str(data), "status"], env=env,
                                    capture_output=True, timeout=10)
            if status.returncode == 0:
                resources.run([str(binaries / "pg_ctl"), "-D", str(data), "-m", "fast", "-w", "-t", "30", "stop"], env=env)
            elif status.returncode != 3:
                raise RuntimeError("Disposable database state is uncertain; cleanup refused")
            stopped = not (data / "postmaster.pid").exists()
        else:
            stopped = True
        if not stopped:
            raise RuntimeError("Disposable database did not stop; files retained")
        shutil.rmtree(root)
    print(json.dumps({"verified": True, "authentication": "scram-sha-256", "network": "private-unix-socket",
                      "extensionsAndAssets": True, "logicalRestore": True, "physicalBackupVerified": True,
                      "ownedFixtureRemoved": stopped and not root.exists()}))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--resources", type=Path, required=True)
    parser.add_argument("--target", required=True)
    parser.add_argument("--manifest-sha256", required=True)
    try:
        verify(parser.parse_args())
    except (OSError, RuntimeError, subprocess.SubprocessError, ValueError) as error:
        print(str(error) if isinstance(error, RuntimeError) else "Database resource runtime validation failed", file=sys.stderr)
        raise SystemExit(1) from None


if __name__ == "__main__":
    main()
