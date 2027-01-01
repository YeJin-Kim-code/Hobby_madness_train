#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
suite="$root/tests/deployment"
source="$root/scripts/deploy-backend.sh"
workflows="$root/../.github/workflows"

expected_digest="sha256:dd5847a04b0deee391fa145f1f4c6d214196668b6bcc7988ebed67249f226844"
image="node@$expected_digest"

test -f "$source"
test -f "$suite/fixture.py"
test -f "$workflows/backend-cd.yml"
test -f "$workflows/backend-rollback.yml"

if ! docker image inspect "$image" >/dev/null 2>&1; then
    docker pull --platform linux/amd64 "$image"
fi

actual_id="$(docker image inspect --format '{{.Id}}' "$image")"
actual_platform="$(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$image")"
actual_digests="$(docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$image")"

echo "Registry digest expected: $expected_digest"
echo "Local image ID: $actual_id"
echo "Image platform: $actual_platform"

if [[ "$actual_platform" != "linux/amd64" ]]; then
    echo "Unexpected image platform" >&2
    exit 1
fi

if ! grep -Fxq -- "node@$expected_digest" <<< "$actual_digests" &&
   ! grep -Fxq -- "library/node@$expected_digest" <<< "$actual_digests" &&
   ! grep -Fxq -- "docker.io/library/node@$expected_digest" <<< "$actual_digests"; then
    echo "Registry digest verification failed" >&2
    exit 1
fi

echo "Registry digest verification: PASS"

temp="$(mktemp -d)"
trap 'rm -rf -- "$temp"' EXIT

chmod 755 "$temp"
cp "$source" "$temp/deploy-backend.sh"
chmod 444 "$temp/deploy-backend.sh"

before="$(sha256sum "$source")"

tests=(
    smoke.py
    test_artifact_rejection.py
    test_dependency_configuration.py
    test_migration_failure.py
    test_lock_bug_recovery.py
    test_health_auto_rollback_v2.py
    test_manual_rollback_integration.py
    test_release_retention_integration_v2.py
    test_full_deployment_integration.py
    test_activation_entrypoint.py
    test_static_security_review_v2.py
    test_ssm_completion.py
    test_rollback_workflow.py
)

declare -A markers=(
    [smoke.py]="Isolation harness tests: 18/18 PASS"
    [test_artifact_rejection.py]="Artifact rejection tests: 32/32 PASS"
    [test_dependency_configuration.py]="Dependency and configuration tests: 13/13 PASS"
    [test_migration_failure.py]="Migration failure tests: 16/16 PASS"
    [test_lock_bug_recovery.py]="Lock visibility BUG regression: 25/25 PASS"
    [test_health_auto_rollback_v2.py]="Health failure and automatic rollback integration tests: 15/15 PASS"
    [test_manual_rollback_integration.py]="Manual rollback integration tests: 15/15 PASS"
    [test_release_retention_integration_v2.py]="Release retention integration tests: 15/15 PASS"
    [test_full_deployment_integration.py]="Full normal deployment integration tests: 2/2 PASS"
    [test_activation_entrypoint.py]="Activation entrypoint tests: 16/16 PASS"
    [test_static_security_review_v2.py]="Static syntax and baseline security checks: PASS"
    [test_ssm_completion.py]="SSM completion tests: 61/61 PASS"
    [test_rollback_workflow.py]="Rollback tests: 51/51 PASS"
)

test "${#markers[@]}" -eq "${#tests[@]}"

passed=0

for test_file in "${tests[@]}"; do
    echo "===== $test_file ====="
    test -f "$suite/$test_file"

    workflow_args=()

    case "$test_file" in
        test_ssm_completion.py)
            workflow_args=(/workflows/backend-cd.yml)
            ;;
        test_rollback_workflow.py)
            workflow_args=(/workflows/backend-rollback.yml)
            ;;
    esac

    output="$(docker run --rm \
        --pull=never \
        --platform linux/amd64 \
        --network none \
        --read-only \
        --cap-drop ALL \
        --security-opt no-new-privileges \
        --user 1000:1000 \
        --tmpfs /home/ec2-user:rw,exec,nosuid,nodev,uid=1000,gid=1000,mode=0700,size=32m \
        --tmpfs /tmp:rw,exec,nosuid,nodev,size=32m \
        --mount "type=bind,source=$suite,target=/probe,readonly" \
        --mount "type=bind,source=$temp,target=/source,readonly" \
        --mount "type=bind,source=$workflows,target=/workflows,readonly" \
        --entrypoint python3 \
        "$image" -B "/probe/$test_file" "${workflow_args[@]}" 2>&1)" || {
        printf '%s\n' "$output"
        echo "Deployment test failed: $test_file" >&2
        exit 1
    }

    printf '%s\n' "$output"

    marker="${markers[$test_file]}"

    if ! grep -Fxq -- "$marker" <<< "$output"; then
        echo "Missing completion marker: $test_file" >&2
        exit 1
    fi

    echo "Completion marker verified: $test_file"

    passed=$((passed + 1))
done

test "$passed" -eq "${#tests[@]}"
test "$(sha256sum "$source")" = "$before"

echo "Deployment test suites: $passed/${#tests[@]} PASS"
echo "Deployment source preserved: PASS"
echo "Production deployments: 0"
