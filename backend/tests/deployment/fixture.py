import os
import pathlib
import subprocess
import tempfile
import shutil
import stat
import socket

ROOT = pathlib.Path("/home/ec2-user")
PROBE = pathlib.Path("/probe")

def require(condition, name):
    if not condition:
        raise RuntimeError(name)
    print(name + ": PASS", flush=True)

def workspace():
    return pathlib.Path(tempfile.mkdtemp(
        prefix="day8-test-", dir=ROOT
    ))

def cleanup(path):
    path = pathlib.Path(path)
    if path.parent != ROOT or not path.name.startswith("day8-test-"):
        raise RuntimeError("Unsafe cleanup target")
    if path.is_symlink():
        raise RuntimeError("Unsafe cleanup symlink")
    shutil.rmtree(path)

def write_file(path, content, mode=0o600):
    path = pathlib.Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(
        path,
        os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW,
        mode
    )
    with os.fdopen(fd, "w") as handle:
        handle.write(content)
    return path

def make_stub(directory, name, body):
    if pathlib.Path(name).name != name:
        raise RuntimeError("Unsafe stub name")
    return write_file(
        pathlib.Path(directory) / name,
        "#!/bin/bash\nset -eu\n" + body + "\n",
        0o700
    )

def run_command(args, env=None, timeout=15):
    return subprocess.run(
        args,
        env=env,
        capture_output=True,
        text=True,
        timeout=timeout,
        check=False
    )

def stub_environment(directory):
    env = {
        "PATH": str(directory) + ":/usr/bin:/bin",
        "HOME": str(ROOT),
        "LANG": "C",
        "LC_ALL": "C"
    }
    return env
