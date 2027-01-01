import hashlib
import pathlib
import subprocess
import sys

source = pathlib.Path(sys.argv[1] if len(sys.argv) == 2 else "/source/deploy-backend.sh")
raw = source.read_bytes()
assert hashlib.sha256(raw).hexdigest() == "fe0e9efdf970686a6f665064101972f709aa682e266ec809b78cbbbd845bb702"
code = raw.decode("utf-8")
marker = '\ncase "$mode" in\n'
assert code.count(marker) == 1
tail = code[code.index(marker) + 1:]
stages = (
    "download_release_artifacts", "verify_release_artifacts",
    "prepare_release_directory", "install_release_dependencies",
    "connect_release_configuration", "execute_release_migrations",
    "record_release_transition", "switch_current_release",
    "switch_backend_process", "verify_backend_health",
)
all_stages = stages + ("rollback_previous_release",)

def run(mode, failure=None, evidence=True):
    assert mode in ("deploy", "rollback", "verify")
    script = "set -Eeuo pipefail\nmode=" + mode + "\n"
    script += "health_ready=0\nrollback_status=NOT_REQUIRED\nfail(){ exit \"$1\"; }\n"
    for name in all_stages:
        script += name + "(){ printf '%s\\n' " + name + "; "
        if name == failure:
            script += "exit 42; "
        if name == stages[-1] and evidence:
            script += "health_ready=1; "
        if name == all_stages[-1] and evidence:
            script += "rollback_status=SUCCESS; "
        script += ":; }\n"
    result = subprocess.run(["bash", "-s"], input=script + tail,
                            text=True, capture_output=True, timeout=5,
                            env={"PATH": "/usr/bin:/bin", "LC_ALL": "C"})
    assert not result.stderr
    return result.returncode, tuple(result.stdout.splitlines())

count = 0
def check(label, actual, expected):
    global count
    assert actual == expected, (label, actual, expected)
    count += 1
    print(label + ": PASS")

check("Actual deploy dispatch order", run("deploy"), (0, stages))
check("Actual rollback dispatch order", run("rollback"), (0, ("rollback_previous_release",)))
for index, name in enumerate(stages):
    check("Stop after failure: " + name, run("deploy", name), (42, stages[:index + 1]))
check("Rollback failure preserved", run("rollback", all_stages[-1]), (42, (all_stages[-1],)))
check("Missing health evidence fails", run("deploy", evidence=False), (70, stages))
check("Missing rollback evidence fails", run("rollback", evidence=False), (20, (all_stages[-1],)))
check("Nonoperational mode cannot enter dispatch", run("verify"), (2, ()))
assert count == 16 and source.read_bytes() == raw
print("Activation entrypoint tests: 16/16 PASS")
