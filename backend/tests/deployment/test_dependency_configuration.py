from fixture import *
import hashlib
import json
import re

source = pathlib.Path("/source/deploy-backend.sh").read_text()
node = shutil.which("node")
require(node is not None, "Node runtime available")

def extract(name):
    start = name + "() {"
    require(source.count("\n" + start) == 1,
            "Original function located: " + name)
    body = source.split("\n" + start, 1)[1]
    boundary = re.search(
        r"\n[a-zA-Z_][a-zA-Z0-9_]*\(\) \{",
        body
    )
    require(boundary is not None,
            "Next Bash function boundary: " + name)
    block = body[:boundary.start()]
    end = block.rfind("\n}")
    require(end >= 0,
            "Complete Bash function: " + name)
    return start + block[:end + 2] + "\n"

functions = "\n".join(extract(n) for n in (
    "private_directory",
    "cleanup_dependency_cache",
    "dependency_inputs",
    "install_release_dependencies",
    "connect_release_configuration"
))

release_id = "aaaaaaaaaaaa-12345-1"

shell = r"""
set -Eeuo pipefail
umask 077
deployment_home=/home/ec2-user
deployment_root="$1"
release_id="$2"
NODE_EXECUTABLE="$3"
operation="$4"
dependencies_ready="$5"
release_directory="$deployment_root/releases/$release_id"
mode=deploy
lock_held=1
lock_fd=
artifact_verified=1
dependency_cache=
configuration_ready=0

stage_begin() { :; }

fail() {
    printf 'FAILED_STAGE=%s\n' "$2"
    exit "$1"
}

""" + functions + r"""

finish_probe() {
    local rc=$?
    trap - EXIT
    cleanup_dependency_cache || exit 70
    exit "$rc"
}

trap finish_probe EXIT

if [[ "$operation" == dependency ]]; then
    install_release_dependencies
    [[ "$dependencies_ready" == 1 ]]
else
    connect_release_configuration
    [[ "$configuration_ready" == 1 ]]
fi
"""

syntax = run_command(["bash", "-n", "-c", shell])

require(
    syntax.returncode == 0
    and not syntax.stderr.strip(),
    "Extracted Bash syntax and heredoc integrity"
)

def sha(raw):
    return hashlib.sha256(raw).hexdigest()

def put_json(path, obj):
    return write_file(path, json.dumps(obj))

cases = [
    ("dependency", "valid", 0),
    ("dependency", "ci_failure", 12),
    ("dependency", "tree_failure", 12),
    ("dependency", "missing_lock", 12),
    ("dependency", "tampered_lock", 12),
    ("dependency", "existing_modules", 12),
    ("dependency", "wrong_npm", 12),
    ("configuration", "missing_env", 12),
    ("configuration", "public_env", 12),
    ("configuration", "missing_password", 12),
    ("configuration", "missing_ca", 12),
    ("configuration", "invalid_ca", 12),
    ("configuration", "dependency_gate", 12)
]

names = {
    "valid": "Valid dependency installation control",
    "ci_failure": "npm ci failure blocks installation",
    "tree_failure": "Dependency tree failure blocks installation",
    "missing_lock": "Missing lockfile rejected",
    "tampered_lock": "Tampered lockfile rejected",
    "existing_modules": "Existing node_modules rejected",
    "wrong_npm": "Wrong npm version rejected",
    "missing_env": "Missing shared environment rejected",
    "public_env": "Public shared environment rejected",
    "missing_password": "Missing required DB password rejected",
    "missing_ca": "Missing TLS certificate rejected",
    "invalid_ca": "Invalid TLS certificate rejected",
    "dependency_gate": "Configuration blocked before dependencies ready"
}

def run_case(operation, scenario, expected):
    work = workspace()

    try:
        root = work / "deployment"
        root.mkdir(mode=0o700)

        for name in ("staging", "releases", "shared", "state"):
            (root / name).mkdir(mode=0o700)

        release = root / "releases" / release_id
        release.mkdir(mode=0o700)

        previous = root / "releases" / "previous"
        previous.mkdir(mode=0o700)

        sentinel = write_file(previous / "sentinel", "previous")
        current = root / "current"
        current.symlink_to("releases/previous")

        pkg = {"name": "fixture", "version": "1.0.0"}
        lock = {
            "name": "fixture",
            "version": "1.0.0",
            "lockfileVersion": 3,
            "packages": {"": pkg}
        }

        package_path = put_json(release / "package.json", pkg)
        lock_path = put_json(release / "package-lock.json", lock)

        entries = []
        for path in (package_path, lock_path):
            raw = path.read_bytes()
            entries.append({
                "path": path.name,
                "size": len(raw),
                "sha256": sha(raw)
            })

        put_json(release / "release-manifest.json", {
            "files": entries,
            "lockfileSha256": sha(lock_path.read_bytes())
        })

        bindir = work / "bin"
        bindir.mkdir(mode=0o700)

        npm_log = work / "npm-calls"
        npm_version = "9.0.0" if scenario == "wrong_npm" else "10.9.8"
        ci_rc = 42 if scenario == "ci_failure" else 0
        ls_rc = 43 if scenario == "tree_failure" else 0

        npm_body = f"""
printf '%s\\n' "$1" >> '{npm_log}'
case "$1" in
    --version) printf '%s\\n' '{npm_version}' ;;
    ci) exit {ci_rc} ;;
    ls) exit {ls_rc} ;;
    *) exit 99 ;;
esac
"""

        make_stub(bindir, "npm", npm_body)

        if scenario == "missing_lock":
            lock_path.unlink()
        elif scenario == "tampered_lock":
            with lock_path.open("ab") as handle:
                handle.write(b"\n")
        elif scenario == "existing_modules":
            (release / "node_modules").mkdir(mode=0o700)

        env = stub_environment(bindir)

        # Configuration tests use synthetic values only.
        shared_env = root / "shared" / ".env"
        ca_path = root / "shared" / "fixture-ca.pem"

        values = {
            "DB_HOST": "fixture.ap-northeast-2.rds.amazonaws.com",
            "DB_PORT": "3306",
            "DB_USERNAME": "fixture",
            "DB_PASSWORD": "synthetic-password",
            "DB_DATABASE": "hobbystamp",
            "DB_SSL_CA_PATH": str(ca_path),
            "JWT_SECRET": "synthetic-secret",
            "JWT_ISSUER": "fixture",
            "JWT_AUDIENCE": "fixture",
            "FRONTEND_URL": "https://example.invalid",
            "NODE_ENV": "production"
        }

        if operation == "configuration":
            if scenario == "missing_password":
                del values["DB_PASSWORD"]

            if scenario != "missing_env":
                write_file(
                    shared_env,
                    "".join(f"{k}={v}\n" for k,v in values.items())
                )

            if scenario == "public_env":
                shared_env.chmod(0o644)

            if scenario == "invalid_ca":
                write_file(ca_path, "not a certificate")

            # Minimal deterministic dependency doubles.
            dotenv = release / "node_modules" / "dotenv" / "index.js"

            write_file(dotenv, r"""
exports.parse = function(raw) {
    const result = {};
    for (const line of raw.toString().split("\n")) {
        const i = line.indexOf("=");
        if (i > 0) result[line.slice(0,i)] = line.slice(i+1);
    }
    return result;
};
""")

            write_file(
                release / "dist/config/env.config.js",
                "exports.validateStartupEnvironment = () => {};\n"
            )

            write_file(
                release / "dist/config/database-tls.js",
                "throw new Error('Unexpected TLS resolver call');\n"
            )

        initial_env = (
            shared_env.read_bytes()
            if shared_env.exists() else None
        )

        dependencies_ready = (
            "0" if scenario == "dependency_gate" else "1"
        )

        result = run_command([
            "bash", "-c", shell, "probe",
            str(root), release_id, node,
            operation, dependencies_ready
        ], env=env, timeout=60)

        ok = result.returncode == expected

        if expected == 12:
            stage = (
                "dependency_installation"
                if operation == "dependency"
                else "release_configuration"
            )
            ok = ok and f"FAILED_STAGE={stage}" in result.stdout
        else:
            ok = ok and (
                "Lockfile-based production dependency installation: PASS"
                in result.stdout
            )

        calls = (
            npm_log.read_text().splitlines()
            if npm_log.exists() else []
        )

        expected_calls = {
            "valid": ["--version", "ci", "ls"],
            "ci_failure": ["--version", "ci"],
            "tree_failure": ["--version", "ci", "ls"],
            "wrong_npm": ["--version"]
        }.get(scenario, [])

        ok = ok and calls == expected_calls

        # Every case must preserve the old release.
        ok = (
            ok
            and current.readlink() == pathlib.Path("releases/previous")
            and sentinel.read_text() == "previous"
            and not list((root / "staging").iterdir())
            and not os.path.lexists(release / ".env")
        )

        if initial_env is not None:
            ok = ok and shared_env.read_bytes() == initial_env
        else:
            ok = ok and not shared_env.exists()

        if not ok:
            print("Scenario:", scenario)
            print("Expected exit:", expected)
            print("Actual exit:", result.returncode)
            print("npm calls:", calls)
            print(result.stdout)
            print(result.stderr)

        require(ok, names[scenario])

    finally:
        cleanup(work)

completed = []

for case in cases:
    run_case(*case)
    completed.append(case[1])

require(
    completed == [case[1] for case in cases],
    "All registered scenarios executed"
)

print(
    f"Dependency and configuration tests: "
    f"{len(completed)}/{len(cases)} PASS",
    flush=True
)
