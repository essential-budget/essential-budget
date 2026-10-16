"""Credential-free macOS controls; allocates only a small bounded temporary fixture."""

if not __debug__:
    raise RuntimeError("Optimized Python would disable required fixture checks")

import concurrent.futures
import json
import pathlib
import subprocess
import tempfile
import urllib.error
import urllib.request

root = pathlib.Path(__file__).resolve().parent
repository = root.parents[3]
scratch = repository / ".local" / "ios-controls"
scratch.mkdir(parents=True, exist_ok=True, mode=0o700)
subprocess.run(["xcrun", "clang-format", "--dry-run", "--Werror", *map(str, sorted(root.glob("*.[mh]")))], check=True)
with tempfile.TemporaryDirectory(dir=scratch) as directory:
    work = pathlib.Path(directory)
    for stem, source in [("pressure", "FixturePressure.m"), ("export", "FixtureExport.m"), ("server", "FixtureServer.m")]:
        control = stem + ("-control.m" if stem == "server" else "-controls.m")
        subprocess.run(["xcrun", "clang", "-fobjc-arc", "-Wall", "-Wextra", "-Wno-unused-parameter", "-Werror",
                        "-framework", "Foundation", str(root / source), str(root / control), "-o", str(work / stem)],
                       check=True, timeout=60)
    pressure = subprocess.run([str(work / "pressure"), str(work / "pressure-data")], capture_output=True, check=True, timeout=60)
    receipt = json.loads(pressure.stdout)
    assert receipt["proof"] == "pressure-local-controls" and receipt["released"]["ownedDirectoryAbsent"] is True
    subprocess.run([str(work / "export"), str(work / "empty")], check=True, timeout=15)
    assets = work / "assets"
    assets.mkdir()
    (assets / "index.html").write_bytes(b"<!doctype html><title>Synthetic control</title>")
    script = b"// synthetic concurrent response\n" * 32768
    (assets / "fixture.js").write_bytes(script)
    with (work / "server.log").open("wb") as log:
        server = subprocess.Popen([str(work / "server"), str(assets)], stdout=subprocess.PIPE, stderr=log)
        try:
            url = server.stdout.readline().decode().strip()
            assert url.startswith("http://127.0.0.1:")
            with urllib.request.urlopen(url, timeout=5) as response:
                assert response.read() == (assets / "index.html").read_bytes()

            def read_script(_):
                with urllib.request.urlopen(url + "fixture.js", timeout=10) as response:
                    assert response.headers["Content-Type"] == "text/javascript"
                    assert response.read() == script

            with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
                list(pool.map(read_script, range(12)))
            for suffix, method in [("../server.log", "GET"), ("%2e%2e/server.log", "GET"), ("", "POST")]:
                try:
                    urllib.request.urlopen(urllib.request.Request(url + suffix, method=method), timeout=5)
                    raise AssertionError("Expected request refusal")
                except urllib.error.HTTPError as error:
                    assert error.code == 404
        finally:
            server.terminate()
            server.wait(timeout=5)
            server.stdout.close()
    print(json.dumps({"proof": "ios-host-controls", "physicalPressure": receipt,
                      "concurrentAssetResponses": 12, "traversalAndMethodRefused": True,
                      "exportBoundaryControls": True}))
