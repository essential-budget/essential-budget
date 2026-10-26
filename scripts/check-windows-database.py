"""Opt-in Windows authenticated connections through the shared native libpq owner."""

import argparse
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]
OPTIONS = None


def module(name, filename):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(filename))
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


common = module("shared_connection_cases", "check-local-database.py")
postgres = module("owned_windows_postgres", "check-windows-postgres-process.py")


class WindowsDatabaseTests(common.LocalDatabaseTests):
    @classmethod
    def setUpClass(cls):
        if os.name != "nt":
            raise RuntimeError("Actual Windows authenticated connection execution is required")
        build = subprocess.run([
            "cargo", "build", "--manifest-path", str(ROOT / "apps/desktop/src-tauri/Cargo.toml"),
            "--locked", "--offline", "--no-default-features", "--features", "runtime-probe",
            "--bin", "essential-budget-local-probe", "--message-format=json",
        ], cwd=ROOT, check=True, capture_output=True, text=True, timeout=300)
        binaries = [Path(item["executable"]) for item in map(json.loads, build.stdout.splitlines())
                    if item.get("reason") == "compiler-artifact" and item.get("executable")
                    and item.get("target", {}).get("name") == "essential-budget-local-probe"]
        if len(binaries) != 1:
            raise AssertionError("Connection fixture executable is ambiguous")
        cls.binary = binaries[0]
        cls.sql("CREATE FUNCTION public.synthetic_notice(text) RETURNS text LANGUAGE plpgsql AS $$ BEGIN RAISE NOTICE '%', $1; RETURN 'ready'; END $$;")

    @classmethod
    def invoke(cls, operation="ready", directory=None, password=None, value="", extra_environment=None, digest=None):
        pid, port, image = directory or (cls.pid, cls.port, None)
        if operation == "wrong-peer":
            # Keep a real, independently verified PostgreSQL process alive while
            # the connected endpoint belongs to the synthetic protocol peer.
            pid, image = cls.pid, None
        configuration = {"role": "process_fixture", "database": "postgres",
                         "password": cls.password if password is None else password, "value": value}
        environment = common.environment()
        environment.update(extra_environment or {})
        arguments = [str(cls.binary), "connect", "x86_64-pc-windows-msvc", str(cls.resources),
                     digest or OPTIONS.manifest_sha256, str(pid), str(port), operation]
        if image is not None:
            arguments.append(str(image))
        return subprocess.run(arguments, input=json.dumps(configuration).encode(), env=environment,
                              capture_output=True, timeout=30)

    @classmethod
    def sql(cls, sql):
        environment = common.environment()
        environment["PGPASSWORD"] = cls.password
        result = subprocess.run([str(cls.resources / "bin/psql.exe"), "-X", "-w", "-At",
                                 "-h", "127.0.0.1", "-p", str(cls.port), "-U", "process_fixture",
                                 "-d", "postgres", "-v", "ON_ERROR_STOP=1"], input=sql.encode(),
                                env=environment, capture_output=True, check=True, timeout=20)
        return result.stdout.decode().strip()

    def synthetic_peer(self, response, expect_startup=True):
        return common.synthetic_peer(self.root, response, expect_startup, loopback=True)


def exercise(**fixture):
    for name, value in fixture.items():
        setattr(WindowsDatabaseTests, name, value)
    # This slice owns authenticated transport. The compiled schema scenario
    # remains in supervisor composition and its explicitly selected baseline gate.
    methods = [name for name in unittest.defaultTestLoader.getTestCaseNames(WindowsDatabaseTests)
               if name != "test_z_compiled_baseline_commits_identity_and_refuses_unsafe_replay"]
    result = postgres.processes.storage.NativeTestRunner(verbosity=2).run(unittest.TestSuite(WindowsDatabaseTests(name) for name in methods))
    if not result.wasSuccessful() or result.testsRun != 12:
        raise AssertionError("Windows authenticated connection cases failed")
    return {"authenticatedMethods": result.testsRun, "authenticatedConnectionVerified": True}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-local-database-validation", action="store_true", required=True)
    parser.add_argument("--resources", type=Path, default=os.environ.get("EB_DATABASE_RESOURCE_PATH"))
    parser.add_argument("--manifest-sha256", default=os.environ.get("EB_DATABASE_MANIFEST_SHA256"))
    OPTIONS = parser.parse_args()
    postgres.verify(OPTIONS, exercise)
