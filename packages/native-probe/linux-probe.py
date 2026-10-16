"""Build and run the disposable Linux native fixture without host mounts."""

import argparse
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import uuid

root = Path(__file__).resolve().parents[2]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--minimum-runtime", action="store_true",
    help="Use the pinned older ABI environment for the minimum-library proof")
parser.add_argument("--physical-recovery-only", action="store_true")
args = parser.parse_args()
if args.minimum_runtime and args.physical_recovery_only:
    parser.error("The recovery-only workload uses the standard environment.")
if sys.platform == "darwin":
    socket = Path.home() / ".docker/run/docker.sock"
elif sys.platform == "linux":
    socket = Path("/var/run/docker.sock")
else:
    raise SystemExit("This Linux fixture runner requires a local Mac or Linux Docker daemon.")
if not socket.is_socket():
    raise SystemExit("The local Docker socket is unavailable.")
if shutil.disk_usage(root).free < 8 * 1024**3:
    raise SystemExit("The Linux build proof requires at least 8 GiB of free workspace disk space.")

(root / ".local").mkdir(exist_ok=True)
work = Path(tempfile.mkdtemp(prefix="native-linux-run-", dir=root / ".local"))
name = "eb-native-linux-" + str(uuid.uuid4())
image = None
config = work / "docker-config"
config.mkdir()
settings = {"auths": {}}
plugins = Path("/Applications/Docker.app/Contents/Resources/cli-plugins")
if plugins.is_dir():
    settings["cliPluginsExtraDirs"] = [str(plugins)]
(config / "config.json").write_text(json.dumps(settings))
docker = ["docker", "--config", str(config), "--host", "unix://" + str(socket)]
try:
    context = work / "context"
    context.mkdir()
    files = ["package.json", "bun.lock", "turbo.json", "tsconfig.json", "eslint.config.mjs"]
    files += subprocess.check_output(
        ["git", "ls-files", "--cached", "packages/native-probe", "packages/feasibility"],
        cwd=root, text=True,
    ).splitlines()
    for name_in_repository in set(files):
        source = root / name_in_repository
        if not source.is_file():
            raise SystemExit("A required tracked build input is missing.")
        destination = context / name_in_repository
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, destination)
    if not (context / "packages/native-probe/linux.Dockerfile").is_file():
        raise SystemExit("Stage the reviewed Linux probe sources before running this fixture.")
    image_file = work / "image-id"
    subprocess.run(
        [*docker, "build", "--pull=false", "--progress=plain", "--iidfile", str(image_file),
         *(["--build-arg", "PROBE_BASE_IMAGE=registry.opensuse.org/opensuse/leap@sha256:6314283eea5f0d34e644673aa18f01f602de60947775de0e1c5ce4ed2b3b5b47",
            "--build-arg", "PROBE_MINIMUM_RUNTIME=true"] if args.minimum_runtime else []),
         *(["--build-arg", "PROBE_PHYSICAL_RECOVERY_ONLY=true"] if args.physical_recovery_only else []),
         "-f", str(context / "packages/native-probe/linux.Dockerfile"),
         "-t", "essential-budget-native-linux-probe:local", str(context)],
        check=True, timeout=1800,
    )
    image = image_file.read_text().strip()
    if not re.fullmatch(r"sha256:[0-9a-f]{64}", image):
        raise SystemExit("The built image identifier is invalid.")
    subprocess.run(
        [*docker, "run", "--rm", "--init", "--pull=never", "--network=none",
         "--cap-drop=ALL", "--security-opt=no-new-privileges", "--memory=4g", "--cpus=2",
         "--shm-size=256m", "--pids-limit=512", "--name", name,
         "--label", "org.essential-budget.native-run=" + name, image],
        check=True, timeout=480 if args.physical_recovery_only else 120,
    )
finally:
    observation = subprocess.run([*docker, "inspect", name], capture_output=True, text=True)
    if observation.returncode == 0:
        [container] = json.loads(observation.stdout)
        if (
            container["Image"] == image
            and container["Config"]["Labels"].get("org.essential-budget.native-run") == name
            and container["Mounts"] == []
            and container["HostConfig"]["Privileged"] is False
            and container["HostConfig"]["NetworkMode"] == "none"
        ):
            subprocess.run([*docker, "rm", "--force", container["Id"]], check=True)
        else:
            raise SystemExit("Container ownership check failed; fixture retained.")
    shutil.rmtree(work)
