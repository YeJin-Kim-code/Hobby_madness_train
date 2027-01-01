import ast
import hashlib
import pathlib
import re
import subprocess

source = pathlib.Path("/source/deploy-backend.sh")
raw = source.read_bytes()
code = raw.decode("utf-8")

expected = "fe0e9efdf970686a6f665064101972f709aa682e266ec809b78cbbbd845bb702"

def check(ok, label):
    if not ok:
        raise RuntimeError(label)
    print(label + ": PASS", flush=True)

check(hashlib.sha256(raw).hexdigest() == expected,
      "Source integrity")

check(not raw.startswith(b"\xef\xbb\xbf"),
      "No UTF-8 BOM")

check(b"\r" not in raw, "Linux line endings")
check(b"\x00" not in raw, "No NUL bytes")

result = subprocess.run(
    ["bash", "-n", str(source)],
    capture_output=True,
    text=True,
    timeout=15
)

check(result.returncode == 0 and not result.stderr,
      "Full Bash syntax")

functions = re.findall(
    r"(?m)^([a-zA-Z_][a-zA-Z_0-9]*)\(\) \{",
    code
)

check(len(functions) == 36,
      "Expected function inventory")

check(len(functions) == len(set(functions)),
      "Unique Bash function names")

lines = code.splitlines()
python_count = 0
node_count = 0
other_count = 0
process_calls = 0
dynamic_calls = 0

python_delimiters = {
    "AUDIT_PY",
    "PYTHON",
    "TRANSITION_PY",
    "SWITCH_PY",
    "PM2_PY",
    "HEALTH_PY",
    "ROLLBACK_PY",
    "RETENTION_PY",
    "VERIFY_PY",
    "NPM_VERSION_PY"
}

node_delimiters = {
    "NODE",
    "MIGRATION_NODE"
}

expected_inventory = {
    "AUDIT_PY": 1,
    "PYTHON": 2,
    "TRANSITION_PY": 1,
    "SWITCH_PY": 1,
    "PM2_PY": 1,
    "HEALTH_PY": 1,
    "ROLLBACK_PY": 1,
    "RETENTION_PY": 1,
    "VERIFY_PY": 1,
    "NPM_VERSION_PY": 1,
    "NODE": 1,
    "MIGRATION_NODE": 1
}

observed_inventory = {}

check(
    not python_delimiters.intersection(node_delimiters),
    "Disjoint language classification"
)

i = 0

while i < len(lines):
    line = lines[i]

    match = re.search(
        r"<<(-?)\s*'([A-Z][A-Z_0-9]*)'",
        line
    )

    if not match:
        i += 1
        continue

    strip_tabs = bool(match.group(1))
    delimiter = match.group(2)
    start = i + 1
    end = start

    while end < len(lines):
        candidate = lines[end]

        if strip_tabs:
            candidate = candidate.lstrip("\t")

        if candidate == delimiter:
            break

        end += 1

    check(end < len(lines),
          f"Heredoc boundary at line {i+1}")

    body_lines = lines[start:end]

    if strip_tabs:
        body_lines = [
            x.lstrip("\t") for x in body_lines
        ]

    body = "\n".join(body_lines) + "\n"

    observed_inventory[delimiter] = (
        observed_inventory.get(delimiter, 0) + 1
    )

    if delimiter in python_delimiters:
        tree = ast.parse(
            body,
            filename=f"embedded-python-{start+1}"
        )

        compile(tree, "<embedded-python>", "exec")
        python_count += 1

        for item in ast.walk(tree):
            if not isinstance(item, ast.Call):
                continue

            if isinstance(item.func, ast.Name):
                if item.func.id in ("eval", "exec"):
                    dynamic_calls += 1
                    print(
                        "REVIEW dynamic Python call at source line",
                        start + item.lineno
                    )

            if isinstance(item.func, ast.Attribute):
                if item.func.attr in (
                    "run", "Popen", "call",
                    "check_call", "check_output"
                ):
                    if isinstance(item.func.value, ast.Name):
                        if item.func.value.id == "subprocess":
                            process_calls += 1

                            for keyword in item.keywords:
                                if keyword.arg == "shell":
                                    check(
                                        isinstance(keyword.value, ast.Constant)
                                        and keyword.value.value is False,
                                        "Explicit subprocess shell safety"
                                    )

        print(
            f"Python syntax at line {start+1}: PASS",
            flush=True
        )

    elif delimiter in node_delimiters:
        result = subprocess.run(
            ["node", "--check", "-"],
            input=body,
            capture_output=True,
            text=True,
            timeout=15
        )

        if result.returncode != 0:
            print(result.stderr, flush=True)

        check(
            result.returncode == 0,
            f"JavaScript syntax at line {start+1}"
        )

        node_count += 1

    else:
        other_count += 1
        raise RuntimeError(
            f"Unclassified heredoc: "
            f"{delimiter} at line {start+1}"
        )

    i = end + 1

check(python_count == 11,
      "All 11 embedded Python blocks checked")

check(node_count == 2,
      "All 2 embedded JavaScript blocks checked")

check(other_count == 0,
      "Zero unclassified heredocs")

check(
    observed_inventory == expected_inventory,
    "Exact heredoc inventory"
)

check(
    python_count + node_count == 13,
    "All 13 embedded code blocks checked"
)

check(dynamic_calls == 0,
      "No direct Python eval or exec calls")

check("set -Eeuo pipefail" in code,
      "Bash strict mode declaration")

check("umask 077" in code,
      "Restrictive default permissions")

check("set +x" in code,
      "Shell tracing disabled at bootstrap")

check("--ignore-scripts" in code,
      "Dependency lifecycle scripts disabled")

check("--strict-ssl=true" in code,
      "Dependency TLS verification configured")

check("O_NOFOLLOW" in code,
      "No-follow file access protection present")

check("LOCK_SH" in code and "LOCK_EX" in code,
      "Shared and exclusive locking present")

check(
    code.rstrip().endswith(
        'case "$mode" in\n    deploy)\n        download_release_artifacts\n        verify_release_artifacts\n        prepare_release_directory\n        install_release_dependencies\n        connect_release_configuration\n        execute_release_migrations\n        record_release_transition\n        switch_current_release\n        switch_backend_process\n        verify_backend_health\n        [[ "$health_ready" == 1 ]] || fail 70 internal_error\n        ;;\n    rollback)\n        rollback_previous_release\n        [[ "$rollback_status" == SUCCESS ]] || fail 20 manual_rollback\n        ;;\n    *)\n        fail 2 command_dispatch\n        ;;\nesac\nexit 0'
    ),
    "Exact activated production entrypoint preserved"
)

check(
    hashlib.sha256(source.read_bytes()).hexdigest()
    == expected,
    "Source preserved"
)

print("\n===== Static Analysis Totals =====")
print("Source lines:", len(lines))
print("Bash functions:", len(functions))
print("Python heredocs checked:", python_count)
print("JavaScript heredocs checked:", node_count)
print("Unclassified heredocs:", other_count)
print("Python subprocess calls reviewed:", process_calls)
print("Direct Python eval/exec calls:", dynamic_calls)
print("ShellCheck analysis: NOT PERFORMED")
print("Deployment commands executed: 0")
print("Static syntax and baseline security checks: PASS")
