from fixture import *
import re
import json

source = pathlib.Path("/source/deploy-backend.sh").read_text()
node = shutil.which("node")
require(node is not None, "Node runtime available")

def extract(name):
    start = name + "() {"
    require(
        source.count("\n" + start) == 1,
        "Original function located: " + name
    )
    body = source.split("\n" + start, 1)[1]
    boundary = re.search(
        r"\n[a-zA-Z_][a-zA-Z0-9_]*\(\) \{",
        body
    )
    require(boundary is not None,
            "Next function boundary: " + name)
    block = body[:boundary.start()]
    end = block.rfind("\n}")
    require(end >= 0, "Complete function: " + name)
    return start + block[:end+2] + "\n"

functions = "\n".join(extract(n) for n in (
    "private_directory",
    "execute_release_migrations",
    "record_release_transition",
    "switch_current_release"
))

release_id = "aaaaaaaaaaaa-12345-1"

shell = r"""
set -Eeuo pipefail
umask 077

deployment_home="$1"
deployment_root="$deployment_home/deployment"
release_id="$2"
NODE_EXECUTABLE="$3"
configuration_ready="$4"
operation="$5"

release_directory="$deployment_root/releases/$release_id"
state_directory="$deployment_root/state"
transition_path="$state_directory/transition.json"

mode=deploy
lock_held=1
lock_fd=
artifact_verified=1
dependencies_ready=1
migration_ready=0
migration_rollback_safe=0
transition_ready=0
activation_attempted=0

stage_begin() { :; }

fail() {
    printf 'FAILED_STAGE=%s\n' "$2"
    exit "$1"
}

finish_probe() {
    local rc=$?
    trap - EXIT
    printf 'MIGRATION_READY=%s\n' "$migration_ready"
    printf 'ROLLBACK_SAFE=%s\n' "$migration_rollback_safe"
    printf 'ACTIVATION_ATTEMPTED=%s\n' "$activation_attempted"
    exit "$rc"
}

trap finish_probe EXIT

""" + functions + r"""

case "$operation" in
    migration) execute_release_migrations ;;
    transition_gate) record_release_transition ;;
    switch_gate) switch_current_release ;;
    *) exit 99 ;;
esac
"""

syntax = run_command(["bash", "-n", "-c", shell])

require(
    syntax.returncode == 0 and not syntax.stderr.strip(),
    "Bash syntax and heredoc integrity"
)

runner_code = r"""
const fs = require("node:fs");
const path = require("node:path");

const scenario = SCENARIO;
const log = path.join(process.env.HOME, "migration-calls");
const command = process.argv[2];

fs.appendFileSync(log, command + "\n");

const calls = fs.readFileSync(log, "utf8").trim().split("\n");
const hasRun = calls.includes("run");

function history(pending, changed=false) {
    console.log("Database identity: PASS");
    console.log("TLS verification: PASS");
    console.log("Migration history: PASS");
    console.log("Expected migrations: 11");
    console.log("Applied migrations: " + (11-pending));
    console.log("Pending migrations: " + pending);

    for (let i=0; i<11; i++) {
        const prefix = i < 11-pending ? "APPLIED" : "PENDING";
        let name = "Fixture" + (1700000000000+i);

        if (changed && i===10) {
            name = "Changed" + (1700000000000+i);
        }

        if (scenario==="unordered" && i===10) {
            name = "Fixture" + 1699999999999;
        }

        console.log(prefix + ": " + name);
    }

    if (scenario==="duplicate_status") {
        console.log("Pending migrations: " + pending);
    }
}

if (command==="status") {
    if (scenario==="status_failure") process.exit(1);

    if (scenario==="no_pending") {
        history(0);
    } else if (!hasRun) {
        history(1);
    } else if (scenario==="pending_remains") {
        history(1);
    } else {
        history(0, scenario==="changed_history");
    }
} else if (command==="run") {
    if (scenario==="execution_blocked") process.exit(2);
    if (scenario==="execution_failure") process.exit(1);

    console.log("Database migration lock: ACQUIRED");

    if (scenario!=="missing_lock_release") {
        console.log("Database migration lock: RELEASED");
    }

    if (scenario!=="missing_connection_close") {
        console.log("Migration database connection: CLOSED");
    }
} else {
    process.exit(99);
}
"""

cases = [
    ("no_pending", 0, None, ["status"], 1),
    ("pending_success", 0, None, ["status","run","status"], 0),
    ("status_failure", 13, "migration_status", ["status"], 0),
    ("duplicate_status", 13, "migration_status", ["status"], 0),
    ("unordered", 13, "migration_status", ["status"], 0),
    ("execution_blocked", 13, "migration_execution_blocked",
        ["status","run"], 0),
    ("execution_failure", 13, "migration_execution",
        ["status","run"], 0),
    ("missing_lock_release", 13, "migration_execution",
        ["status","run"], 0),
    ("missing_connection_close", 13, "migration_execution",
        ["status","run"], 0),
    ("pending_remains", 13, "migration_post_status",
        ["status","run","status"], 0),
    ("changed_history", 13, "migration_post_status",
        ["status","run","status"], 0),
    ("db_host_mismatch", 13, "migration_configuration", [], 0),
    ("missing_runner", 13, "migration_configuration", [], 0),
    ("configuration_gate", 13, "release_migration", [], 0),
    ("transition_gate", 14, "transition_record", [], 0),
    ("switch_gate", 14, "current_switch", [], 0)
]

def run_case(scenario, expected, stage, expected_calls, safe):
    work = workspace()

    try:
        home = work / "home"
        home.mkdir(mode=0o700)

        root = home / "deployment"
        root.mkdir(mode=0o700)

        for name in ("shared", "releases", "state", "staging"):
            (root / name).mkdir(mode=0o700)

        legacy_parent = home / ".hobbystamp-200-8._b1in3zq"
        legacy_parent.mkdir(mode=0o700)
        legacy = legacy_parent / "backend"
        legacy.mkdir(mode=0o700)

        release = root / "releases" / release_id
        release.mkdir(mode=0o700)

        sentinel = write_file(legacy / "sentinel", "old-release")
        current = root / "current"
        current.symlink_to(legacy)

        values = {
            "DB_HOST": "fixture.ap-northeast-2.rds.amazonaws.com",
            "DB_PORT": "3306",
            "DB_USERNAME": "fixture",
            "DB_PASSWORD": "synthetic-password",
            "DB_DATABASE": "hobbystamp",
            "DB_SSL_CA_PATH": "/fixture/ca.pem",
            "NODE_ENV": "production"
        }

        def dotenv(v):
            return "".join(f"{k}={x}\n" for k,x in v.items())

        old_env = write_file(legacy / ".env", dotenv(values))

        if scenario=="db_host_mismatch":
            values["DB_HOST"] = (
                "different.ap-northeast-2.rds.amazonaws.com"
            )

        shared = write_file(root / "shared" / ".env", dotenv(values))
        (release / ".env").symlink_to(shared)

        write_file(
            release / "node_modules/dotenv/index.js",
            r"""
exports.parse = function(raw) {
    const result = {};
    for (const line of raw.toString().split("\n")) {
        const i = line.indexOf("=");
        if (i > 0) result[line.slice(0,i)] = line.slice(i+1);
    }
    return result;
};
"""
        )

        if scenario!="missing_runner":
            write_file(
                release / "dist/config/deployment-migration-runner.js",
                runner_code.replace("SCENARIO", json.dumps(scenario))
            )

        bindir = work / "bin"
        bindir.mkdir(mode=0o700)

        # Any unexpected infrastructure command must fail.
        for name in ("aws", "mysql", "pm2", "curl"):
            make_stub(
                bindir, name,
                f"touch '{work / 'unexpected-command'}'\nexit 99"
            )

        old_bytes = old_env.read_bytes()
        shared_bytes = shared.read_bytes()
        old_identity = legacy.stat().st_ino

        operation = (
            scenario if scenario in ("transition_gate","switch_gate")
            else "migration"
        )

        result = run_command([
            "bash", "-c", shell, "probe",
            str(home), release_id, node,
            "0" if scenario=="configuration_gate" else "1",
            operation
        ], env=stub_environment(bindir), timeout=60)

        log = home / "migration-calls"
        calls = log.read_text().splitlines() if log.exists() else []

        ok = result.returncode == expected
        ok = ok and calls == expected_calls

        if stage:
            ok = ok and f"FAILED_STAGE={stage}" in result.stdout
        else:
            ok = ok and "Release migration: PASS" in result.stdout

        ready = 1 if expected==0 else 0

        ok = (
            ok
            and f"MIGRATION_READY={ready}" in result.stdout
            and f"ROLLBACK_SAFE={safe}" in result.stdout
            and "ACTIVATION_ATTEMPTED=0" in result.stdout
            and current.readlink() == legacy
            and legacy.stat().st_ino == old_identity
            and sentinel.read_text() == "old-release"
            and old_env.read_bytes() == old_bytes
            and shared.read_bytes() == shared_bytes
            and not list((root / "state").iterdir())
            and not (work / "unexpected-command").exists()
        )

        if not ok:
            print("Scenario:", scenario)
            print("Expected exit:", expected)
            print("Actual exit:", result.returncode)
            print("Expected calls:", expected_calls)
            print("Actual calls:", calls)
            print(result.stdout)
            print(result.stderr)

        require(ok, scenario)

    finally:
        cleanup(work)

completed = []

for case in cases:
    run_case(*case)
    completed.append(case[0])

require(
    completed == [case[0] for case in cases],
    "All registered scenarios executed"
)

print(
    f"Migration failure tests: "
    f"{len(completed)}/{len(cases)} PASS",
    flush=True
)
