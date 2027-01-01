#!/usr/bin/env bash
set +x
set -Eeuo pipefail
umask 077
export PATH=/usr/bin:/bin:/usr/local/bin:/usr/sbin:/sbin
export LC_ALL=C

mode=NOT_APPLICABLE
failed_stage=bootstrap
commit_sha=NOT_APPLICABLE
release_id=NOT_APPLICABLE
archive_sha256=NOT_APPLICABLE
rollback_status=NOT_REQUIRED
automatic_recovery_started=0
activation_attempted=0
migration_rollback_safe=0
start_seconds=$SECONDS

deployment_home=/home/ec2-user
deployment_root="$deployment_home/.hobbystamp-deploy"
state_directory="$deployment_root/state"
lock_path="$state_directory/deploy.lock"
lock_fd=
lock_held=0

# Audit events are constructed from fixed tokens, never from child output.
log_token=
log_degraded=0
log_buffer=
timing_stage=
timing_started=0
clock_now=0
clock_mode=uptime

read_clock() {
    local up rest
    if [[ "$clock_mode" == uptime ]] &&
        read -r up rest < /proc/uptime &&
        [[ "$up" =~ ^([0-9]{1,12})\.([0-9]{2})$ ]]; then
        clock_now=$((10#${BASH_REMATCH[1]} * 1000 + 10#${BASH_REMATCH[2]} * 10))
    elif [[ "$clock_mode" == seconds ]]; then
        clock_now=$((SECONDS * 1000))
    fi
}
read_clock
if (( clock_now == 0 )); then clock_mode=seconds; read_clock; fi
timing_origin=$clock_now

log_io() {
    env -i PATH="$PATH" LC_ALL=C timeout --kill-after=1s 5s python3 -I -B - \
        "$deployment_home" "$log_token" "$1" <<'AUDIT_PY'
import datetime,os,re,secrets,stat,sys
home,token,data=sys.argv[1:]
def require(ok):
    if not ok: raise ValueError("audit safety")
def private(fd):
    s=os.fstat(fd)
    require(stat.S_ISDIR(s.st_mode) and s.st_uid==os.geteuid() and stat.S_IMODE(s.st_mode)==0o700)
def write(fd):
    b=data.encode("ascii")
    require(0<len(b)<=8192)
    s=os.fstat(fd)
    require(stat.S_ISREG(s.st_mode) and s.st_uid==os.geteuid() and stat.S_IMODE(s.st_mode)==0o600 and s.st_nlink==1 and s.st_size+len(b)<=65536)
    require(os.write(fd,b)==len(b))
    os.fsync(fd)
flags=os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW|os.O_CLOEXEC
try:
    fd=os.open(home,flags)
    private(fd)
    for name in (".hobbystamp-deploy","state","logs"):
        if name=="logs" and not token:
            try: os.mkdir(name,0o700,dir_fd=fd)
            except FileExistsError: pass
        child=os.open(name,flags,dir_fd=fd)
        os.close(fd);fd=child;private(fd)
    if not token:
        name=datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")+"-"+secrets.token_hex(12)+".log"
        out=os.open(name,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,0o600,dir_fd=fd)
        write(out)
        s=os.fstat(out)
        print(f"{name}:{s.st_dev}:{s.st_ino}")
    else:
        name,dev,ino=token.split(":")
        require(re.fullmatch(r"[0-9]{8}T[0-9]{6}Z-[0-9a-f]{24}\.log",name))
        out=os.open(name,os.O_WRONLY|os.O_APPEND|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC,dir_fd=fd)
        s=os.fstat(out)
        require((s.st_dev,s.st_ino)==(int(dev),int(ino)))
        write(out)
    os.close(out);os.close(fd)
except Exception:
    sys.exit(1)
AUDIT_PY
}

log_event() {
    local stage=$1 status=$2 code=$3 elapsed=$4 line
    case "$stage" in
        command_dispatch|input_validation|preflight|deployment_lock_preflight|logging_setup|implementation_pending|verify_runtime|artifact_download|artifact_verification|release_preparation|dependency_installation|release_configuration|release_migration|transition_record|current_switch|pm2_switch|health_check|manual_rollback|automatic_rollback|release_retention|dependency_cache_cleanup|artifact_cleanup|deployment_lock_cleanup|overall) ;;
        *) return 0 ;;
    esac
    case "$status" in PASS|FAIL|DEFERRED|SUCCESS|FAILED|RECOVERED|RECOVERY_FAILED|NOT_REQUIRED) ;; *) return 0 ;; esac
    [[ "$code" =~ ^[0-9]{1,3}$ && "$elapsed" =~ ^[0-9]{1,16}$ ]] || return 0
    printf -v line 'AUDIT stage=%s status=%s exit=%s elapsed_ms=%s\n' "$stage" "$status" "$code" "$elapsed"
    printf '%s' "$line" || :
    if [[ -n "$log_token" && "$log_degraded" == 0 ]]; then
        if ! log_io "$line" >/dev/null 2>&1; then
            log_degraded=1
            printf 'Audit persistence: DEGRADED\n' || :
        fi
    elif [[ -z "$log_token" && "$log_degraded" == 0 && ${#log_buffer} -lt 6144 ]]; then
        log_buffer+="$line"
    fi
    return 0
}

stage_end() {
    [[ -n "$timing_stage" ]] || return 0
    read_clock
    local elapsed=$((clock_now >= timing_started ? clock_now - timing_started : 0))
    log_event "$timing_stage" "$1" "$2" "$elapsed"
    timing_stage=
}

stage_begin() {
    [[ "$timing_stage" != "$1" ]] || return 0
    stage_end PASS 0
    read_clock
    timing_stage=$1
    timing_started=$clock_now
}

begin_audit_log() {
    stage_begin logging_setup
    [[ "$lock_held" == 1 && "$mode" != verify ]] || fail 10 logging_setup
    local identity="mode=$mode" token
    if [[ "$mode" == deploy ]]; then
        [[ "$commit_sha" =~ ^[0-9a-f]{40}$ && "$release_id" =~ ^[0-9a-f]{12}-[1-9][0-9]{0,19}-[1-9][0-9]{0,19}$ ]] || fail 10 logging_setup
        identity+=" commit=$commit_sha release=$release_id"
    fi
    if ! token=$(log_io "AUDIT version=1 $identity"$'\n'"$log_buffer" 2>/dev/null); then
        log_degraded=1
        fail 10 logging_setup
    fi
    [[ "$token" =~ ^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{24}\.log:[0-9]+:[0-9]+$ ]] || fail 10 logging_setup
    log_token=$token
    log_buffer=
    stage_end PASS 0
}

release_deployment_lock() {
    local rc=0

    if [[ -n "$lock_fd" ]]; then
        if (( lock_held )); then
            if flock -u "$lock_fd" 2>/dev/null; then
                printf 'Deployment lock released: PASS\n'
            else
                rc=1
            fi
        fi

        if ! { exec {lock_fd}>&-; } 2>/dev/null; then
            rc=1
        fi

        lock_fd=
        lock_held=0
    fi

    return "$rc"
}

finish() {
    local rc=$1 result=FAILED

    trap - EXIT ERR
    trap '' INT TERM HUP

    if (( rc == 0 )); then stage_end PASS 0; else stage_end FAIL "$rc"; fi

    if [[ "$mode" != verify ]]; then
        # Recover under the original lock before any cleanup or release. Never
        # replace the original failure stage or status with the recovery status.
        if (( rc != 0 )) && [[ "$mode" == deploy && "$activation_attempted" == 1 ]]; then
            stage_begin automatic_rollback
            if recover_failed_deployment "$rc" "$failed_stage"; then
                if [[ "$rollback_status" == SUCCESS ]]; then
                    result=RECOVERED
                    stage_end PASS 0
                else
                    stage_end NOT_REQUIRED 0
                fi
            else
                result=RECOVERY_FAILED
                stage_end FAIL 1
            fi
        fi

        # Post-success maintenance must not turn a healthy activation into a rollback.
        # A refusal is visible but leaves the service and original exit code intact.
        if (( rc == 0 )) && [[ "$mode" == deploy && "$health_ready" == 1 ]]; then
            stage_begin release_retention
            if prune_old_releases; then
                stage_end PASS 0
            else
                stage_end DEFERRED 1
                printf 'Release retention maintenance: DEFERRED; operator review required\n'
            fi
        fi

        stage_begin dependency_cache_cleanup
        if cleanup_dependency_cache; then
            stage_end PASS 0
        else
            stage_end FAIL 1
            printf 'Dependency cache cleanup: FAILED\n'
            if (( rc == 0 )); then
                rc=70
                failed_stage=dependency_cache_cleanup
            fi
        fi

        stage_begin artifact_cleanup
        if cleanup_downloads; then
            stage_end PASS 0
        else
            stage_end FAIL 1
            printf 'Download staging cleanup: FAILED\n'
            if (( rc == 0 )); then
                rc=70
                failed_stage=artifact_cleanup
            fi
        fi

        stage_begin deployment_lock_cleanup
        if release_deployment_lock; then
            stage_end PASS 0
        else
            stage_end FAIL 1
            printf 'Deployment lock cleanup: FAILED\n'

            if (( rc == 0 )); then
                rc=70
                failed_stage=deployment_lock_cleanup
            fi
        fi

    fi

    if (( rc == 0 )); then
        result=SUCCESS
        failed_stage=NOT_APPLICABLE
    fi

    read_clock
    log_event overall "$result" "$rc" "$((clock_now >= timing_origin ? clock_now - timing_origin : 0))"
    if (( log_degraded )); then
        printf 'AUDIT_PERSISTENCE=DEGRADED\n'
    elif [[ -n "$log_token" ]]; then
        printf 'AUDIT_PERSISTENCE=PASS\nAUDIT_FILE=%s\n' "${log_token%%:*}"
    else
        printf 'AUDIT_PERSISTENCE=NOT_CREATED\n'
    fi

    printf '\n===== Deployment Summary =====\n'

    printf 'MODE=%s\nRESULT=%s\nEXIT_CODE=%s\nFAILED_STAGE=%s\n' \
        "$mode" "$result" "$rc" "$failed_stage"

    printf 'COMMIT_SHA=%s\nRELEASE_ID=%s\nARCHIVE_SHA256=%s\n' \
        "$commit_sha" "$release_id" "$archive_sha256"

    printf 'ROLLBACK_STATUS=%s\nDURATION_SECONDS=%s\n' \
        "$rollback_status" "$((SECONDS - start_seconds))"

    exit "$rc"
}

fail() {
    failed_stage=$2
    exit "$1"
}

unexpected_error() {
    trap - ERR
    fail 70 internal_error
}

private_directory() {
    [[ -d "$1" && ! -L "$1" && -O "$1" ]] &&
        [[ "$(stat -c '%a' -- "$1")" == 700 ]]
}

safe_lock_file() {
    [[ -f "$lock_path" && ! -L "$lock_path" && -O "$lock_path" ]] &&
        [[ "$(stat -c '%a:%h' -- "$lock_path")" == 600:1 ]]
}

readonly EXPECTED_USER=ec2-user
readonly NODE_EXECUTABLE=/usr/bin/node-22
readonly MEMINFO_FILE=/proc/meminfo

readonly ARTIFACT_BUCKET=hobbystamp-backend-artifacts
readonly ARTIFACT_REGION=ap-northeast-2

archive_name=NOT_APPLICABLE
archive_key=NOT_APPLICABLE
checksum_key=NOT_APPLICABLE

parse_deploy_arguments() {
    local requested_commit= requested_release= requested_checksum=
    local seen_commit=0 seen_release=0 seen_checksum=0

    while (( $# > 0 )); do
        (( $# >= 2 )) || fail 2 input_validation

        case "$1" in
            --commit-sha)
                (( seen_commit == 0 )) || fail 2 input_validation
                requested_commit=$2
                seen_commit=1
                ;;
            --release-id)
                (( seen_release == 0 )) || fail 2 input_validation
                requested_release=$2
                seen_release=1
                ;;
            --archive-sha256)
                (( seen_checksum == 0 )) || fail 2 input_validation
                requested_checksum=$2
                seen_checksum=1
                ;;
            *)
                fail 2 input_validation
                ;;
        esac

        shift 2
    done

    (( seen_commit == 1 && seen_release == 1 && seen_checksum == 1 )) ||
        fail 2 input_validation

    [[ "$requested_commit" =~ ^[a-f0-9]{40}$ ]] || fail 2 input_validation
    [[ "$requested_release" =~ ^[a-f0-9]{12}-[1-9][0-9]{0,19}-[1-9][0-9]{0,19}$ ]] || fail 2 input_validation
    [[ "$requested_checksum" =~ ^[a-f0-9]{64}$ ]] || fail 2 input_validation
    [[ "${requested_release:0:12}" == "${requested_commit:0:12}" ]] || fail 2 input_validation

    commit_sha=$requested_commit
    release_id=$requested_release
    archive_sha256=$requested_checksum

    archive_name="backend-${release_id}.tar.gz"
    archive_key="releases/${release_id}/${archive_name}"
    checksum_key="${archive_key}.sha256"

    printf 'Deployment input validation: PASS\n'
    printf 'Artifact bucket: %s\n' "$ARTIFACT_BUCKET"
    printf 'Artifact region: %s\n' "$ARTIFACT_REGION"
    printf 'Archive object key: %s\n' "$archive_key"
    printf 'Checksum object key: %s\n' "$checksum_key"
}

readonly ARTIFACT_OWNER=719535286551
readonly AWS_EXECUTABLE=/usr/bin/aws
readonly MAX_ARCHIVE_KIB=65536
readonly MAX_CHECKSUM_KIB=4

download_dir=
archive_path=
checksum_path=

safe_download_directory() {
    [[ -n "$download_dir" ]] || return 1
    [[ "$download_dir" == "$deployment_root/staging/download-${release_id}."???????? ]] || return 1
    private_directory "$deployment_root/staging" || return 1
    private_directory "$download_dir"
}

cleanup_downloads() {
    [[ -n "$download_dir" ]] || return 0
    safe_download_directory || return 1

    [[ "$archive_path" == "$download_dir/$archive_name" ]] || return 1
    [[ "$checksum_path" == "$archive_path.sha256" ]] || return 1

    rm -f -- "$archive_path" "$checksum_path" 2>/dev/null || return 1
    rmdir -- "$download_dir" 2>/dev/null || return 1

    download_dir=
    archive_path=
    checksum_path=
    printf 'Download staging cleanup: PASS\n'
}

download_one() {
    local object_key=$1 destination=$2 limit_kib=$3 size

    safe_download_directory || fail 11 artifact_download
    [[ ! -e "$destination" && ! -L "$destination" ]] || fail 11 artifact_download

    if ! (
        if [[ -n "$lock_fd" ]]; then
            exec {lock_fd}>&-
        fi
        ulimit -f "$limit_kib" || exit 1
        exec env -i PATH="$PATH" HOME="$deployment_home" LC_ALL=C \
            AWS_CONFIG_FILE=/dev/null AWS_SHARED_CREDENTIALS_FILE=/dev/null \
            AWS_EC2_METADATA_DISABLED=false AWS_PAGER= AWS_CLI_AUTO_PROMPT=off \
            AWS_MAX_ATTEMPTS=2 AWS_RETRY_MODE=standard \
            timeout --kill-after=5s 120s "$AWS_EXECUTABLE" s3api get-object \
            --bucket "$ARTIFACT_BUCKET" --key "$object_key" \
            --expected-bucket-owner "$ARTIFACT_OWNER" --region "$ARTIFACT_REGION" \
            --endpoint-url "https://s3.${ARTIFACT_REGION}.amazonaws.com" \
            --checksum-mode ENABLED --cli-connect-timeout 10 --cli-read-timeout 60 \
            --no-cli-pager --output json "$destination"
    ) >/dev/null 2>&1; then
        fail 11 artifact_download
    fi

    [[ -f "$destination" && ! -L "$destination" && -O "$destination" ]] || fail 11 artifact_download
    [[ "$(stat -c '%a:%h' -- "$destination")" == 600:1 ]] || fail 11 artifact_download
    size=$(stat -c '%s' -- "$destination") || fail 11 artifact_download
    [[ "$size" =~ ^[1-9][0-9]{0,14}$ ]] || fail 11 artifact_download
    (( size <= limit_kib * 1024 )) || fail 11 artifact_download
}

download_release_artifacts() {
    stage_begin artifact_download
    failed_stage=artifact_download
    [[ "$mode" == deploy && "$lock_held" == 1 ]] || fail 11 artifact_download
    [[ "$release_id" != NOT_APPLICABLE && "$archive_key" != NOT_APPLICABLE && "$checksum_key" != NOT_APPLICABLE ]] || fail 11 artifact_download
    [[ -f "$AWS_EXECUTABLE" && -x "$AWS_EXECUTABLE" ]] || fail 11 artifact_download

    private_directory "$deployment_root/staging" || fail 11 artifact_download
    [[ -z "$download_dir" ]] || fail 11 artifact_download

    download_dir=$(mktemp -d -- "$deployment_root/staging/download-${release_id}.XXXXXXXX") || fail 11 artifact_download
    archive_path="$download_dir/$archive_name"
    checksum_path="$archive_path.sha256"
    safe_download_directory || fail 11 artifact_download

    download_one "$archive_key" "$archive_path" "$MAX_ARCHIVE_KIB"
    download_one "$checksum_key" "$checksum_path" "$MAX_CHECKSUM_KIB"

    printf 'Artifact downloads: 2/2 PASS\n'
}

artifact_verified=0
release_directory=

verify_release_artifacts() {
    local action=${1:-verify} error_code=11 error_stage=artifact_verification
    if [[ "$action" == prepare ]]; then
        error_code=12
        error_stage=release_preparation
    elif [[ "$action" != verify ]]; then
        fail 70 internal_error
    fi
    stage_begin "$error_stage"
    failed_stage=$error_stage
    artifact_verified=0
    [[ "$mode" == deploy && "$lock_held" == 1 ]] || fail "$error_code" "$error_stage"
    safe_download_directory || fail "$error_code" "$error_stage"
    [[ "$archive_path" == "$download_dir/$archive_name" && "$checksum_path" == "$archive_path.sha256" ]] || fail "$error_code" "$error_stage"

    if ! (
        if [[ -n "$lock_fd" ]]; then
            exec {lock_fd}>&-
        fi
        exec env -i PATH="$PATH" HOME="$deployment_home" LC_ALL=C \
            timeout --kill-after=5s 120s python3 -I -B - \
            "$archive_path" "$checksum_path" "$commit_sha" "$release_id" "$archive_sha256" \
            "$action" "$deployment_root" <<'PYTHON'
import ctypes
import datetime
import gzip
import hashlib
import json
import os
import re
import shutil
import signal
import stat
import tempfile
import sys
import tarfile

MIB = 1024 * 1024
MAX_TAR_BYTES = 220 * MIB
MAX_CONTENT_BYTES = 200 * MIB
ROOT_FILES = {"package.json", "package-lock.json", "release-manifest.json"}
JSON_LIMITS = {"package.json": MIB, "package-lock.json": 16 * MIB, "release-manifest.json": 8 * MIB}
FORBIDDEN = {
    "src", "tests", "test", "__tests__", "node_modules", "coverage",
    "fixtures", "mocks", "credentials", "secrets", "certificates", "private",
    "id_rsa", "id_ed25519", "credentials.json", "secrets.json",
}
REQUIRED = ROOT_FILES | {"dist/server.js", "dist/config/deployment-migration-runner.js"}
COMPONENT = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.-]*")
HASH = re.compile(r"[0-9a-f]{64}")


class Rejected(Exception):
    pass


def require(condition, reason):
    if not condition:
        raise Rejected(reason)


def private_file(path, limit):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    handle = os.fdopen(fd, "rb")
    try:
        info = os.fstat(handle.fileno())
        require(
            stat.S_ISREG(info.st_mode) and stat.S_IMODE(info.st_mode) == 0o600
            and info.st_uid == os.geteuid() and info.st_nlink == 1
            and 0 < info.st_size <= limit,
            "unsafe_artifact_file",
        )
        return handle
    except BaseException:
        handle.close()
        raise


def snapshot(handle):
    s = os.fstat(handle.fileno())
    return (s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns, s.st_ctime_ns, s.st_uid, s.st_mode, s.st_nlink)


def strict_json(raw):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            require(key not in result, "duplicate_json_key")
            result[key] = value
        return result

    def reject_constant(_):
        raise Rejected("invalid_json_constant")

    return json.loads(raw.decode("utf-8", errors="strict"), object_pairs_hook=unique, parse_constant=reject_constant)


def valid_path(name):
    parts = name.split("/")
    require(
        len(name) <= 1024 and 1 <= len(parts) <= 32
        and all(
            len(p) <= 255 and COMPONENT.fullmatch(p)
            and not p.endswith(".") and p.lower() not in FORBIDDEN
            and not p.lower().endswith((".test.js", ".spec.js"))
            for p in parts
        ),
        "unsafe_archive_path",
    )
    require(
        name in ROOT_FILES or (
            name.startswith("dist/") and name.lower().endswith((".js", ".cjs", ".mjs", ".json"))
        ),
        "unexpected_archive_file",
    )
    return parts


class BoundedTar:
    def __init__(self, stream):
        self.stream = stream
        self.count = 0

    def read(self, size, exact=True):
        raw = self.stream.read(size)
        self.count += len(raw)
        require(self.count <= MAX_TAR_BYTES, "decompressed_size_limit")
        require(not exact or len(raw) == size, "truncated_tar")
        return raw

    def padding(self, size):
        pad = self.read((-size) % 512)
        require(not any(pad), "nonzero_tar_padding")

    def header(self, raw):
        require(raw[257:265] == b"ustar\x0000", "unsupported_tar_format")
        info = tarfile.TarInfo.frombuf(raw, "ascii", "strict")
        require(info.uid == 0 and info.gid == 0 and info.mtime == 0
                and info.uname == "" and info.gname == "" and info.linkname == "",
                "unexpected_tar_metadata")
        return info

    def pax_path(self, info):
        require(info.name == "././@PaxHeader" and info.mode == 0 and 0 < info.size <= 2048,
                "unsupported_pax_header")
        raw = self.read(info.size)
        self.padding(info.size)
        match = re.fullmatch(rb"([1-9][0-9]*) path=([^\n]+)\n", raw)
        require(match is not None and int(match.group(1)) == len(raw), "unsupported_pax_record")
        return match.group(2).decode("ascii", errors="strict")

    def finish(self):
        require(self.read(512) == bytes(512), "invalid_tar_end")
        while True:
            raw = self.read(MIB, exact=False)
            if not raw:
                break
            require(not any(raw), "unexpected_trailing_tar_data")
        require(self.count % 512 == 0, "invalid_tar_length")


def inspect(archive):
    inventory = {}
    folded = {}
    directories = set()
    metadata = {}
    total = 0
    with gzip.GzipFile(fileobj=archive, mode="rb") as compressed:
        reader = BoundedTar(compressed)
        while True:
            raw = reader.read(512)
            if raw == bytes(512):
                reader.finish()
                break
            info = reader.header(raw)
            name = info.name
            if info.type == tarfile.XHDTYPE:
                name = reader.pax_path(info)
                info = reader.header(reader.read(512))
                require(len(name) > 100 and info.name == name[:100], "pax_path_mismatch")
            require(info.type == tarfile.REGTYPE and not info.issparse()
                    and info.mode == 0o644 and info.size >= 0,
                    "unsafe_archive_member")
            parts = valid_path(name)
            require(len(inventory) < 10000, "member_count_limit")
            key = name.casefold()
            require(key not in folded and key not in directories, "duplicate_or_colliding_path")
            for i in range(1, len(parts)):
                prefix = "/".join(parts[:i]).casefold()
                require(prefix not in folded, "file_directory_collision")
                directories.add(prefix)
            folded[key] = name
            total += info.size
            require(total <= MAX_CONTENT_BYTES, "content_size_limit")
            digest = hashlib.sha256()
            remaining = info.size
            if name in JSON_LIMITS:
                require(remaining <= JSON_LIMITS[name], "json_size_limit")
                content = reader.read(remaining)
                digest.update(content)
                metadata[name] = strict_json(content)
            else:
                while remaining:
                    content = reader.read(min(MIB, remaining))
                    digest.update(content)
                    remaining -= len(content)
            reader.padding(info.size)
            inventory[name] = {"size": info.size, "sha256": digest.hexdigest()}
    return inventory, metadata, total


def private_dir(path):
    info = os.lstat(path)
    require(stat.S_ISDIR(info.st_mode) and stat.S_IMODE(info.st_mode) == 0o700
            and info.st_uid == os.geteuid(), "unsafe_release_directory")
    return info


def prepare(archive, root, release, expected, original):
    staging, releases = os.path.join(root, "staging"), os.path.join(root, "releases")
    root_info = private_dir(root)
    require(private_dir(staging).st_dev == private_dir(releases).st_dev == root_info.st_dev,
            "release_filesystem_mismatch")
    target = os.path.join(releases, release)
    require(not os.path.lexists(target), "release_already_exists")
    tmp = tempfile.mkdtemp(prefix=f"prepare-{release}.", dir=staging)
    committed = False
    try:
        private_dir(tmp)
        archive.seek(0)
        extracted = set()
        with tarfile.open(fileobj=archive, mode="r:gz") as bundle:
            for member in bundle:
                name = member.name
                parts = valid_path(name)
                require(name in expected and name not in extracted
                        and member.type == tarfile.REGTYPE and not member.issparse()
                        and member.size == expected[name]["size"] and member.mode == 0o644
                        and member.uid == 0 and member.gid == 0 and member.mtime == 0
                        and not member.linkname, "extraction_inventory_mismatch")
                parent = tmp
                for part in parts[:-1]:
                    parent = os.path.join(parent, part)
                    try:
                        os.mkdir(parent, 0o700)
                    except FileExistsError:
                        pass
                    private_dir(parent)
                dest = os.path.join(parent, parts[-1])
                fd = os.open(dest, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
                digest = hashlib.sha256()
                count = 0
                with os.fdopen(fd, "wb") as output, bundle.extractfile(member) as source:
                    while True:
                        chunk = source.read(MIB)
                        if not chunk:
                            break
                        count += len(chunk)
                        require(count <= member.size, "extraction_size_mismatch")
                        digest.update(chunk)
                        output.write(chunk)
                    output.flush()
                    os.fsync(output.fileno())
                require(count == member.size and digest.hexdigest() == expected[name]["sha256"],
                        "extraction_hash_mismatch")
                extracted.add(name)
        require(extracted == expected.keys() and snapshot(archive) == original,
                "extraction_inventory_mismatch")
        readback = set()
        for parent, dirs, files in os.walk(tmp, followlinks=False):
            private_dir(parent)
            for filename in files:
                path = os.path.join(parent, filename)
                name = os.path.relpath(path, tmp)
                fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
                with os.fdopen(fd, "rb") as handle:
                    info = os.fstat(handle.fileno())
                    require(stat.S_ISREG(info.st_mode) and stat.S_IMODE(info.st_mode) == 0o600
                            and info.st_uid == os.geteuid() and info.st_nlink == 1
                            and info.st_size == expected[name]["size"], "extraction_readback_metadata")
                    digest = hashlib.sha256()
                    for chunk in iter(lambda: handle.read(MIB), b""):
                        digest.update(chunk)
                    require(digest.hexdigest() == expected[name]["sha256"], "extraction_readback_mismatch")
                readback.add(name)
            for directory in dirs:
                private_dir(os.path.join(parent, directory))
        require(readback == expected.keys(), "extraction_readback_inventory")
        # Atomic, non-overwriting publication on Linux. Fail closed if unsupported.
        libc = ctypes.CDLL(None, use_errno=True)
        rename = libc.renameat2
        rename.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
        rename.restype = ctypes.c_int
        require(rename(-100, os.fsencode(tmp), -100, os.fsencode(target), 1) == 0,
                "release_publication_failed")
        committed = True
        print("Extracted files and readback hashes:", len(extracted))
        print("Atomic release publication: PASS")
        print("Release preparation: PASS")
    finally:
        if not committed and os.path.lexists(tmp):
            private_dir(tmp)
            require(shutil.rmtree.avoids_symlink_attacks, "unsafe_cleanup_runtime")
            shutil.rmtree(tmp)


def interrupted(signum, frame):
    raise Rejected("preparation_interrupted")


def verify():
    archive_path, checksum_path, commit, release, expected_hash, action, root = sys.argv[1:]
    require(action in {"verify", "prepare"}, "invalid_internal_action")
    run_id, attempt = release.split("-")[1:]
    expected_name = f"backend-{release}.tar.gz"
    require(os.path.basename(archive_path) == expected_name
            and checksum_path == archive_path + ".sha256", "unexpected_artifact_name")
    with private_file(archive_path, 64 * MIB) as archive, private_file(checksum_path, 4096) as checksum:
        original = snapshot(archive)
        original_checksum = snapshot(checksum)
        required_checksum = f"{expected_hash}  {expected_name}\n".encode("ascii")
        require(checksum.read(4097) == required_checksum, "external_checksum_mismatch")
        digest = hashlib.sha256()
        for chunk in iter(lambda: archive.read(MIB), b""):
            digest.update(chunk)
        require(digest.hexdigest() == expected_hash, "archive_sha256_mismatch")
        archive.seek(0)
        contents, metadata, total = inspect(archive)
        require(REQUIRED <= contents.keys(), "required_files_missing")
        manifest = metadata["release-manifest.json"]
        require(isinstance(manifest, dict) and set(manifest) == {
            "schemaVersion", "releaseId", "commitSha", "runId", "runAttempt", "builtAt",
            "nodeVersion", "npmVersion", "migrationCount", "lockfileSha256", "files",
        }, "manifest_schema")
        require(type(manifest["schemaVersion"]) is int and manifest["schemaVersion"] == 1
                and manifest["releaseId"] == release and manifest["commitSha"] == commit
                and manifest["runId"] == run_id and manifest["runAttempt"] == attempt
                and manifest["nodeVersion"] == "v22.23.2" and manifest["npmVersion"] == "10.9.8",
                "manifest_identity")
        timestamp = datetime.datetime.fromisoformat(manifest["builtAt"])
        require(timestamp.utcoffset() == datetime.timedelta(0), "manifest_timestamp")
        package, lock = metadata["package.json"], metadata["package-lock.json"]
        require(isinstance(package, dict) and isinstance(lock, dict) and lock.get("lockfileVersion") == 3
                and isinstance(lock.get("packages"), dict), "dependency_manifest")
        lock_root = lock["packages"].get("")
        require(isinstance(lock_root, dict), "lockfile_root")
        for field in ("name", "version", "dependencies", "devDependencies", "optionalDependencies", "peerDependencies"):
            require(package.get(field, {}) == lock_root.get(field, {}), "dependency_manifest_mismatch")
        all_contents = contents.copy()
        contents.pop("release-manifest.json")
        entries = manifest["files"]
        require(isinstance(entries, list) and len(entries) == len(contents), "manifest_inventory")
        seen = set()
        for entry in entries:
            require(isinstance(entry, dict) and set(entry) == {"path", "size", "sha256"}
                    and isinstance(entry["path"], str) and type(entry["size"]) is int
                    and entry["size"] >= 0 and isinstance(entry["sha256"], str)
                    and HASH.fullmatch(entry["sha256"]), "manifest_entry")
            name = entry["path"]
            require(name not in seen and contents.get(name) == {"size": entry["size"], "sha256": entry["sha256"]},
                    "manifest_member_mismatch")
            seen.add(name)
        require(seen == contents.keys(), "manifest_inventory")
        require(manifest["lockfileSha256"] == contents["package-lock.json"]["sha256"], "lockfile_sha256")
        migrations = [n for n in contents if n.startswith("dist/migrations/") and n.endswith(".js")]
        require(len(migrations) == 11 and type(manifest["migrationCount"]) is int
                and manifest["migrationCount"] == 11, "migration_count")
        require(sum(n.endswith("/migration-data-source.js") for n in contents) == 1, "migration_data_source")
        require(snapshot(archive) == original and snapshot(checksum) == original_checksum,
                "artifact_changed_during_verification")
        print("External checksum and archive SHA256: PASS")
        print("Gzip and tar structure: PASS")
        print("Manifest identity and inventory: PASS")
        print("Verified member hashes:", len(contents))
        print("Compiled migrations:", len(migrations))
        print("Dependency manifest and lockfile: PASS")
        print("Artifact verification: PASS")
        if action == "prepare":
            prepare(archive, root, release, all_contents, original)


try:
    for sig in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        signal.signal(sig, interrupted)
    verify()
except Rejected as error:
    print("Artifact rejected:", error)
    sys.exit(1)
except Exception:
    print("Artifact rejected: invalid_archive_or_metadata")
    sys.exit(1)
PYTHON
    ) 2>/dev/null; then
        fail "$error_code" "$error_stage"
    fi
    artifact_verified=1
}

prepare_release_directory() {
    stage_begin release_preparation
    failed_stage=release_preparation
    [[ "$mode" == deploy && "$lock_held" == 1 && "$artifact_verified" == 1 ]] || fail 12 release_preparation
    [[ -z "$release_directory" ]] || fail 12 release_preparation
    verify_release_artifacts prepare
    release_directory="$deployment_root/releases/$release_id"
    private_directory "$release_directory" || fail 12 release_preparation
}

dependencies_ready=0
dependency_cache=

cleanup_dependency_cache() {
    [[ -n "$dependency_cache" ]] || return 0
    [[ "$dependency_cache" == "$deployment_root/staging/npm-${release_id}."???????? ]] || return 1
    private_directory "$deployment_root/staging" && private_directory "$dependency_cache" || return 1
    rm -rf --one-file-system -- "$dependency_cache" 2>/dev/null || return 1
    [[ ! -e "$dependency_cache" && ! -L "$dependency_cache" ]] || return 1
    dependency_cache=
    printf 'Private npm cache cleanup: PASS\n'
}

dependency_inputs() {
    env -i PATH="$PATH" LC_ALL=C python3 -I -B - "$release_directory" <<'PYTHON'
import hashlib
import json
import os
import re
import stat
import sys
from pathlib import Path

def require(ok):
    if not ok:
        raise ValueError("dependency_input")

def strict(raw):
    def pairs(items):
        obj = {}
        for key, value in items:
            require(key not in obj)
            obj[key] = value
        return obj
    return json.loads(raw, object_pairs_hook=pairs)

try:
    root = Path(sys.argv[1])
    raw = {}
    for name in ("package.json", "package-lock.json", "release-manifest.json"):
        p = root / name
        with os.fdopen(os.open(p, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as handle:
            info = os.fstat(handle.fileno())
            require(stat.S_ISREG(info.st_mode) and info.st_uid == os.geteuid()
                    and stat.S_IMODE(info.st_mode) == 0o600 and info.st_nlink == 1
                    and 0 < info.st_size <= 16 * 1024 * 1024)
            raw[name] = handle.read(16 * 1024 * 1024 + 1)
            require(len(raw[name]) == info.st_size)
    pkg, lock, manifest = (strict(raw[n]) for n in ("package.json", "package-lock.json", "release-manifest.json"))
    require(lock["lockfileVersion"] == 3 and isinstance(lock["packages"], dict))
    require(not pkg.get("workspaces"))
    packages = lock["packages"]
    require(0 < len(packages) <= 10000)
    for field in ("name", "version", "dependencies", "devDependencies", "optionalDependencies", "peerDependencies"):
        require(pkg.get(field, {}) == packages[""].get(field, {}))
    for key, record in packages.items():
        if not key:
            continue
        require(key.startswith("node_modules/") and not record.get("link"))
        require(re.fullmatch(r"https://registry\.npmjs\.org/[^?#\s]+\.tgz", record["resolved"]))
        require(re.fullmatch(r"sha512-[A-Za-z0-9+/]{86}==", record["integrity"]))
    entries = {e["path"]: e for e in manifest["files"]}
    for name in ("package.json", "package-lock.json"):
        require(entries[name]["size"] == len(raw[name]))
        require(entries[name]["sha256"] == hashlib.sha256(raw[name]).hexdigest())
    require(manifest["lockfileSha256"] == hashlib.sha256(raw["package-lock.json"]).hexdigest())
    for name in ("package.json", "package-lock.json", "release-manifest.json"):
        print(hashlib.sha256(raw[name]).hexdigest())
except Exception:
    sys.exit(1)
PYTHON
}

install_release_dependencies() {
    stage_begin dependency_installation
    failed_stage=dependency_installation
    dependencies_ready=0
    [[ "$mode" == deploy && "$lock_held" == 1 && "$artifact_verified" == 1 ]] || fail 12 dependency_installation
    [[ "$release_directory" == "$deployment_root/releases/$release_id" ]] || fail 12 dependency_installation
    private_directory "$deployment_root/releases" && private_directory "$release_directory" || fail 12 dependency_installation
    private_directory "$deployment_root/staging" || fail 12 dependency_installation
    local entry
    for entry in node_modules .npmrc .env; do
        [[ ! -e "$release_directory/$entry" && ! -L "$release_directory/$entry" ]] || fail 12 dependency_installation
    done
    local before after npm_executable
    before=$(dependency_inputs 2>/dev/null) || fail 12 dependency_installation
    npm_executable=$(type -P npm) || fail 12 dependency_installation
    [[ -x "$npm_executable" && -z "$dependency_cache" ]] || fail 12 dependency_installation
    dependency_cache=$(mktemp -d -- "$deployment_root/staging/npm-${release_id}.XXXXXXXX") || fail 12 dependency_installation
    private_directory "$dependency_cache" || fail 12 dependency_installation
    : > "$dependency_cache/user.npmrc"
    : > "$dependency_cache/global.npmrc"

    if ! (
        if [[ -n "$lock_fd" ]]; then exec {lock_fd}>&-; fi
        cd -- "$release_directory" || exit 1
        local -a clean=(env -i PATH="$PATH" HOME="$dependency_cache" LC_ALL=C
            NODE_ENV=production NODE_OPTIONS=--max-old-space-size=256
            npm_config_userconfig="$dependency_cache/user.npmrc" npm_config_globalconfig="$dependency_cache/global.npmrc"
            npm_config_cache="$dependency_cache/cache" npm_config_update_notifier=false
            npm_config_logs_max=0)
        [[ "$("${clean[@]}" "$npm_executable" --version)" == 10.9.8 ]] || exit 1
        "${clean[@]}" timeout --kill-after=5s 480s "$npm_executable" ci --omit=dev \
            --ignore-scripts --no-audit --no-fund --no-progress --strict-ssl=true \
            --registry=https://registry.npmjs.org/ --fetch-retries=1 \
            --fetch-timeout=60000 --maxsockets=4 --workspaces=false || exit 1
        "${clean[@]}" timeout --kill-after=5s 60s "$npm_executable" ls --omit=dev --all || exit 1
        "${clean[@]}" timeout --kill-after=5s 30s "$NODE_EXECUTABLE" -e '
            const fs = require("node:fs");
            const path = require("node:path");
            const deps = Object.keys(JSON.parse(fs.readFileSync("package.json", "utf8")).dependencies || {});
            const root = path.join(process.cwd(), "node_modules");
            if (deps.length) {
                const s = fs.lstatSync(root);
                if (!s.isDirectory() || s.isSymbolicLink() || s.uid !== process.getuid() || (s.mode & 0o022)) process.exit(1);
            }
            for (const dep of deps) {
                const resolved = fs.realpathSync(require.resolve(dep, {paths:[process.cwd()]}));
                if (!resolved.startsWith(root + path.sep)) process.exit(1);
            }
            if (deps.includes("bcrypt")) {
                const bcrypt = require("bcrypt");
                if (!bcrypt.compareSync("synthetic-probe", bcrypt.hashSync("synthetic-probe", 4))) process.exit(1);
            }
        ' || exit 1
    ) >/dev/null 2>&1; then
        fail 12 dependency_installation
    fi

    after=$(dependency_inputs 2>/dev/null) || fail 12 dependency_installation
    [[ "$before" == "$after" ]] || fail 12 dependency_installation
    cleanup_dependency_cache || fail 12 dependency_installation
    dependencies_ready=1
    printf 'Lockfile-based production dependency installation: PASS\n'
    printf 'Dependency tree and runtime resolution: PASS\n'
    printf 'Package, lockfile and manifest preserved: PASS\n'
}

configuration_ready=0

connect_release_configuration() {
    stage_begin release_configuration
    failed_stage=release_configuration
    configuration_ready=0
    [[ "$mode" == deploy && "$lock_held" == 1 && "$artifact_verified" == 1 && "$dependencies_ready" == 1 ]] || fail 12 release_configuration
    [[ "$release_directory" == "$deployment_root/releases/$release_id" ]] || fail 12 release_configuration
    private_directory "$deployment_root/shared" && private_directory "$deployment_root/releases" && private_directory "$release_directory" || fail 12 release_configuration

    if ! (
        if [[ -n "$lock_fd" ]]; then exec {lock_fd}>&-; fi
        cd -- "$release_directory" || exit 1
        exec env -i PATH="$PATH" HOME="$deployment_home" LC_ALL=C NODE_ENV=production \
            timeout --kill-after=5s 30s "$NODE_EXECUTABLE" - "$deployment_root" "$deployment_home" <<'NODE'
const fs = require("node:fs");
const path = require("node:path");
const tls = require("node:tls");
const { X509Certificate } = require("node:crypto");
const [root, home] = process.argv.slice(2);
const release = process.cwd();
const shared = path.join(root, "shared", ".env");
const envLink = path.join(release, ".env");
const created = [];
const directories = [];
function check(ok) { if (!ok) throw new Error("configuration_rejected"); }
function inside(p, parent) { return p === parent || p.startsWith(parent + path.sep); }
function absent(p) {
    try { fs.lstatSync(p); return false; }
    catch (e) { if (e.code === "ENOENT") return true; throw e; }
}
function privateDir(p) {
    const s = fs.lstatSync(p);
    check(s.isDirectory() && s.uid === process.getuid() && (s.mode & 0o777) === 0o700);
}
function readSafe(p, secret) {
    const fd = fs.openSync(p, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
        const s = fs.fstatSync(fd);
        check(s.isFile() && s.size > 0 && s.size <= 1024 * 1024);
        check(secret ? s.uid === process.getuid() && (s.mode & 0o777) === 0o600 && s.nlink === 1
                     : (s.uid === 0 || s.uid === process.getuid()) && !(s.mode & 0o022));
        const result = fs.readFileSync(fd);
        const after = fs.fstatSync(fd);
        check(result.length === s.size && after.size === s.size && after.mtimeMs === s.mtimeMs && after.ctimeMs === s.ctimeMs);
        return result;
    } finally { fs.closeSync(fd); }
}
function trustedCA(file) {
    const real = fs.realpathSync(file);
    const anchor = [home, "/etc/pki", "/etc/ssl", "/usr/share/ca-certificates"].find(p => inside(real, p));
    check(anchor && !inside(real, path.join(root, "releases")) && !inside(real, path.join(root, "staging")));
    for (let p = path.dirname(real); inside(p, anchor); p = path.dirname(p)) {
        const s = fs.lstatSync(p);
        check(s.isDirectory() && (s.uid === 0 || s.uid === process.getuid()) && !(s.mode & 0o022));
        if (p === anchor) break;
    }
    return real;
}
function createLink(dest, source) {
    check(absent(dest));
    fs.symlinkSync(source, dest);
    created.push([dest, source]);
    check(fs.lstatSync(dest).isSymbolicLink() && fs.readlinkSync(dest) === source);
}
try {
    privateDir(release);
    privateDir(path.dirname(shared));
    check(absent(envLink));
    const baseline = readSafe(shared, true);
    const dotenv = require("dotenv");
    const values = dotenv.parse(baseline);
    for (const key of ["DB_HOST","DB_PORT","DB_USERNAME","DB_PASSWORD","DB_DATABASE","DB_SSL_CA_PATH","JWT_SECRET","JWT_ISSUER","JWT_AUDIENCE","FRONTEND_URL"]) {
        check(typeof values[key] === "string" && values[key].trim().length > 0);
    }
    check(!values.NODE_ENV || values.NODE_ENV === "production");
    check(/^[A-Za-z0-9.-]+\.ap-northeast-2\.rds\.amazonaws\.com$/.test(values.DB_HOST));
    check(values.DB_PORT === "3306" && values.DB_DATABASE === "hobbystamp");
    check(!Object.keys(values).some(k => /^(?:NODE_OPTIONS|NODE_PATH|PATH|LD_PRELOAD|LD_LIBRARY_PATH|NODE_TLS_REJECT_UNAUTHORIZED|DOTENV_CONFIG_.*|AWS_.*|NPM_CONFIG_.*)$/i.test(k)));
    require("./dist/config/env.config.js").validateStartupEnvironment({...values, NODE_ENV:"production"});

    const configured = values.DB_SSL_CA_PATH.trim();
    let relative = null, source;
    if (path.isAbsolute(configured)) {
        source = trustedCA(configured);
    } else {
        const normalized = configured.replace(/^\.\//, "");
        const parts = normalized.split("/");
        check(parts.length <= 12 && parts.every(p => /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(p)));
        check(!["dist","node_modules","package.json","package-lock.json","release-manifest.json"].includes(parts[0]));
        const current = path.join(root, "current");
        check(fs.lstatSync(current).isSymbolicLink());
        const previous = fs.realpathSync(current);
        check(inside(previous, home) && previous !== release && fs.statSync(previous).isDirectory());
        source = trustedCA(path.join(previous, normalized));
        relative = parts;
    }
    const ca = readSafe(source, false);
    const pem = ca.toString("ascii");
    const blocks = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g) || [];
    check(blocks.length > 0 && blocks.length <= 256 && !/PRIVATE KEY/.test(pem));
    const now = Date.now();
    const certs = blocks.map(b => new X509Certificate(b));
    check(certs.some(c => c.ca && Date.parse(c.validFrom) <= now && Date.parse(c.validTo) > now));
    tls.createSecureContext({ca, minVersion:"TLSv1.2"});
    if (relative) {
        let parent = release;
        for (const part of relative.slice(0, -1)) {
            parent = path.join(parent, part);
            if (absent(parent)) { fs.mkdirSync(parent, {mode:0o700}); directories.push(parent); }
            privateDir(parent);
        }
        createLink(path.join(parent, relative[relative.length - 1]), source);
    }
    // Resolve the exact application TLS configuration without connecting to RDS.
    process.env.DB_SSL_CA_PATH = configured;
    const options = require("./dist/config/database-tls.js").resolveDatabaseTls(values.DB_HOST);
    check(options.rejectUnauthorized === true && options.verifyIdentity === true && options.minVersion === "TLSv1.2");
    check(Buffer.isBuffer(options.ca) && options.ca.equals(ca));
    createLink(envLink, shared);
    check(fs.realpathSync(envLink) === shared && readSafe(shared, true).equals(baseline)
          && fs.readFileSync(envLink).equals(baseline) && readSafe(source, false).equals(ca));
} catch {
    for (const [dest, source] of created.reverse()) {
        try { if (fs.lstatSync(dest).isSymbolicLink() && fs.readlinkSync(dest) === source) fs.unlinkSync(dest); } catch {}
    }
    for (const d of directories.reverse()) { try { fs.rmdirSync(d); } catch {} }
    process.exitCode = 1;
}
NODE
    ) >/dev/null 2>&1; then
        fail 12 release_configuration
    fi

    configuration_ready=1
    printf 'Shared dotenv configuration link: PASS\n'
    printf 'Production startup configuration: PASS\n'
    printf 'TLS certificate and identity verification policy: PASS\n'
    printf 'Release configuration: PASS\n'
}

migration_ready=0

execute_release_migrations() {
    stage_begin release_migration
    failed_stage=release_migration
    migration_ready=0
    migration_rollback_safe=0
    [[ "$mode" == deploy && "$lock_held" == 1 && "$artifact_verified" == 1 && "$dependencies_ready" == 1 && "$configuration_ready" == 1 ]] || fail 13 release_migration
    [[ "$release_directory" == "$deployment_root/releases/$release_id" ]] || fail 13 release_migration
    private_directory "$deployment_home" && private_directory "$deployment_root" && private_directory "$deployment_root/shared" && private_directory "$deployment_root/releases" && private_directory "$release_directory" || fail 13 release_migration
    local rc migration_evidence
    if migration_evidence=$(
        if [[ -n "$lock_fd" ]]; then exec {lock_fd}>&-; fi
        cd -- "$release_directory" || exit 1
        exec env -i PATH="$PATH" HOME="$deployment_home" LC_ALL=C NODE_ENV=production \
            timeout --kill-after=5s 720s "$NODE_EXECUTABLE" - "$deployment_root" "$deployment_home" <<'MIGRATION_NODE'
const fs = require("node:fs");
const path = require("node:path");
const {spawnSync} = require("node:child_process");
const [root, home] = process.argv.slice(2);
const release = process.cwd();
const legacy = path.join(home, ".hobbystamp-200-8._b1in3zq", "backend");
const shared = path.join(root, "shared", ".env");
function check(ok) { if (!ok) throw new Error("migration_rejected"); }
function privateDir(p) {
    const s = fs.lstatSync(p);
    check(s.isDirectory() && s.uid === process.getuid() && (s.mode & 0o777) === 0o700);
}
function readPrivate(p) {
    const fd = fs.openSync(p, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
        const s = fs.fstatSync(fd);
        check(s.isFile() && s.uid === process.getuid() && (s.mode & 0o777) === 0o600 && s.nlink === 1 && s.size > 0 && s.size <= 1024*1024);
        const bytes = fs.readFileSync(fd), after = fs.fstatSync(fd);
        check(bytes.length === s.size && after.size === s.size && after.mtimeMs === s.mtimeMs && after.ctimeMs === s.ctimeMs);
        return bytes;
    } finally { fs.closeSync(fd); }
}
function readHistory(output) {
    const lines = output.trim().split(/\r?\n/);
    const single = (prefix) => {
        const matches = lines.filter(x => x.startsWith(prefix));
        check(matches.length === 1);
        return matches[0].slice(prefix.length);
    };
    for (const prefix of ["Database identity: ","TLS verification: ","Migration history: "]) check(single(prefix) === "PASS");
    check(single("Expected migrations: ") === "11");
    const applied = single("Applied migrations: "), pending = single("Pending migrations: ");
    check(/^(?:[0-9]|1[01])$/.test(applied) && /^(?:[0-9]|1[01])$/.test(pending) && Number(applied)+Number(pending) === 11);
    const entries = lines.filter(x => /^(?:APPLIED|PENDING): /.test(x));
    check(entries.length === 11);
    const names = entries.map((entry,i) => {
        const match = /^(APPLIED|PENDING): ([A-Za-z_$][A-Za-z0-9_$]*\d{13})$/.exec(entry);
        check(match && match[1] === (i < Number(applied) ? "APPLIED":"PENDING"));
        return match[2];
    });
    const timestamps = names.map(name => Number(name.slice(-13)));
    check(new Set(names).size === 11 && timestamps.every((v,i) => i === 0 || v > timestamps[i-1]));
    return {pending:Number(pending), names};
}
let phase = 20;
try {
    for (const p of [home,path.dirname(legacy),legacy,release,path.dirname(shared)]) privateDir(p);
    const link = path.join(release,".env");
    check(fs.lstatSync(link).isSymbolicLink() && fs.readlinkSync(link) === shared && fs.realpathSync(link) === shared);
    const dotenv = require("dotenv");
    const base = readPrivate(path.join(legacy,".env"));
    const config = readPrivate(shared);
    const original = dotenv.parse(base), values = dotenv.parse(config);
    const keys = ["DB_HOST","DB_PORT","DB_USERNAME","DB_PASSWORD","DB_DATABASE","DB_SSL_CA_PATH"];
    for (const key of keys) check(typeof values[key] === "string" && values[key].trim().length > 0);
    for (const key of ["DB_HOST","DB_PORT","DB_DATABASE"]) check(values[key] === original[key]);
    check(/^[A-Za-z0-9.-]+\.ap-northeast-2\.rds\.amazonaws\.com$/.test(original.DB_HOST));
    check(values.DB_PORT === "3306" && values.DB_DATABASE === "hobbystamp" && /^[A-Za-z0-9_.-]+$/.test(values.DB_USERNAME));
    check(!values.NODE_ENV || values.NODE_ENV === "production");
    check(!Object.keys(values).some(k => /^(?:NODE_OPTIONS|NODE_PATH|PATH|LD_PRELOAD|LD_LIBRARY_PATH|NODE_TLS_REJECT_UNAUTHORIZED|DOTENV_CONFIG_.*|AWS_.*|NPM_CONFIG_.*)$/i.test(k)));
    const file = path.join(release,"dist","config","deployment-migration-runner.js");
    check(fs.realpathSync(file) === file && fs.lstatSync(file).isFile());
    const env = {PATH:process.env.PATH,HOME:home,LC_ALL:"C",NODE_ENV:"production",DEPLOY_MIGRATION_EXPECTED_DB_HOST:original.DB_HOST};
    for (const key of keys) env[key] = values[key];
    env.DB_SSL_CA_PATH = values.DB_SSL_CA_PATH.trim();
    function invoke(command, limit) {
        check(readPrivate(shared).equals(config) && readPrivate(path.join(legacy,".env")).equals(base) && fs.readlinkSync(link) === shared);
        const r = spawnSync(process.execPath,[file,command],{cwd:release,env,encoding:"utf8",timeout:limit,killSignal:"SIGKILL",maxBuffer:1024*1024,stdio:["ignore","pipe","pipe"]});
        if (r.error || r.signal) throw new Error("migration_child_failed");
        if (command === "run" && r.status === 2) { phase = 22; throw new Error("migration_run_blocked"); }
        check(r.status === 0 && typeof r.stdout === "string");
        return r.stdout;
    }
    phase = 21;
    const before = readHistory(invoke("status",45000));
    if (before.pending === 0) {
        console.log("Migration execution: NOT REQUIRED");
    } else {
        phase = 23;
        const run = invoke("run",600000);
        const lines = run.trim().split(/\r?\n/);
        for (const message of ["Database migration lock: ACQUIRED","Database migration lock: RELEASED","Migration database connection: CLOSED"]) check(lines.filter(l => l === message).length === 1);
        console.log("Locked migration execution: PASS");
        phase = 24;
        const after = readHistory(invoke("status",45000));
        check(after.pending === 0 && after.names.every((n,i) => n === before.names[i]));
    }
    phase = 24;
    check(readPrivate(shared).equals(config) && readPrivate(path.join(legacy,".env")).equals(base) && fs.readlinkSync(link) === shared);
    console.log("Migration history complete: PASS");
    console.log("Pending migrations: 0");
} catch { process.exitCode = phase; }
MIGRATION_NODE
    ) 2>/dev/null; then
        # Only an unchanged schema qualifies for unattended application recovery.
        case "$migration_evidence" in
            $'Migration execution: NOT REQUIRED\nMigration history complete: PASS\nPending migrations: 0') migration_rollback_safe=1 ;;
            $'Locked migration execution: PASS\nMigration history complete: PASS\nPending migrations: 0') migration_rollback_safe=0 ;;
            *) fail 13 migration_post_status ;;
        esac
        printf '%s\n' "$migration_evidence"
        migration_ready=1
        printf 'Release migration: PASS\n'
    else
        rc=$?
        case "$rc" in
            20) fail 13 migration_configuration ;;
            21) fail 13 migration_status ;;
            22) fail 13 migration_execution_blocked ;;
            23) fail 13 migration_execution ;;
            24) fail 13 migration_post_status ;;
            *) fail 13 migration_runtime ;;
        esac
    fi
}

transition_ready=0
transition_path="$state_directory/transition.json"

record_release_transition() {
    stage_begin transition_record
    failed_stage=transition_record
    transition_ready=0
    [[ "$mode" == deploy && "$lock_held" == 1 && "$artifact_verified" == 1 && "$dependencies_ready" == 1 && "$configuration_ready" == 1 && "$migration_ready" == 1 ]] || fail 14 transition_record
    [[ "$release_directory" == "$deployment_root/releases/$release_id" ]] || fail 14 transition_record
    private_directory "$deployment_home" && private_directory "$deployment_root" && private_directory "$state_directory" && private_directory "$deployment_root/releases" && private_directory "$release_directory" || fail 14 transition_record
    local pm2_bin
    pm2_bin=$(type -P pm2) || fail 14 transition_record
    if ! (
        if [[ -n "$lock_fd" ]]; then exec {lock_fd}>&-; fi
        exec env -i PATH="$PATH" HOME="$deployment_home" LC_ALL=C \
            timeout --kill-after=5s 45s python3 -I -B - "$deployment_root" "$deployment_home" "$release_id" "$commit_sha" "$archive_sha256" "$NODE_EXECUTABLE" "$pm2_bin" <<'TRANSITION_PY'
import datetime, hashlib, json, os, re, stat, subprocess, sys, tempfile
from pathlib import Path

root, home, release_id, commit, archive_hash, node, pm2 = sys.argv[1:]
root, home = Path(root), Path(home)
state, releases, current = root/"state", root/"releases", root/"current"
target, record = releases/release_id, state/"transition.json"
legacy = home/".hobbystamp-200-8._b1in3zq"/"backend"
uid = os.geteuid()
temporary = None

def require(ok):
    if not ok: raise ValueError("transition_rejected")

def directory(p, private=True):
    s = p.lstat()
    require(stat.S_ISDIR(s.st_mode) and s.st_uid == uid and
            (stat.S_IMODE(s.st_mode) == 0o700 if private else not (s.st_mode & 0o022)))

def read_file(p, private=True, limit=16*1024*1024):
    require(p.resolve(strict=True) == p)
    with os.fdopen(os.open(p, os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK), "rb") as f:
        s = os.fstat(f.fileno())
        require(stat.S_ISREG(s.st_mode) and s.st_uid == uid and s.st_nlink == 1
                and (stat.S_IMODE(s.st_mode) == 0o600 if private else not (s.st_mode & 0o022))
                and 0 < s.st_size <= limit)
        data = f.read(limit+1)
        a = os.fstat(f.fileno())
        require(len(data) == s.st_size and (a.st_size,a.st_mtime_ns,a.st_ctime_ns)==(s.st_size,s.st_mtime_ns,s.st_ctime_ns))
        return data

def digest(b): return hashlib.sha256(b).hexdigest()

def strict_json(b):
    def pairs(items):
        out = {}
        for k,v in items:
            require(k not in out)
            out[k] = v
        return out
    return json.loads(b, object_pairs_hook=pairs)

RID = re.compile(r"[0-9a-f]{12}-[1-9][0-9]{0,19}-[1-9][0-9]{0,19}")
HEX = re.compile(r"[0-9a-f]{64}")
def release_ref(data):
    require(isinstance(data,dict))
    p=Path(data["path"])
    require(str(p)==data["path"] and isinstance(data["entrypoint_sha256"],str) and HEX.fullmatch(data["entrypoint_sha256"])
            and isinstance(data["lockfile_sha256"],str) and HEX.fullmatch(data["lockfile_sha256"]))
    if data["kind"]=="initial":
        require(p==legacy and data["release_id"] is None)
    else:
        require(data["kind"]=="managed" and p.parent==releases and RID.fullmatch(p.name) and data["release_id"]==p.name
                and re.fullmatch(r"[0-9a-f]{40}",data["commit_sha"]) and p.name.startswith(data["commit_sha"][:12]+"-")
                and HEX.fullmatch(data["manifest_sha256"]))
    return p

def same_ref(a,b):
    keys=("kind","path","release_id","entrypoint_sha256","lockfile_sha256","commit_sha","manifest_sha256")
    return all(a.get(k)==b.get(k) for k in keys)

def stamp(value):
    require(isinstance(value,str))
    t=datetime.datetime.fromisoformat(value)
    require(t.utcoffset()==datetime.timedelta(0))
    return t

def terminal(d,initial_sha):
    require(isinstance(d,dict) and type(d["schema_version"]) is int and d["schema_version"]==1
            and d["initial_rollback_sha256"]==initial_sha)
    old,new=d["previous"],d["target"]
    a,b=release_ref(old),release_ref(new)
    require(a!=b and new["kind"]=="managed" and HEX.fullmatch(new["archive_sha256"]))
    require(d["previous_link"]==str(a) or (a.parent==releases and d["previous_link"]=="releases/"+a.name))
    if d["phase"]=="HEALTH_VERIFIED":
        require("rollback" not in d)
        active=new;health=d["health"];p=d["new_process"]
    else:
        require(d["phase"]=="ROLLBACK_VERIFIED")
        r=d["rollback"]
        require(r["from"]==str(b) and r["to"]==str(a) and same_ref(d["active_release"],old))
        active=old;health=r["health"];p=r["new_process"]
    require(health["result"]=="PASS" and type(health["consecutive_passes"]) is int and health["consecutive_passes"]>=2)
    verified=stamp(health["verified_at"])
    require(verified>=stamp(d["created_at"]))
    require(p["name"]=="hobbystamp-backend" and p["status"]=="online"
            and type(p["pid"]) is int and p["pid"]>1 and isinstance(p["start_ticks"],str) and p["start_ticks"].isdigit()
            and type(p["daemon_pid"]) is int and p["daemon_pid"]>1 and isinstance(p["daemon_start_ticks"],str) and p["daemon_start_ticks"].isdigit())
    return active,p,verified

def sync_dir(path):
    fd=os.open(path,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try:os.fsync(fd)
    finally:os.close(fd)


def managed(p):
    directory(p)
    require(p.parent == releases and re.fullmatch(r"[0-9a-f]{12}-[1-9][0-9]{0,19}-[1-9][0-9]{0,19}",p.name))
    raw = read_file(p/"release-manifest.json")
    m = strict_json(raw)
    sha = m["commitSha"]
    require(type(m["schemaVersion"]) is int and m["schemaVersion"]==1 and re.fullmatch(r"[0-9a-f]{40}",sha)
            and m["releaseId"]==p.name and p.name==f"{sha[:12]}-{m['runId']}-{m['runAttempt']}")
    entries = m["files"]
    require(isinstance(entries,list) and 0 < len(entries) <= 10000)
    mapping = {e["path"]:e for e in entries}
    require(len(mapping)==len(entries))
    hashes = {}
    for n in ("dist/server.js","package.json","package-lock.json"):
        b = read_file(p/n)
        h = digest(b)
        require(mapping[n]["sha256"]==h and mapping[n]["size"]==len(b))
        hashes[n] = h
    require(m["lockfileSha256"]==hashes["package-lock.json"])
    return {"kind":"managed","path":str(p),"release_id":p.name,"commit_sha":sha,
            "manifest_sha256":digest(raw),"entrypoint_sha256":hashes["dist/server.js"],
            "lockfile_sha256":hashes["package-lock.json"]}

def current_state():
    s = current.lstat()
    require(stat.S_ISLNK(s.st_mode) and s.st_uid==uid)
    raw = os.readlink(current)
    p = current.resolve(strict=True)
    require(p!=target and (p==legacy or p.parent==releases))
    require(raw==str(p) or (p.parent==releases and raw=="releases/"+p.name))
    return raw,p,(s.st_dev,s.st_ino)

def proc(pid):
    require(type(pid) is int and pid>1)
    p = Path("/proc")/str(pid)
    require(p.stat().st_uid==uid)
    # /proc/PID/stat field 22 is the process start time, after the parenthesized comm.
    start = (p/"stat").read_text().rsplit(")",1)[1].split()[19]
    require(start.isdigit())
    return p,start

try:
    for p in (home,root,state,releases,target): directory(p)
    prior_raw=read_file(record,limit=1024*1024) if os.path.lexists(record) else None
    prior=strict_json(prior_raw) if prior_raw is not None else None
    initial_raw = read_file(state/"initial-rollback.json",limit=1024*1024)
    require(isinstance(strict_json(initial_raw),dict) and bool(strict_json(initial_raw)))
    new = managed(target)
    require(new["commit_sha"]==commit and new["release_id"]==release_id)
    raw,previous,link_id = current_state()
    if previous==legacy:
        directory(legacy.parent); directory(legacy)
        h = digest(read_file(legacy/"dist/server.js",False))
        l = digest(read_file(legacy/"package-lock.json",False))
        require(h=="9774eb20171c6c4e3bbc57a52efa98ca82c5256921c1ebfe3decb95eec5e57f8"
                and l=="7eccbd495c6b02112cb2caa18b4873481a03be8a72075741dfde94ba35e308d8")
        previous_data={"kind":"initial","path":str(legacy),"release_id":None,
                       "entrypoint_sha256":h,"lockfile_sha256":l}
    else:
        previous_data=managed(previous)
    if prior is not None:
        active,_,_=terminal(prior,digest(initial_raw))
        require(release_ref(active)==previous and same_ref(active,previous_data))
        require(prior["target"]["release_id"]!=release_id)
    history=state/"release-history"
    if os.path.lexists(history):
        directory(history);require(history.resolve(strict=True)==history)
        require(not os.path.lexists(history/(release_id+".json")))
    # Require configuration path metadata only; never read .env in this step.
    env_path = previous/".env"
    if previous==legacy:
        s=env_path.lstat()
        require(stat.S_ISREG(s.st_mode) and s.st_uid==uid and stat.S_IMODE(s.st_mode)==0o600 and s.st_nlink==1)
    else:
        require(env_path.is_symlink() and os.readlink(env_path)==str(root/"shared"/".env") and env_path.resolve(strict=True)==root/"shared"/".env")
    pmhome=home/".pm2"
    directory(pmhome,False)
    daemon_id=int(read_file(pmhome/"pm2.pid",False,128).strip())
    daemon,daemon_start=proc(daemon_id)
    title=(daemon/"cmdline").read_bytes()
    require(b"PM2" in title and b"God Daemon" in title)
    socket=pmhome/"rpc.sock"
    s=socket.lstat()
    require(stat.S_ISSOCK(s.st_mode) and s.st_uid==uid)
    env={"PATH":os.environ["PATH"],"HOME":str(home),"LC_ALL":"C","PM2_HOME":str(pmhome)}
    result=subprocess.run([pm2,"jlist"],env=env,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=15,check=True)
    require(0<len(result.stdout)<=4*1024*1024)
    apps=strict_json(result.stdout)
    require(isinstance(apps,list))
    matches=[a for a in apps if a.get("name")=="hobbystamp-backend"]
    require(len(matches)==1)
    app=matches[0]; meta=app["pm2_env"]
    require(meta["status"]=="online" and meta["exec_mode"]=="fork_mode")
    pid=app["pid"]; process,start=proc(pid)
    require((process/"cwd").resolve(strict=True)==previous
            and (process/"exe").resolve(strict=True)==Path(node).resolve(strict=True)
            and Path(meta["pm_cwd"]).resolve(strict=True)==previous
            and Path(meta["pm_exec_path"]).resolve(strict=True)==previous/"dist/server.js")
    require(proc(daemon_id)[1]==daemon_start and proc(pid)[1]==start
            and current_state()==(raw,previous,link_id))
    require(digest(read_file(state/"initial-rollback.json",limit=1024*1024))==digest(initial_raw))
    data={"schema_version":1,"phase":"PREPARED","created_at":datetime.datetime.now(datetime.timezone.utc).isoformat(),
          "previous":previous_data,"previous_link":raw,"target":{**new,"archive_sha256":archive_hash},
          "initial_rollback_sha256":digest(initial_raw),
          "process":{"name":"hobbystamp-backend","pid":pid,"start_ticks":start,
                     "daemon_pid":daemon_id,"daemon_start_ticks":daemon_start,"status":"online"}}
    payload=(json.dumps(data,sort_keys=True,separators=(",",":"))+"\n").encode()
    fd, temporary=tempfile.mkstemp(prefix=".transition-",dir=state)
    with os.fdopen(fd,"wb") as f:
        f.write(payload); f.flush(); os.fsync(f.fileno())
    # Preserve a terminal record before the next deployment can replace it.
    # Never replace an incomplete, changed or unrecorded transition.
    require(current_state()==(raw,previous,link_id) and proc(pid)[1]==start and proc(daemon_id)[1]==daemon_start)
    if prior_raw is None:
        require(not os.path.lexists(record))
        os.link(temporary,record,follow_symlinks=False)
        os.unlink(temporary);temporary=None
    else:
        require(read_file(record,limit=1024*1024)==prior_raw)
        if not os.path.lexists(history):
            os.mkdir(history,0o700);sync_dir(state)
        directory(history);require(history.resolve(strict=True)==history)
        archived=history/(prior["target"]["release_id"]+".json")
        if os.path.lexists(archived):
            require(read_file(archived,limit=1024*1024)==prior_raw)
        else:
            hfd,hname=tempfile.mkstemp(prefix=".history-",dir=history)
            try:
                with os.fdopen(hfd,"wb") as f:f.write(prior_raw);f.flush();os.fsync(f.fileno())
                os.link(hname,archived,follow_symlinks=False)
            finally:os.unlink(hname)
            sync_dir(history)
            require(read_file(archived,limit=1024*1024)==prior_raw)
        require(read_file(record,limit=1024*1024)==prior_raw and read_file(archived,limit=1024*1024)==prior_raw)
        require(current_state()==(raw,previous,link_id) and proc(pid)[1]==start and proc(daemon_id)[1]==daemon_start)
        os.replace(temporary,record);temporary=None
    sync_dir(state)
    require(read_file(record)==payload)
except Exception:
    sys.exit(1)
finally:
    if temporary is not None:
        try: os.unlink(temporary)
        except OSError: pass
TRANSITION_PY
    ) >/dev/null 2>&1; then
        fail 14 transition_record
    fi
    transition_ready=1
    printf 'Previous online release recorded: PASS\n'
    printf 'Transition state: PREPARED\n'
    printf 'Transition record: PASS\n'
}

link_switched=0

switch_current_release() {
    stage_begin current_switch
    failed_stage=current_switch
    link_switched=0
    [[ "$mode" == deploy && "$lock_held" == 1 && "$artifact_verified" == 1 && "$dependencies_ready" == 1 && "$configuration_ready" == 1 && "$migration_ready" == 1 && "$transition_ready" == 1 ]] || fail 14 current_switch
    [[ "$release_directory" == "$deployment_root/releases/$release_id" && "$transition_path" == "$state_directory/transition.json" ]] || fail 14 current_switch
    private_directory "$deployment_home" && private_directory "$deployment_root" && private_directory "$state_directory" && private_directory "$deployment_root/releases" && private_directory "$release_directory" || fail 14 current_switch
    # Set before the first possible journal or link mutation, not after success.
    activation_attempted=1
    if ! (
        if [[ -n "$lock_fd" ]]; then exec {lock_fd}>&-; fi
        exec env -i PATH="$PATH" LC_ALL=C timeout --kill-after=5s 45s python3 -I -B - "$deployment_root" "$deployment_home" "$release_id" "$commit_sha" "$archive_sha256" <<'SWITCH_PY'
import datetime, hashlib, json, os, re, secrets, stat, sys, tempfile
from pathlib import Path

root, home, release_id, commit, archive_hash = sys.argv[1:]
root, home = Path(root), Path(home)
state, releases, current = root/"state", root/"releases", root/"current"
record, target = state/"transition.json", releases/release_id
legacy = home/".hobbystamp-200-8._b1in3zq"/"backend"
uid = os.geteuid()
temporary = None

def require(ok):
    if not ok: raise ValueError("switch_rejected")

def directory(p):
    s=p.lstat()
    require(stat.S_ISDIR(s.st_mode) and s.st_uid==uid and stat.S_IMODE(s.st_mode)==0o700)

def read_file(p, private=True, limit=16*1024*1024):
    require(p.resolve(strict=True)==p)
    with os.fdopen(os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK),"rb") as f:
        s=os.fstat(f.fileno())
        require(stat.S_ISREG(s.st_mode) and s.st_uid==uid and s.st_nlink==1
                and (stat.S_IMODE(s.st_mode)==0o600 if private else not (s.st_mode&0o022))
                and 0<s.st_size<=limit)
        b=f.read(limit+1);a=os.fstat(f.fileno())
        require(len(b)==s.st_size and (a.st_size,a.st_mtime_ns,a.st_ctime_ns)==(s.st_size,s.st_mtime_ns,s.st_ctime_ns))
        return b

def strict(b):
    def pairs(items):
        out={}
        for k,v in items:
            require(k not in out);out[k]=v
        return out
    return json.loads(b,object_pairs_hook=pairs)

def digest(b): return hashlib.sha256(b).hexdigest()
def now(): return datetime.datetime.now(datetime.timezone.utc).isoformat()

def sync_dir(p):
    fd=os.open(p,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try: os.fsync(fd)
    finally: os.close(fd)

def link_info():
    s=current.lstat()
    require(stat.S_ISLNK(s.st_mode) and s.st_uid==uid)
    return os.readlink(current), current.resolve(strict=True), s.st_dev,s.st_ino

def verify_release(data,p):
    directory(p)
    require(data["path"]==str(p))
    if data["kind"]=="initial":
        require(p==legacy and data["release_id"] is None)
        directory(legacy.parent)
        require(digest(read_file(p/"dist/server.js",False))==data["entrypoint_sha256"]
                and digest(read_file(p/"package-lock.json",False))==data["lockfile_sha256"])
    else:
        require(data["kind"]=="managed" and p.parent==releases and data["release_id"]==p.name
                and re.fullmatch(r"[0-9a-f]{12}-[1-9][0-9]{0,19}-[1-9][0-9]{0,19}",p.name))
        raw=read_file(p/"release-manifest.json")
        m=strict(raw)
        require(digest(raw)==data["manifest_sha256"] and m["releaseId"]==p.name
                and m["commitSha"]==data["commit_sha"]
                and p.name==f"{m['commitSha'][:12]}-{m['runId']}-{m['runAttempt']}")
        entries={e["path"]:e for e in m["files"]}
        require(len(entries)==len(m["files"]))
        for name,key in (("dist/server.js","entrypoint_sha256"),("package-lock.json","lockfile_sha256"),("package.json",None)):
            b=read_file(p/name);h=digest(b)
            require(entries[name]["sha256"]==h and entries[name]["size"]==len(b))
            if key: require(data[key]==h)
        require(m["lockfileSha256"]==data["lockfile_sha256"])
        env=p/".env"
        require(env.is_symlink() and os.readlink(env)==str(root/"shared"/".env") and env.resolve(strict=True)==root/"shared"/".env")

def proc(pid,start,cwd=None):
    require(type(pid) is int and pid>1 and isinstance(start,str) and start.isdigit())
    p=Path("/proc")/str(pid)
    require(p.stat().st_uid==uid and (p/"stat").read_text().rsplit(")",1)[1].split()[19]==start)
    if cwd is not None: require((p/"cwd").resolve(strict=True)==cwd)

def update(expected,data):
    require(read_file(record)==expected)
    payload=(json.dumps(data,sort_keys=True,separators=(",",":"))+"\n").encode()
    fd,name=tempfile.mkstemp(prefix=".transition-update-",dir=state)
    try:
        with os.fdopen(fd,"wb") as f:
            f.write(payload);f.flush();os.fsync(f.fileno())
        require(read_file(record)==expected)
        os.replace(name,record);sync_dir(state)
        require(read_file(record)==payload)
        return payload
    finally:
        if os.path.lexists(name): os.unlink(name)

try:
    for p in (home,root,state,releases,target,root/"shared"): directory(p)
    shared_env=root/"shared"/".env"
    info=shared_env.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_uid==uid and stat.S_IMODE(info.st_mode)==0o600 and info.st_nlink==1)
    original=read_file(record)
    d=strict(original)
    require(type(d["schema_version"]) is int and d["schema_version"]==1 and d["phase"]=="PREPARED")
    require(d["target"]["release_id"]==release_id and d["target"]["commit_sha"]==commit and d["target"]["archive_sha256"]==archive_hash and d["target"]["kind"]=="managed")
    require(digest(read_file(state/"initial-rollback.json",limit=1024*1024))==d["initial_rollback_sha256"])
    before=link_info()
    previous=before[1]
    require(previous!=target and (previous==legacy or previous.parent==releases) and before[0]==d["previous_link"])
    require(before[0]==str(previous) or (previous.parent==releases and before[0]=="releases/"+previous.name))
    verify_release(d["previous"],previous);verify_release(d["target"],target)
    p=d["process"]
    require(p["name"]=="hobbystamp-backend" and p["status"]=="online")
    proc(p["daemon_pid"],p["daemon_start_ticks"]);proc(p["pid"],p["start_ticks"],previous)

    # The intent must be durable before the link can change. Never repeat an
    # interrupted switch automatically: recovery must inspect both intent and link.
    d["phase"]="SWITCH_INTENT";d["switch_intent_at"]=now()
    intent=update(original,d)
    name=root/(".current-switch-"+secrets.token_hex(16))
    os.symlink(str(target),name)
    temporary=name
    require(name.resolve(strict=True)==target and link_info()==before and read_file(record)==intent)
    proc(p["pid"],p["start_ticks"],previous)
    os.replace(name,current)
    temporary=None
    sync_dir(root)
    after=link_info()
    require(after[0]==str(target) and after[1]==target)
    d["phase"]="LINK_SWITCHED";d["link_switched_at"]=now()
    update(intent,d)
    require(link_info()==after)
except Exception:
    sys.exit(1)
finally:
    if temporary is not None:
        try:
            if temporary.is_symlink() and os.readlink(temporary)==str(target): temporary.unlink()
        except OSError: pass
SWITCH_PY
    ) >/dev/null 2>&1; then
        fail 14 current_switch
    fi
    link_switched=1
    printf 'Atomic current link switch: PASS\n'
    printf 'Transition state: LINK_SWITCHED\n'
}

pm2_ready=0

switch_backend_process() {
    stage_begin pm2_switch
    failed_stage=pm2_switch
    pm2_ready=0
    [[ "$mode" == deploy && "$lock_held" == 1 && "$transition_ready" == 1 && "$link_switched" == 1 && "$migration_ready" == 1 && "$configuration_ready" == 1 ]] || fail 14 pm2_switch
    (( EUID == 1000 )) || fail 14 pm2_switch
    [[ "$(id -un)" == "$EXPECTED_USER" && "$release_directory" == "$deployment_root/releases/$release_id" ]] || fail 14 pm2_switch
    private_directory "$deployment_home" && private_directory "$deployment_root" && private_directory "$state_directory" && private_directory "$release_directory" && private_directory "$deployment_root/shared" || fail 14 pm2_switch
    local pm2_bin
    pm2_bin=$(type -P pm2) || fail 14 pm2_switch
    [[ "$pm2_bin" == /usr/bin/pm2 && -x "$pm2_bin" ]] || fail 14 pm2_switch
    if ! (
        if [[ -n "$lock_fd" ]]; then exec {lock_fd}>&-; fi
        exec env -i PATH="$PATH" HOME="$deployment_home" LC_ALL=C \
            timeout --kill-after=5s 180s python3 -I -B - "$deployment_root" "$deployment_home" "$release_id" "$commit_sha" "$archive_sha256" "$NODE_EXECUTABLE" "$pm2_bin" <<'PM2_PY'
import datetime,hashlib,json,os,stat,subprocess,sys,tempfile,time
from pathlib import Path
root,home,rid,commit,archive,node,pm2=sys.argv[1:]
root,home=Path(root),Path(home)
state=root/"state";current=root/"current";target=root/"releases"/rid
record=state/"transition.json";config=root/"shared"/"ecosystem.config.cjs"
pmhome=home/".pm2";uid=os.geteuid();appname="hobbystamp-backend"
def require(ok):
    if not ok: raise ValueError("pm2_switch_rejected")
def read_safe(p,private=True,limit=1024*1024):
    require(p.resolve(strict=True)==p)
    with os.fdopen(os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK),"rb") as f:
        s=os.fstat(f.fileno())
        require(stat.S_ISREG(s.st_mode) and s.st_uid==uid and s.st_nlink==1
                and (stat.S_IMODE(s.st_mode)==0o600 if private else not(s.st_mode&0o022)) and 0<s.st_size<=limit)
        b=f.read(limit+1);a=os.fstat(f.fileno())
        require(len(b)==s.st_size and (a.st_size,a.st_mtime_ns,a.st_ctime_ns)==(s.st_size,s.st_mtime_ns,s.st_ctime_ns))
        return b
def strict(b):
    def pairs(xs):
        out={}
        for k,v in xs:
            require(k not in out);out[k]=v
        return out
    return json.loads(b,object_pairs_hook=pairs)
def sha(b):return hashlib.sha256(b).hexdigest()
def now():return datetime.datetime.now(datetime.timezone.utc).isoformat()
def update(expected,d):
    require(read_safe(record)==expected)
    payload=(json.dumps(d,sort_keys=True,separators=(",",":"))+"\n").encode()
    fd,name=tempfile.mkstemp(prefix=".transition-pm2-",dir=state)
    try:
        with os.fdopen(fd,"wb") as f:f.write(payload);f.flush();os.fsync(f.fileno())
        require(read_safe(record)==expected)
        os.replace(name,record)
        fd=os.open(state,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
        try:os.fsync(fd)
        finally:os.close(fd)
        require(read_safe(record)==payload);return payload
    finally:
        if os.path.lexists(name):os.unlink(name)
def proc(pid):
    require(type(pid) is int and pid>1)
    p=Path("/proc")/str(pid)
    require(p.stat().st_uid==uid)
    fields=(p/"stat").read_text().rsplit(")",1)[1].split()
    require(fields[19].isdigit())
    return p,fields[19],fields[0]
def matches(pid,start):
    try:
        _,actual,status=proc(pid)
        return actual==start and status!="Z"
    except (OSError,ValueError):return False
def check_current():
    s=current.lstat()
    require(stat.S_ISLNK(s.st_mode) and s.st_uid==uid and os.readlink(current)==str(target) and current.resolve(strict=True)==target)
def check_daemon():
    require(int(read_safe(pmhome/"pm2.pid",False,128).strip())==daemon_pid)
    p,t,status=proc(daemon_pid)
    require(t==daemon_start and status!="Z" and b"God Daemon" in (p/"cmdline").read_bytes() and b"PM2" in (p/"cmdline").read_bytes())
    s=(pmhome/"rpc.sock").lstat()
    require(stat.S_ISSOCK(s.st_mode) and s.st_uid==uid and (s.st_dev,s.st_ino)==rpc_id)
def cli(*args,limit=30):
    check_daemon()
    r=subprocess.run([pm2,*args],env=clean,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=limit,check=True)
    check_daemon();require(len(r.stdout)<=4*1024*1024 and len(r.stderr)<=4*1024*1024)
    return r.stdout
def inventory():
    a=strict(cli("jlist",limit=10));require(isinstance(a,list))
    require(all(type(x["pm_id"]) is int and x["pm_id"]>=0 and isinstance(x["name"],str) for x in a))
    require(len({x["pm_id"] for x in a})==len(a))
    return a
def others(a):return sorted((x["pm_id"],x["name"],x["pid"]) for x in a if x["name"]!=appname)
def find(a):
    found=[x for x in a if x["name"]==appname]
    require(len(found)==1)
    return found[0]
def paths(m,base):
    require(m["pm_cwd"] in (str(base),str(current)) and m["pm_exec_path"] in (str(base/"dist/server.js"),str(current/"dist/server.js")))
def validate_config():
    raw=read_safe(config)
    # The already prepared, private ecosystem module is loaded by the actual Node runtime.
    js=r"""
const c=require(process.argv[1]);const a=c.apps;
if(!Array.isArray(a)||a.length!==1)process.exit(1);
const x=a[0],root=process.argv[2],node=process.argv[3];
const empty=v=>v===undefined||v===""||(Array.isArray(v)&&v.length===0);
const args=x.node_args??x.interpreter_args??[];
const safeArgs=Array.isArray(args)?args:typeof args==="string"?args.trim().split(/\s+/).filter(Boolean):null;
if(x.name!=="hobbystamp-backend"||x.cwd!==root+"/current"||x.script!==root+"/current/dist/server.js"||x.interpreter!==node||
   !["fork","fork_mode"].includes(x.exec_mode)||x.instances!==1||x.watch!==false||x.kill_timeout!==15000||
   x.shutdown_with_message===true||x.wait_ready===true||x.autostart===false||!empty(x.args)||
   !safeArgs||!safeArgs.every(v=>typeof v==="string"&&/^(?:--enable-source-maps|--max[-_]old[-_]space[-_]size=[1-9][0-9]{1,3})$/.test(v))||
   !x.env||Object.keys(x.env).length!==1||x.env.NODE_ENV!=="production"||
   Object.keys(x).some(k=>k.startsWith("env_")))process.exit(1);
process.stdout.write("PASS");
"""
    r=subprocess.run([node,"-e",js,str(config),str(root),node],env=clean,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=10,check=True)
    require(r.stdout==b"PASS" and read_safe(config)==raw)
    return raw
try:
    require(uid==1000)
    for directory in (home,root,state,target,root/"shared"):
        s=directory.lstat();require(stat.S_ISDIR(s.st_mode) and s.st_uid==uid and stat.S_IMODE(s.st_mode)==0o700)
    s=pmhome.lstat();require(stat.S_ISDIR(s.st_mode) and s.st_uid==uid and not(s.st_mode&0o022))
    raw=read_safe(record);d=strict(raw);p=d["process"];prev=Path(d["previous"]["path"])
    require(type(d["schema_version"]) is int and d["schema_version"]==1 and d["phase"]=="LINK_SWITCHED")
    require(d["target"]["path"]==str(target) and d["target"]["release_id"]==rid and d["target"]["commit_sha"]==commit and d["target"]["archive_sha256"]==archive)
    require(prev!=target and (prev==home/".hobbystamp-200-8._b1in3zq"/"backend" or prev.parent==root/"releases"))
    check_current()
    require(sha(read_safe(target/"dist/server.js",limit=16*1024*1024))==d["target"]["entrypoint_sha256"])
    daemon_pid=p["daemon_pid"];daemon_start=p["daemon_start_ticks"]
    s=(pmhome/"rpc.sock").lstat();rpc_id=(s.st_dev,s.st_ino);check_daemon()
    clean={"PATH":os.environ["PATH"],"HOME":str(home),"LC_ALL":"C","PM2_HOME":str(pmhome),"NODE_ENV":"production"}
    conf=validate_config()
    before=inventory();old=find(before);m=old["pm2_env"];other=others(before)
    require(p["name"]==appname and p["status"]=="online" and old["pid"]==p["pid"] and m["status"]=="online" and m["exec_mode"]=="fork_mode")
    paths(m,prev);oldproc,start,status=proc(old["pid"])
    require(start==p["start_ticks"] and status!="Z" and (oldproc/"cwd").resolve(strict=True)==prev and (oldproc/"exe").resolve(strict=True)==Path(node).resolve(strict=True))
    stop_timeout=m.get("kill_timeout",1600)
    require(type(stop_timeout) is int and 0<stop_timeout<=60000)
    # Initial legacy process retains its recorded PM2 stop budget; all managed
    # releases must have the previously verified 15-second shutdown budget.
    require(d["previous"]["kind"]=="initial" or stop_timeout>=15000)
    require(read_safe(config)==conf);check_current();check_daemon()
    d["phase"]="PM2_SWITCH_INTENT";d["pm2_switch_intent_at"]=now();d["pm2_config_sha256"]=sha(conf);d["previous_pm2_id"]=old["pm_id"];d["previous_kill_timeout_ms"]=stop_timeout
    raw=update(raw,d)
    require(matches(old["pid"],start));check_current()
    cli("delete",str(old["pm_id"]),limit=75)
    after_delete=inventory()
    require(not any(a["name"]==appname for a in after_delete) and others(after_delete)==other and not matches(old["pid"],start))
    d["phase"]="PM2_PREVIOUS_REMOVED";d["pm2_previous_removed_at"]=now();raw=update(raw,d)
    require(read_safe(config)==conf);check_current()
    cli("start",str(config),"--only",appname,limit=35)
    deadline=time.monotonic()+25
    while True:
        a=inventory();require(others(a)==other);new=find(a);m=new["pm2_env"]
        if m["status"]=="online":break
        require(m["status"] in ("launching","waiting restart") and time.monotonic()<deadline)
        time.sleep(1)
    require(m["exec_mode"]=="fork_mode" and m["kill_timeout"]==15000)
    paths(m,target);np,nt,ns=proc(new["pid"])
    require(new["pid"]!=old["pid"] and ns!="Z" and (np/"cwd").resolve(strict=True)==target and (np/"exe").resolve(strict=True)==Path(node).resolve(strict=True))
    # Inspect only initial environment key names and the nonsecret NODE_ENV value.
    env=(np/"environ").read_bytes().split(b"\0")
    pairs=[v.split(b"=",1) for v in env if b"=" in v]
    require([v for k,v in pairs if k==b"NODE_ENV"]==[b"production"])
    require(not any(k.startswith((b"DB_",b"JWT_",b"AWS_",b"DOTENV_CONFIG_")) or k in (b"NODE_OPTIONS",b"NODE_PATH",b"NODE_TLS_REJECT_UNAUTHORIZED",b"LD_PRELOAD",b"LD_LIBRARY_PATH") for k,v in pairs))
    check_current();check_daemon();require(read_safe(config)==conf and matches(new["pid"],nt))
    d["phase"]="PM2_STARTED";d["pm2_started_at"]=now()
    d["new_process"]={"name":appname,"pm2_id":new["pm_id"],"pid":new["pid"],"start_ticks":nt,"daemon_pid":daemon_pid,"daemon_start_ticks":daemon_start,"status":"online"}
    update(raw,d)
except Exception:sys.exit(1)
PM2_PY
    ) >/dev/null 2>&1; then
        fail 14 pm2_switch
    fi
    pm2_ready=1
    printf 'PM2 execution user and process switch: PASS\n'
    printf 'Transition state: PM2_STARTED\n'
}

health_ready=0

verify_backend_health() {
    stage_begin health_check
    failed_stage=health_check
    health_ready=0
    [[ "$mode" == deploy && "$lock_held" == 1 && "$link_switched" == 1 && "$transition_ready" == 1 && "$pm2_ready" == 1 ]] || fail 15 health_check
    [[ "$release_directory" == "$deployment_root/releases/$release_id" ]] || fail 15 health_check
    private_directory "$deployment_root" && private_directory "$state_directory" && private_directory "$release_directory" || fail 15 health_check
    if ! (
        if [[ -n "$lock_fd" ]]; then exec {lock_fd}>&-; fi
        exec env -i PATH="$PATH" LC_ALL=C timeout --kill-after=5s 70s python3 -I -B - "$deployment_root" "$release_id" "$commit_sha" "$archive_sha256" "$NODE_EXECUTABLE" <<'HEALTH_PY'
import datetime,http.client,json,os,signal,stat,sys,tempfile,time
from pathlib import Path

root,rid,commit,archive,node=sys.argv[1:]
root=Path(root);state=root/"state";target=root/"releases"/rid;current=root/"current";record=state/"transition.json"
PORT=3000
TOTAL_SECONDS=60.0
REQUEST_SECONDS=3.0
RETRY_SECONDS=2.0
CONSECUTIVE_REQUIRED=2
uid=os.geteuid()

def require(ok):
    if not ok:raise ValueError("health_guard_rejected")
def strict(b):
    def pairs(xs):
        d={}
        for k,v in xs:
            require(k not in d);d[k]=v
        return d
    return json.loads(b,object_pairs_hook=pairs)
def read_record():
    require(record.resolve(strict=True)==record)
    with os.fdopen(os.open(record,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK),"rb") as f:
        s=os.fstat(f.fileno())
        require(stat.S_ISREG(s.st_mode) and s.st_uid==uid and stat.S_IMODE(s.st_mode)==0o600 and s.st_nlink==1 and 0<s.st_size<=1024*1024)
        b=f.read(1024*1024+1);a=os.fstat(f.fileno())
        require(len(b)==s.st_size and (a.st_size,a.st_mtime_ns,a.st_ctime_ns)==(s.st_size,s.st_mtime_ns,s.st_ctime_ns))
        return b
def update(raw,d):
    require(read_record()==raw)
    payload=(json.dumps(d,sort_keys=True,separators=(",",":"))+"\n").encode()
    fd,name=tempfile.mkstemp(prefix=".transition-health-",dir=state)
    try:
        with os.fdopen(fd,"wb") as f:f.write(payload);f.flush();os.fsync(f.fileno())
        require(read_record()==raw)
        os.replace(name,record)
        fd=os.open(state,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
        try:os.fsync(fd)
        finally:os.close(fd)
        require(read_record()==payload)
    finally:
        if os.path.lexists(name):os.unlink(name)
def process(pid,start):
    require(type(pid) is int and pid>1 and isinstance(start,str) and start.isdigit())
    p=Path("/proc")/str(pid)
    require(p.stat().st_uid==uid)
    fields=(p/"stat").read_text().rsplit(")",1)[1].split()
    require(fields[19]==start and fields[0]!="Z")
    return p
def check_identity():
    require(read_record()==raw and current.is_symlink() and current.lstat().st_uid==uid and os.readlink(current)==str(target) and current.resolve(strict=True)==target)
    process(p["daemon_pid"],p["daemon_start_ticks"])
    app=process(p["pid"],p["start_ticks"])
    require((app/"cwd").resolve(strict=True)==target and (app/"exe").resolve(strict=True)==Path(node).resolve(strict=True))
    return app
def owns_listener(app):
    owned=set()
    for fd in (app/"fd").iterdir():
        try:
            s=os.readlink(fd)
            if s.startswith("socket:[") and s.endswith("]"):owned.add(s[8:-1])
        except FileNotFoundError:pass
    listeners=[]
    for name in ("tcp","tcp6"):
        table=Path("/proc/net")/name
        if not table.exists():continue
        for line in table.read_text().splitlines()[1:]:
            fields=line.split()
            if len(fields)>=10 and int(fields[1].split(":")[1],16)==PORT and fields[3]=="0A":
                listeners.append((fields[1].split(":")[0],fields[9]))
    allowed={"00000000","0100007F","0"*32,"0000000000000000FFFF00000100007F","0000000000000000FFFF000000000000"}
    return bool(listeners) and all(addr in allowed and inode in owned for addr,inode in listeners)
class ProbeError(Exception):pass
def expired(signum,frame):raise TimeoutError("probe_deadline")
signal.signal(signal.SIGALRM,expired)
def probe(path,expected,deadline):
    budget=min(REQUEST_SECONDS,deadline-time.monotonic())
    if budget<=0:raise ProbeError("DEADLINE")
    conn=http.client.HTTPConnection("127.0.0.1",PORT,timeout=budget)
    signal.setitimer(signal.ITIMER_REAL,budget)
    try:
        conn.request("GET",path,headers={"Accept":"application/json","Connection":"close"})
        res=conn.getresponse()
        if res.status!=200:raise ProbeError("HTTP_STATUS")
        cache=res.headers.get_all("Cache-Control") or []
        content=res.headers.get_all("Content-Type") or []
        if len(cache)!=1 or cache[0].strip().lower()!="no-store":raise ProbeError("CACHE_CONTROL")
        if len(content)!=1 or content[0].split(";",1)[0].strip().lower()!="application/json":raise ProbeError("CONTENT_TYPE")
        lengths=res.headers.get_all("Content-Length") or []
        transfers=res.headers.get_all("Transfer-Encoding") or []
        if len(lengths)!=1 or transfers or not lengths[0].isascii() or not lengths[0].isdigit() or len(lengths[0])>4:
            raise ProbeError("CONTENT_LENGTH")
        size=int(lengths[0])
        if size>4096:raise ProbeError("BODY_LIMIT")
        body=res.read(4097)
        if len(body)!=size:raise ProbeError("BODY_LENGTH")
        try:result=strict(body)
        except (ValueError,UnicodeError):raise ProbeError("INVALID_JSON")
        if result!={"status":expected}:raise ProbeError("BODY_STATUS")
    except ProbeError:raise
    except (OSError,http.client.HTTPException):raise ProbeError("CONNECTION_OR_TIMEOUT")
    finally:
        signal.setitimer(signal.ITIMER_REAL,0);conn.close()

try:
    raw=read_record();d=strict(raw);p=d["new_process"]
    require(type(d["schema_version"]) is int and d["schema_version"]==1 and d["phase"]=="PM2_STARTED")
    require(d["target"]["path"]==str(target) and d["target"]["release_id"]==rid and d["target"]["commit_sha"]==commit and d["target"]["archive_sha256"]==archive)
    require(p["name"]=="hobbystamp-backend" and p["status"]=="online" and p["daemon_pid"]==d["process"]["daemon_pid"] and p["daemon_start_ticks"]==d["process"]["daemon_start_ticks"])
    check_identity()
    started=time.monotonic();deadline=started+TOTAL_SECONDS;attempts=0;consecutive=0;reason="DEADLINE"
    while time.monotonic()<deadline:
        attempts+=1
        try:
            app=check_identity()
            if not owns_listener(app):raise ProbeError("LISTENER_NOT_READY")
            probe("/health","ok",deadline)
            probe("/ready","ready",deadline)
            app=check_identity()
            if not owns_listener(app):raise ProbeError("LISTENER_CHANGED")
            consecutive+=1
            if consecutive>=CONSECUTIVE_REQUIRED:break
        except ProbeError as e:
            consecutive=0
            if str(e)!="DEADLINE" or reason=="DEADLINE":reason=str(e)
        except (ValueError,OSError):
            consecutive=0;reason="PROCESS_IDENTITY_CHANGED";break
        remaining=deadline-time.monotonic()
        if remaining<=0:break
        time.sleep(min(RETRY_SECONDS,remaining))
    passed=consecutive>=CONSECUTIVE_REQUIRED and time.monotonic()<=deadline
    if passed:
        check_identity();require(owns_listener(check_identity()))
    d["phase"]="HEALTH_VERIFIED" if passed else "HEALTH_FAILED"
    d["health"]={"attempts":attempts,"consecutive_passes":consecutive,"elapsed_ms":int((time.monotonic()-started)*1000),
                 "result":"PASS" if passed else "FAIL","reason":"NONE" if passed else reason,
                 "verified_at":datetime.datetime.now(datetime.timezone.utc).isoformat()}
    update(raw,d)
    if not passed:sys.exit(1)
except Exception:sys.exit(1)
HEALTH_PY
    ) >/dev/null 2>&1; then
        fail 15 health_check
    fi
    health_ready=1
    printf 'Application liveness /health: PASS\n'
    printf 'Database readiness /ready: PASS\n'
    printf 'Consecutive health checks: 2/2 PASS\n'
    printf 'Transition state: HEALTH_VERIFIED\n'
}

run_release_rollback() {
    local kind=$1 original_rc=$2 original_stage=$3 pm2_bin
    [[ "$lock_held" == 1 ]] || return 5
    (( EUID == 1000 )) || return 5
    [[ "$(id -un)" == "$EXPECTED_USER" ]] || return 5
    private_directory "$deployment_home" && private_directory "$deployment_root" && private_directory "$state_directory" && private_directory "$deployment_root/releases" && private_directory "$deployment_root/shared" || return 5
    pm2_bin=$(type -P pm2) || return 5
    [[ "$pm2_bin" == /usr/bin/pm2 && -x "$pm2_bin" ]] || return 5
    (
        if [[ -n "$lock_fd" ]]; then exec {lock_fd}>&-; fi
        exec env -i PATH="$PATH" HOME="$deployment_home" LC_ALL=C \
            timeout --kill-after=5s 260s python3 -I -B - "$deployment_root" "$deployment_home" "$NODE_EXECUTABLE" "$pm2_bin" "$kind" "$release_id" "$commit_sha" "$archive_sha256" "$original_rc" "$original_stage" "$migration_rollback_safe" <<'ROLLBACK_PY'
import datetime,hashlib,http.client,json,os,re,secrets,signal,stat,subprocess,sys,tempfile,time
from pathlib import Path,PurePosixPath
root,home,node,pm2,kind,rid,commit,archive,failure_rc,failure_stage,schema_safe=sys.argv[1:]
automatic=kind=="automatic"
intent_written=False
root,home=Path(root),Path(home)
state=root/"state";current=root/"current";releases=root/"releases"
record=state/"transition.json";config=root/"shared"/"ecosystem.config.cjs";initial=state/"initial-rollback.json"
legacy=home/".hobbystamp-200-8._b1in3zq"/"backend"
pmhome=home/".pm2";uid=os.geteuid();appname="hobbystamp-backend"
PORT=3000
TOTAL_SECONDS=60.0
REQUEST_SECONDS=3.0
RETRY_SECONDS=2.0
CONSECUTIVE_REQUIRED=2
def require(ok):
    if not ok: raise ValueError("rollback_rejected")
def read_safe(p,private=True,limit=1024*1024):
    require(p.resolve(strict=True)==p)
    with os.fdopen(os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK),"rb") as f:
        s=os.fstat(f.fileno())
        require(stat.S_ISREG(s.st_mode) and s.st_uid==uid and s.st_nlink==1
                and (stat.S_IMODE(s.st_mode)==0o600 if private else not(s.st_mode&0o022)) and 0<s.st_size<=limit)
        b=f.read(limit+1);a=os.fstat(f.fileno())
        require(len(b)==s.st_size and (a.st_size,a.st_mtime_ns,a.st_ctime_ns)==(s.st_size,s.st_mtime_ns,s.st_ctime_ns))
        return b
def strict(b):
    def pairs(xs):
        out={}
        for k,v in xs:
            require(k not in out);out[k]=v
        return out
    return json.loads(b,object_pairs_hook=pairs)
def sha(b):return hashlib.sha256(b).hexdigest()
def now():return datetime.datetime.now(datetime.timezone.utc).isoformat()
def update(expected,d):
    require(read_safe(record)==expected)
    payload=(json.dumps(d,sort_keys=True,separators=(",",":"))+"\n").encode()
    fd,name=tempfile.mkstemp(prefix=".transition-rollback-",dir=state)
    try:
        with os.fdopen(fd,"wb") as f:f.write(payload);f.flush();os.fsync(f.fileno())
        require(read_safe(record)==expected)
        os.replace(name,record)
        fd=os.open(state,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
        try:os.fsync(fd)
        finally:os.close(fd)
        require(read_safe(record)==payload);return payload
    finally:
        if os.path.lexists(name):os.unlink(name)
def proc(pid):
    require(type(pid) is int and pid>1)
    p=Path("/proc")/str(pid)
    require(p.stat().st_uid==uid)
    fields=(p/"stat").read_text().rsplit(")",1)[1].split()
    require(fields[19].isdigit())
    return p,fields[19],fields[0]
def matches(pid,start):
    try:
        _,actual,status=proc(pid)
        return actual==start and status!="Z"
    except (OSError,ValueError):return False
def check_current():
    s=current.lstat()
    require(stat.S_ISLNK(s.st_mode) and s.st_uid==uid and os.readlink(current)==str(target) and current.resolve(strict=True)==target)
def check_daemon():
    require(int(read_safe(pmhome/"pm2.pid",False,128).strip())==daemon_pid)
    p,t,status=proc(daemon_pid)
    require(t==daemon_start and status!="Z" and b"God Daemon" in (p/"cmdline").read_bytes() and b"PM2" in (p/"cmdline").read_bytes())
    s=(pmhome/"rpc.sock").lstat()
    require(stat.S_ISSOCK(s.st_mode) and s.st_uid==uid and (s.st_dev,s.st_ino)==rpc_id)
def cli(*args,limit=30):
    check_daemon()
    r=subprocess.run([pm2,*args],env=clean,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=limit,check=True)
    check_daemon();require(len(r.stdout)<=4*1024*1024 and len(r.stderr)<=4*1024*1024)
    return r.stdout
def inventory():
    a=strict(cli("jlist",limit=10));require(isinstance(a,list))
    require(all(type(x["pm_id"]) is int and x["pm_id"]>=0 and isinstance(x["name"],str) for x in a))
    require(len({x["pm_id"] for x in a})==len(a))
    return a
def others(a):return sorted((x["pm_id"],x["name"],x["pid"]) for x in a if x["name"]!=appname)
def find(a):
    found=[x for x in a if x["name"]==appname]
    require(len(found)==1)
    return found[0]
def paths(m,base):
    require(m["pm_cwd"] in (str(base),str(current)) and m["pm_exec_path"] in (str(base/"dist/server.js"),str(current/"dist/server.js")))
def validate_config():
    raw=read_safe(config)
    # The already prepared, private ecosystem module is loaded by the actual Node runtime.
    js=r"""
const c=require(process.argv[1]);const a=c.apps;
if(!Array.isArray(a)||a.length!==1)process.exit(1);
const x=a[0],root=process.argv[2],node=process.argv[3];
const empty=v=>v===undefined||v===""||(Array.isArray(v)&&v.length===0);
const args=x.node_args??x.interpreter_args??[];
const safeArgs=Array.isArray(args)?args:typeof args==="string"?args.trim().split(/\s+/).filter(Boolean):null;
if(x.name!=="hobbystamp-backend"||x.cwd!==root+"/current"||x.script!==root+"/current/dist/server.js"||x.interpreter!==node||
   !["fork","fork_mode"].includes(x.exec_mode)||x.instances!==1||x.watch!==false||x.kill_timeout!==15000||
   x.shutdown_with_message===true||x.wait_ready===true||x.autostart===false||!empty(x.args)||
   !safeArgs||!safeArgs.every(v=>typeof v==="string"&&/^(?:--enable-source-maps|--max[-_]old[-_]space[-_]size=[1-9][0-9]{1,3})$/.test(v))||
   !x.env||Object.keys(x.env).length!==1||x.env.NODE_ENV!=="production"||
   Object.keys(x).some(k=>k.startsWith("env_")))process.exit(1);
process.stdout.write("PASS");
"""
    r=subprocess.run([node,"-e",js,str(config),str(root),node],env=clean,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=10,check=True)
    require(r.stdout==b"PASS" and read_safe(config)==raw)
    return raw
def owns_listener(app):
    owned=set()
    for fd in (app/"fd").iterdir():
        try:
            s=os.readlink(fd)
            if s.startswith("socket:[") and s.endswith("]"):owned.add(s[8:-1])
        except FileNotFoundError:pass
    listeners=[]
    for name in ("tcp","tcp6"):
        table=Path("/proc/net")/name
        if not table.exists():continue
        for line in table.read_text().splitlines()[1:]:
            fields=line.split()
            if len(fields)>=10 and int(fields[1].split(":")[1],16)==PORT and fields[3]=="0A":
                listeners.append((fields[1].split(":")[0],fields[9]))
    allowed={"00000000","0100007F","0"*32,"0000000000000000FFFF00000100007F","0000000000000000FFFF000000000000"}
    return bool(listeners) and all(addr in allowed and inode in owned for addr,inode in listeners)
class ProbeError(Exception):pass
def expired(signum,frame):raise TimeoutError("probe_deadline")
signal.signal(signal.SIGALRM,expired)
def probe(path,expected,deadline):
    budget=min(REQUEST_SECONDS,deadline-time.monotonic())
    if budget<=0:raise ProbeError("DEADLINE")
    conn=http.client.HTTPConnection("127.0.0.1",PORT,timeout=budget)
    signal.setitimer(signal.ITIMER_REAL,budget)
    try:
        conn.request("GET",path,headers={"Accept":"application/json","Connection":"close"})
        res=conn.getresponse()
        if res.status!=200:raise ProbeError("HTTP_STATUS")
        cache=res.headers.get_all("Cache-Control") or []
        content=res.headers.get_all("Content-Type") or []
        if len(cache)!=1 or cache[0].strip().lower()!="no-store":raise ProbeError("CACHE_CONTROL")
        if len(content)!=1 or content[0].split(";",1)[0].strip().lower()!="application/json":raise ProbeError("CONTENT_TYPE")
        lengths=res.headers.get_all("Content-Length") or []
        transfers=res.headers.get_all("Transfer-Encoding") or []
        if len(lengths)!=1 or transfers or not lengths[0].isascii() or not lengths[0].isdigit() or len(lengths[0])>4:
            raise ProbeError("CONTENT_LENGTH")
        size=int(lengths[0])
        if size>4096:raise ProbeError("BODY_LIMIT")
        body=res.read(4097)
        if len(body)!=size:raise ProbeError("BODY_LENGTH")
        try:result=strict(body)
        except (ValueError,UnicodeError):raise ProbeError("INVALID_JSON")
        if result!={"status":expected}:raise ProbeError("BODY_STATUS")
    except ProbeError:raise
    except (OSError,http.client.HTTPException):raise ProbeError("CONNECTION_OR_TIMEOUT")
    finally:
        signal.setitimer(signal.ITIMER_REAL,0);conn.close()

def directory(p,private=True):
    s=p.lstat()
    require(stat.S_ISDIR(s.st_mode) and p.resolve(strict=True)==p and s.st_uid==uid
            and (stat.S_IMODE(s.st_mode)==0o700 if private else not(s.st_mode&0o022)))
def file_digest(p,private=True,limit=200*1024*1024):
    require(p.resolve(strict=True)==p)
    with os.fdopen(os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK),"rb") as f:
        s=os.fstat(f.fileno())
        require(stat.S_ISREG(s.st_mode) and s.st_uid==uid and s.st_nlink==1
                and (stat.S_IMODE(s.st_mode)==0o600 if private else not(s.st_mode&0o022))
                and 0<=s.st_size<=limit)
        h=hashlib.sha256();size=0
        while True:
            b=f.read(1024*1024)
            if not b:break
            size+=len(b);require(size<=limit);h.update(b)
        a=os.fstat(f.fileno())
        require(size==s.st_size and (a.st_size,a.st_mtime_ns,a.st_ctime_ns)==(s.st_size,s.st_mtime_ns,s.st_ctime_ns))
        return h.hexdigest(),size
def link_to(p):
    s=current.lstat()
    require(stat.S_ISLNK(s.st_mode) and s.st_uid==uid and current.resolve(strict=True)==p)
    text=os.readlink(current)
    require(text==str(p) or (p.parent==releases and text=="releases/"+p.name))
    return (text,s.st_dev,s.st_ino)
def verify_release(data,p):
    directory(p)
    require(data["path"]==str(p))
    if data["kind"]=="initial":
        require(p==legacy and data["release_id"] is None)
        directory(legacy.parent)
        for name,key,expected in (
            ("dist/server.js","entrypoint_sha256","9774eb20171c6c4e3bbc57a52efa98ca82c5256921c1ebfe3decb95eec5e57f8"),
            ("package-lock.json","lockfile_sha256","7eccbd495c6b02112cb2caa18b4873481a03be8a72075741dfde94ba35e308d8")):
            require(data[key]==expected and file_digest(p/name,False)[0]==expected)
        read_safe(p/".env")
        read_safe(p/"package.json",False,16*1024*1024)
    else:
        require(data["kind"]=="managed" and p.parent==releases and data["release_id"]==p.name
                and re.fullmatch(r"[0-9a-f]{12}-[1-9][0-9]{0,19}-[1-9][0-9]{0,19}",p.name))
        raw=read_safe(p/"release-manifest.json",True,16*1024*1024);m=strict(raw)
        commit=m["commitSha"]
        require(sha(raw)==data["manifest_sha256"] and type(m["schemaVersion"]) is int and m["schemaVersion"]==1
                and re.fullmatch(r"[0-9a-f]{40}",commit) and commit==data["commit_sha"] and m["releaseId"]==p.name
                and p.name==f"{commit[:12]}-{m['runId']}-{m['runAttempt']}")
        require(isinstance(m["files"],list) and 0<len(m["files"])<=10000)
        entries={};total=0
        for e in m["files"]:
            name=e["path"];parts=PurePosixPath(name).parts
            require(isinstance(name,str) and name and "/"!=name[0] and "\\" not in name and
                    all(re.fullmatch(r"[A-Za-z0-9_.-]+",part) and part not in (".","..") for part in parts)
                    and "/".join(parts)==name and name not in entries
                    and (name in ("package.json","package-lock.json") or name.startswith("dist/")))
            require(type(e["size"]) is int and 0<=e["size"]<=200*1024*1024 and re.fullmatch(r"[0-9a-f]{64}",e["sha256"]))
            total+=e["size"];require(total<=200*1024*1024)
            require(file_digest(p/name,True)==(e["sha256"],e["size"]))
            entries[name]=e
        require(entries["dist/server.js"]["sha256"]==data["entrypoint_sha256"]
                and entries["package-lock.json"]["sha256"]==data["lockfile_sha256"]==m["lockfileSha256"]
                and "package.json" in entries)
        env=p/".env";shared=root/"shared"/".env"
        require(env.is_symlink() and env.lstat().st_uid==uid and os.readlink(env)==str(shared) and env.resolve(strict=True)==shared)
        read_safe(shared)
    directory(p/"node_modules",False)
def verify_previous_runtime(p):
    # Dependency availability and TLS configuration are checked without starting the application or connecting to RDS.
    js=r"""
const fs=require("node:fs"),path=require("node:path"),tls=require("node:tls"),{X509Certificate}=require("node:crypto");
const [base,home]=process.argv.slice(1);
const check=x=>{if(!x)process.exit(1)};
const pkg=JSON.parse(fs.readFileSync(path.join(base,"package.json"),"utf8"));
const modules=path.join(base,"node_modules");
for(const dep of Object.keys(pkg.dependencies||{})){
  const resolved=fs.realpathSync(require.resolve(dep,{paths:[base]}));
  check(resolved.startsWith(modules+path.sep));
}
const dotenv=require(require.resolve("dotenv",{paths:[base]}));
const v=dotenv.parse(fs.readFileSync(path.join(base,".env")));
for(const k of ["DB_HOST","DB_PORT","DB_USERNAME","DB_PASSWORD","DB_DATABASE","DB_SSL_CA_PATH","JWT_SECRET","JWT_ISSUER","JWT_AUDIENCE","FRONTEND_URL"])check(typeof v[k]==="string"&&v[k].trim().length>0);
check(!v.NODE_ENV||v.NODE_ENV==="production");
check(/^[A-Za-z0-9.-]+\.ap-northeast-2\.rds\.amazonaws\.com$/.test(v.DB_HOST)&&v.DB_PORT==="3306"&&v.DB_DATABASE==="hobbystamp");
check(!Object.keys(v).some(k=>/^(?:NODE_OPTIONS|NODE_PATH|PATH|LD_PRELOAD|LD_LIBRARY_PATH|NODE_TLS_REJECT_UNAUTHORIZED|DOTENV_CONFIG_.*|AWS_.*|NPM_CONFIG_.*)$/i.test(k)));
const ca=fs.realpathSync(path.resolve(base,v.DB_SSL_CA_PATH.trim()));
const anchors=[home,"/etc/pki","/etc/ssl","/usr/share/ca-certificates"];
const anchor=anchors.find(x=>ca.startsWith(x+path.sep));check(anchor);
for(let p=path.dirname(ca);p===anchor||p.startsWith(anchor+path.sep);p=path.dirname(p)){
  const s=fs.lstatSync(p);check(s.isDirectory()&&(s.uid===0||s.uid===process.getuid())&&!(s.mode&0o022));
  if(p===anchor)break;
}
const fd=fs.openSync(ca,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
let pem;
try{const s=fs.fstatSync(fd);check(s.isFile()&&s.size>0&&s.size<=1048576&&(s.uid===0||s.uid===process.getuid())&&!(s.mode&0o022));pem=fs.readFileSync(fd);check(pem.length===s.size);}finally{fs.closeSync(fd)}
const certs=pem.toString("ascii").match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g)||[];
check(certs.length>0&&certs.length<=256&&!/PRIVATE KEY/.test(pem.toString("ascii")));
check(certs.map(c=>new X509Certificate(c)).some(c=>c.ca&&Date.parse(c.validFrom)<=Date.now()&&Date.parse(c.validTo)>Date.now()));
tls.createSecureContext({ca:pem,minVersion:"TLSv1.2"});
process.stdout.write("PASS");
"""
    r=subprocess.run([node,"-e",js,str(p),str(home)],cwd=p,env=clean,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=15,check=True)
    require(r.stdout==b"PASS")
def check_running(app,base,allow_legacy=False):
    m=app["pm2_env"]
    require(m["status"]=="online" and m["exec_mode"]=="fork_mode" and (allow_legacy or m["kill_timeout"]==15000))
    paths(m,base);p,start,status=proc(app["pid"])
    require(status!="Z" and (p/"cwd").resolve(strict=True)==base and (p/"exe").resolve(strict=True)==Path(node).resolve(strict=True))
    return p,start
def safe_new_environment(p):
    pairs=[v.split(b"=",1) for v in (p/"environ").read_bytes().split(b"\0") if b"=" in v]
    require([v for k,v in pairs if k==b"NODE_ENV"]==[b"production"])
    require(not any(k.startswith((b"DB_",b"JWT_",b"AWS_",b"DOTENV_CONFIG_")) or k in (b"NODE_OPTIONS",b"NODE_PATH",b"NODE_TLS_REJECT_UNAUTHORIZED",b"LD_PRELOAD",b"LD_LIBRARY_PATH") for k,v in pairs))
def sync_root():
    fd=os.open(root,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try:os.fsync(fd)
    finally:os.close(fd)
def switch_link(before,source,destination,raw):
    temp=root/(".current-rollback-"+secrets.token_hex(16))
    try:
        os.symlink(str(destination),temp)
        require(temp.resolve(strict=True)==destination and link_to(source)==before and read_safe(record)==raw)
        check_daemon()
        os.replace(temp,current);sync_root()
        require(os.readlink(current)==str(destination) and current.resolve(strict=True)==destination)
    finally:
        if temp.is_symlink() and os.readlink(temp)==str(destination):temp.unlink()
try:
    require(uid==1000 and kind in ("manual","automatic"))
    for directory_path in (home,root,state,releases,root/"shared"):directory(directory_path)
    directory(pmhome,False)
    raw=read_safe(record);d=strict(raw);phase=d["phase"]
    require(type(d["schema_version"]) is int and d["schema_version"]==1)
    target=Path(d["target"]["path"]);previous=Path(d["previous"]["path"])
    require(target.parent==releases and target!=previous and d["target"]["kind"]=="managed")
    require(re.fullmatch(r"[0-9a-f]{64}",d["target"]["archive_sha256"]))
    require("rollback" not in d)
    if automatic:
        require(failure_rc in ("14","15","70") and failure_stage in ("current_switch","pm2_switch","health_check","internal_error","interrupted"))
        require(d["target"]["release_id"]==rid and d["target"]["commit_sha"]==commit
                and d["target"]["archive_sha256"]==archive and target==releases/rid)
        # No rollback after the candidate has already been verified healthy.
        if phase=="HEALTH_VERIFIED" and d["health"]["result"]=="PASS" and d["health"]["consecutive_passes"]>=2:
            link_to(target);sys.exit(4)
        require(phase in ("PREPARED","SWITCH_INTENT","LINK_SWITCHED","PM2_SWITCH_INTENT","PM2_PREVIOUS_REMOVED","PM2_STARTED","HEALTH_FAILED"))
        if phase in ("PREPARED","SWITCH_INTENT") and current.is_symlink() and current.resolve(strict=True)==previous:
            require(link_to(previous)[0]==d["previous_link"])
            p=d["process"];q,t,status=proc(p["pid"])
            require(t==p["start_ticks"] and status!="Z" and (q/"cwd").resolve(strict=True)==previous
                    and (q/"exe").resolve(strict=True)==Path(node).resolve(strict=True))
            sys.exit(4)
        require(phase!="PREPARED" and schema_safe=="1")
    else:
        require(phase=="HEALTH_VERIFIED" and d["health"]["result"]=="PASS" and d["health"]["consecutive_passes"]>=2)
    require(sha(read_safe(initial))==d["initial_rollback_sha256"])
    verify_release(d["previous"],previous);verify_release(d["target"],target)
    before=link_to(target)
    require(d["previous_link"]==str(previous) or (previous.parent==releases and d["previous_link"]=="releases/"+previous.name))
    daemon_pid=int(read_safe(pmhome/"pm2.pid",False,128).strip());_,daemon_start,_=proc(daemon_pid)
    s=(pmhome/"rpc.sock").lstat();rpc_id=(s.st_dev,s.st_ino);check_daemon()
    clean={"PATH":os.environ["PATH"],"HOME":str(home),"LC_ALL":"C","PM2_HOME":str(pmhome),"NODE_ENV":"production"}
    if automatic:
        p=d["process"]
        require(p["name"]==appname and p["status"]=="online" and p["daemon_pid"]==daemon_pid and p["daemon_start_ticks"]==daemon_start)
        if phase not in ("SWITCH_INTENT","LINK_SWITCHED"):require(sha(read_safe(config))==d["pm2_config_sha256"])
    else:require(sha(read_safe(config))==d["pm2_config_sha256"])
    # Before the PM2 intent there is no recorded config digest. Link-only
    # recovery does not execute that module; it merely preserves its bytes.
    conf=read_safe(config) if automatic and phase in ("SWITCH_INTENT","LINK_SWITCHED") else validate_config()
    if "pm2_config_sha256" in d:require(sha(conf)==d["pm2_config_sha256"])
    apps=inventory();other=others(apps);found=[a for a in apps if a["name"]==appname]
    require(len(found)<=1)
    old=found[0] if found else None
    action="replace"
    def confirmed_gone(pid,ticks):
        require(type(pid) is int and pid>1 and isinstance(ticks,str) and ticks.isdigit())
        try:
            q,t,status=proc(pid)
            return t==ticks and status=="Z"
        except FileNotFoundError:return True
    if automatic:
        if phase in ("SWITCH_INTENT","LINK_SWITCHED","PM2_SWITCH_INTENT") and old is not None:
            require(old["pid"]==p["pid"])
            oldproc,start=check_running(old,previous,allow_legacy=d["previous"]["kind"]=="initial")
            require(start==p["start_ticks"] and ("previous_pm2_id" not in d or old["pm_id"]==d["previous_pm2_id"]))
            action="retain"
        elif phase in ("PM2_SWITCH_INTENT","PM2_PREVIOUS_REMOVED") and old is None:
            require(confirmed_gone(p["pid"],p["start_ticks"]))
            start=None;action="start"
        elif phase in ("PM2_STARTED","HEALTH_FAILED") and old is not None:
            n=d["new_process"]
            require(n["name"]==appname and n["status"]=="online" and n["daemon_pid"]==daemon_pid and n["daemon_start_ticks"]==daemon_start
                    and old["pid"]==n["pid"] and old["pm_id"]==n["pm2_id"])
            oldproc,start=check_running(old,target);require(start==n["start_ticks"] and confirmed_gone(p["pid"],p["start_ticks"]))
            safe_new_environment(oldproc)
        else:
            # Unrecorded app, restarted PID or partially removed process: no guessing.
            raise ValueError("ambiguous_process_state")
    else:
        require(old is not None);oldproc,start=check_running(old,target)
    verify_previous_runtime(previous)
    require(read_safe(config)==conf and link_to(target)==before)
    check_daemon();latest=inventory();require(others(latest)==other)
    if old is None:
        require(not any(x["name"]==appname for x in latest) and confirmed_gone(p["pid"],p["start_ticks"]))
    else:
        same=find(latest)
        require(same["pm_id"]==old["pm_id"] and same["pid"]==old["pid"] and matches(old["pid"],start))
        require(check_running(same,previous if action=="retain" else target,allow_legacy=action=="retain" and d["previous"]["kind"]=="initial")[1]==start)
    d["rollback"]={"requested_at":now(),"from":str(target),"to":str(previous),"old_pid":old["pid"] if old else None,"old_start_ticks":start,
                   "old_pm2_id":old["pm_id"] if old else None,"daemon_pid":daemon_pid,"daemon_start_ticks":daemon_start,
                   "kind":kind,"action":action}
    if automatic:d["rollback"].update(original_failure_code=int(failure_rc),original_failure_stage=failure_stage)
    d["phase"]="ROLLBACK_INTENT";intent_written=True;raw=update(raw,d)
    switch_link(before,target,previous,raw)
    d["phase"]="ROLLBACK_LINK_SWITCHED";raw=update(raw,d)
    require(read_safe(config)==conf);link_to(previous)
    if action=="replace":
        require(matches(old["pid"],start))
        d["phase"]="ROLLBACK_PM2_REMOVE_INTENT";raw=update(raw,d)
        cli("delete",str(old["pm_id"]),limit=75)
        a=inventory()
        require(not any(x["name"]==appname for x in a) and others(a)==other and not matches(old["pid"],start))
        d["phase"]="ROLLBACK_PROCESS_REMOVED";raw=update(raw,d)
    if action=="retain":
        new=find(inventory());require(new["pid"]==old["pid"] and new["pm_id"]==old["pm_id"])
        p,nt=check_running(new,previous,allow_legacy=d["previous"]["kind"]=="initial");require(nt==start)
    else:
        require(read_safe(config)==conf);link_to(previous)
        a=inventory();require(others(a)==other and not any(x["name"]==appname for x in a))
        d["phase"]="ROLLBACK_PM2_START_INTENT";raw=update(raw,d)
        cli("start",str(config),"--only",appname,limit=35)
        deadline=time.monotonic()+25
        while True:
            a=inventory();require(others(a)==other);new=find(a);m=new["pm2_env"]
            if m["status"]=="online":break
            require(m["status"] in ("launching","waiting restart") and time.monotonic()<deadline)
            time.sleep(1)
        p,nt=check_running(new,previous);require(old is None or new["pid"]!=old["pid"]);safe_new_environment(p)
    check_daemon();link_to(previous);require(read_safe(config)==conf)
    d["rollback"]["new_process"]={"name":appname,"pm2_id":new["pm_id"],"pid":new["pid"],"start_ticks":nt,
                                     "daemon_pid":daemon_pid,"daemon_start_ticks":daemon_start,"status":"online"}
    d["phase"]="ROLLBACK_PM2_STARTED";raw=update(raw,d)
    started=time.monotonic();deadline=started+TOTAL_SECONDS;attempts=0;consecutive=0;reason="DEADLINE"
    def identity():
        check_daemon();link_to(previous);require(read_safe(record)==raw and read_safe(config)==conf)
        q,t,status=proc(new["pid"])
        require(t==nt and status!="Z" and (q/"cwd").resolve(strict=True)==previous and (q/"exe").resolve(strict=True)==Path(node).resolve(strict=True))
        return q
    while time.monotonic()<deadline:
        attempts+=1
        try:
            if not owns_listener(identity()):raise ProbeError("LISTENER_NOT_READY")
            probe("/health","ok",deadline);probe("/ready","ready",deadline)
            if not owns_listener(identity()):raise ProbeError("LISTENER_CHANGED")
            consecutive+=1
            if consecutive>=CONSECUTIVE_REQUIRED:break
        except ProbeError as e:
            consecutive=0
            if str(e)!="DEADLINE" or reason=="DEADLINE":reason=str(e)
        except (ValueError,OSError):
            consecutive=0;reason="PROCESS_IDENTITY_CHANGED";break
        remaining=deadline-time.monotonic()
        if remaining<=0:break
        time.sleep(min(RETRY_SECONDS,remaining))
    passed=consecutive>=CONSECUTIVE_REQUIRED and time.monotonic()<=deadline
    if passed:
        require(owns_listener(identity()));a=inventory();require(others(a)==other and find(a)["pid"]==new["pid"])
    d["rollback"]["health"]={"attempts":attempts,"consecutive_passes":consecutive,"elapsed_ms":int((time.monotonic()-started)*1000),
                             "result":"PASS" if passed else "FAIL","reason":"NONE" if passed else reason,"verified_at":now()}
    d["phase"]="ROLLBACK_VERIFIED" if passed else "ROLLBACK_HEALTH_FAILED"
    if passed:d["active_release"]=d["previous"]
    update(raw,d)
    if not passed:sys.exit(1)
except Exception:sys.exit(1 if intent_written or not automatic else 5)
ROLLBACK_PY
    ) >/dev/null 2>&1
}

report_recovery_success() {
    rollback_status=SUCCESS
    printf 'Previous release rollback: PASS\n'
    printf 'Rollback process identity: PASS\n'
    printf 'Rollback health and readiness: PASS\n'
    printf 'Transition state: ROLLBACK_VERIFIED\n'
}

rollback_previous_release() {
    stage_begin manual_rollback
    failed_stage=manual_rollback
    rollback_status=NOT_ATTEMPTED
    [[ "$mode" == rollback && "$lock_held" == 1 ]] || fail 20 manual_rollback
    (( EUID == 1000 )) || fail 20 manual_rollback
    [[ "$(id -un)" == "$EXPECTED_USER" ]] || fail 20 manual_rollback
    rollback_status=FAILED
    if ! run_release_rollback manual 20 manual_rollback; then
        fail 20 manual_rollback
    fi
    report_recovery_success
}

recover_failed_deployment() {
    local original_rc=$1 original_stage=$2 recovery_rc
    rollback_status=NOT_ATTEMPTED
    [[ "$mode" == deploy && "$lock_held" == 1 && "$transition_ready" == 1 && "$activation_attempted" == 1 && "$automatic_recovery_started" == 0 ]] || return 1
    automatic_recovery_started=1
    if run_release_rollback automatic "$original_rc" "$original_stage"; then
        report_recovery_success
        return 0
    else
        recovery_rc=$?
    fi
    case "$recovery_rc" in
        4) rollback_status=NOT_REQUIRED; printf 'Automatic rollback: NOT REQUIRED\n'; return 0 ;;
        5) printf 'Automatic rollback: SAFETY REJECTION; operator intervention required\n' ;;
        *) rollback_status=FAILED; printf 'Automatic rollback: FAILED; operator intervention required\n' ;;
    esac
    return 1
}

prune_old_releases() {
    [[ "$mode" == deploy && "$lock_held" == 1 && "$transition_ready" == 1 && "$health_ready" == 1 && "$rollback_status" == NOT_REQUIRED ]] || return 1
    (( EUID == 1000 )) || return 1
    [[ "$(id -un)" == "$EXPECTED_USER" && -n "$lock_fd" ]] || return 1
    (
        # Child verifies the parent lock identity; do not inherit the descriptor.
        exec {lock_fd}>&-
        exec env -i PATH="$PATH" HOME="$deployment_home" LC_ALL=C \
            timeout --kill-after=5s 240s python3 -I -B - "$deployment_root" "$deployment_home" "$release_id" "$commit_sha" "$archive_sha256" "$NODE_EXECUTABLE" "$$" "$lock_fd" <<'RETENTION_PY'
import ctypes,datetime,fcntl,hashlib,json,os,re,secrets,stat,sys
from pathlib import Path,PurePosixPath
root,home=map(Path,sys.argv[1:3])
rid,commit,archive,node,parent,lockfd=sys.argv[3:]
state=root/"state";releases=root/"releases";current=root/"current"
record=state/"transition.json";initial=state/"initial-rollback.json";history=state/"release-history"
legacy=home/".hobbystamp-200-8._b1in3zq"/"backend"
uid=os.geteuid();MAX_ENTRIES=250000;MAX_DEPTH=64;MAX_HISTORY=2000
def require(ok):
    if not ok:raise ValueError("retention_rejected")
def strict(data):
    def pairs(xs):
        obj={}
        for k,v in xs:
            require(k not in obj);obj[k]=v
        return obj
    return json.loads(data,object_pairs_hook=pairs)
def sha(b):return hashlib.sha256(b).hexdigest()
def ident(s):return (s.st_dev,s.st_ino,s.st_uid,s.st_mode)
def sig(s):return ident(s)+(s.st_nlink,s.st_size,s.st_mtime_ns,s.st_ctime_ns)
def directory(p,private=True):
    s=p.lstat()
    require(p.resolve(strict=True)==p and stat.S_ISDIR(s.st_mode) and s.st_uid==uid
            and (stat.S_IMODE(s.st_mode)==0o700 if private else not(s.st_mode&0o022)))
    return s
def read_safe(p,limit=1024*1024,private=True,allow_empty=False):
    require(p.resolve(strict=True)==p)
    with os.fdopen(os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK),"rb") as f:
        s=os.fstat(f.fileno())
        require(stat.S_ISREG(s.st_mode) and s.st_uid==uid and s.st_nlink==1
                and (stat.S_IMODE(s.st_mode)==0o600 if private else not(s.st_mode&0o022))
                and (0 if allow_empty else 1)<=s.st_size<=limit)
        raw=f.read(limit+1)
        require(len(raw)==s.st_size and sig(os.fstat(f.fileno()))==sig(s))
        return raw
def file_digest(p,private=True,limit=200*1024*1024):
    require(p.resolve(strict=True)==p)
    with os.fdopen(os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK),"rb") as f:
        s=os.fstat(f.fileno())
        require(stat.S_ISREG(s.st_mode) and s.st_uid==uid and s.st_nlink==1
                and (stat.S_IMODE(s.st_mode)==0o600 if private else not(s.st_mode&0o022)) and 0<=s.st_size<=limit)
        h=hashlib.sha256();size=0
        while True:
            chunk=f.read(1024*1024)
            if not chunk:break
            size+=len(chunk);require(size<=limit);h.update(chunk)
        require(size==s.st_size and sig(os.fstat(f.fileno()))==sig(s))
        return h.hexdigest(),size
RID = re.compile(r"[0-9a-f]{12}-[1-9][0-9]{0,19}-[1-9][0-9]{0,19}")
HEX = re.compile(r"[0-9a-f]{64}")
def release_ref(data):
    require(isinstance(data,dict))
    p=Path(data["path"])
    require(str(p)==data["path"] and isinstance(data["entrypoint_sha256"],str) and HEX.fullmatch(data["entrypoint_sha256"])
            and isinstance(data["lockfile_sha256"],str) and HEX.fullmatch(data["lockfile_sha256"]))
    if data["kind"]=="initial":
        require(p==legacy and data["release_id"] is None)
    else:
        require(data["kind"]=="managed" and p.parent==releases and RID.fullmatch(p.name) and data["release_id"]==p.name
                and re.fullmatch(r"[0-9a-f]{40}",data["commit_sha"]) and p.name.startswith(data["commit_sha"][:12]+"-")
                and HEX.fullmatch(data["manifest_sha256"]))
    return p

def same_ref(a,b):
    keys=("kind","path","release_id","entrypoint_sha256","lockfile_sha256","commit_sha","manifest_sha256")
    return all(a.get(k)==b.get(k) for k in keys)

def stamp(value):
    require(isinstance(value,str))
    t=datetime.datetime.fromisoformat(value)
    require(t.utcoffset()==datetime.timedelta(0))
    return t

def terminal(d,initial_sha):
    require(isinstance(d,dict) and type(d["schema_version"]) is int and d["schema_version"]==1
            and d["initial_rollback_sha256"]==initial_sha)
    old,new=d["previous"],d["target"]
    a,b=release_ref(old),release_ref(new)
    require(a!=b and new["kind"]=="managed" and HEX.fullmatch(new["archive_sha256"]))
    require(d["previous_link"]==str(a) or (a.parent==releases and d["previous_link"]=="releases/"+a.name))
    if d["phase"]=="HEALTH_VERIFIED":
        require("rollback" not in d)
        active=new;health=d["health"];p=d["new_process"]
    else:
        require(d["phase"]=="ROLLBACK_VERIFIED")
        r=d["rollback"]
        require(r["from"]==str(b) and r["to"]==str(a) and same_ref(d["active_release"],old))
        active=old;health=r["health"];p=r["new_process"]
    require(health["result"]=="PASS" and type(health["consecutive_passes"]) is int and health["consecutive_passes"]>=2)
    verified=stamp(health["verified_at"])
    require(verified>=stamp(d["created_at"]))
    require(p["name"]=="hobbystamp-backend" and p["status"]=="online"
            and type(p["pid"]) is int and p["pid"]>1 and isinstance(p["start_ticks"],str) and p["start_ticks"].isdigit()
            and type(p["daemon_pid"]) is int and p["daemon_pid"]>1 and isinstance(p["daemon_start_ticks"],str) and p["daemon_start_ticks"].isdigit())
    return active,p,verified

def sync_dir(path):
    fd=os.open(path,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try:os.fsync(fd)
    finally:os.close(fd)
def mnt(fd):
    lines=Path("/proc/self/fdinfo") .joinpath(str(fd)).read_text().splitlines()
    items=[l.split()[1] for l in lines if l.startswith("mnt_id:")]
    require(len(items)==1 and items[0].isdigit())
    return items[0]
def check_lock():
    p=state/"deploy.lock";s=p.lstat()
    require(stat.S_ISREG(s.st_mode) and s.st_uid==uid and s.st_nlink==1 and stat.S_IMODE(s.st_mode)==0o600)
    require(ident(Path("/proc") .joinpath(parent,"fd",lockfd).stat())==ident(s))
    fd=os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    try:
        require(ident(os.fstat(fd))==ident(s))
        try:fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError:return
        raise ValueError("lock_not_held")
    finally:os.close(fd)
def current_link(expected):
    s=current.lstat()
    require(stat.S_ISLNK(s.st_mode) and s.st_uid==uid and current.resolve(strict=True)==expected)
    raw=os.readlink(current)
    require(raw==str(expected) or (expected.parent==releases and raw=="releases/"+expected.name))
    return (sig(s),raw)
def live_process(pid,ticks):
    p=Path("/proc")/str(pid);require(p.stat().st_uid==uid)
    f=(p/"stat").read_text().rsplit(")",1)[1].split()
    require(f[19]==ticks and f[0]!="Z")
    return p
def live_identity(p,active):
    app=live_process(p["pid"],p["start_ticks"])
    require((app/"cwd").resolve(strict=True)==active and (app/"exe").resolve(strict=True)==Path(node).resolve(strict=True))
    pmhome=home/".pm2";directory(pmhome,False)
    require(int(read_safe(pmhome/"pm2.pid",128,False).strip())==p["daemon_pid"])
    daemon=live_process(p["daemon_pid"],p["daemon_start_ticks"])
    require(b"PM2" in (daemon/"cmdline").read_bytes() and b"God Daemon" in (daemon/"cmdline").read_bytes())
    s=(pmhome/"rpc.sock").lstat();require(stat.S_ISSOCK(s.st_mode) and s.st_uid==uid)
    return (sig(s),p["pid"],p["start_ticks"])
def verify_ref(data):
    p=release_ref(data);directory(p)
    if data["kind"]=="initial":
        directory(legacy.parent)
        require(data["entrypoint_sha256"]=="9774eb20171c6c4e3bbc57a52efa98ca82c5256921c1ebfe3decb95eec5e57f8"
                and data["lockfile_sha256"]=="7eccbd495c6b02112cb2caa18b4873481a03be8a72075741dfde94ba35e308d8"
                and file_digest(p/"dist/server.js",False)[0]==data["entrypoint_sha256"]
                and file_digest(p/"package-lock.json",False)[0]==data["lockfile_sha256"])
        s=(p/".env").lstat();require(stat.S_ISREG(s.st_mode) and s.st_uid==uid and s.st_nlink==1 and stat.S_IMODE(s.st_mode)==0o600)
        return
    raw=read_safe(p/"release-manifest.json",16*1024*1024);m=strict(raw)
    require(sha(raw)==data["manifest_sha256"] and type(m["schemaVersion"]) is int and m["schemaVersion"]==1
            and m["releaseId"]==p.name and m["commitSha"]==data["commit_sha"]
            and p.name==f"{m['commitSha'][:12]}-{m['runId']}-{m['runAttempt']}")
    entries={};total=0
    require(isinstance(m["files"],list) and 0<len(m["files"])<=10000)
    for e in m["files"]:
        name=e["path"];parts=PurePosixPath(name).parts
        require(isinstance(name,str) and name and not name.startswith("/") and "\\" not in name
                and all(re.fullmatch(r"[A-Za-z0-9_.-]+",part) and part not in (".","..") for part in parts)
                and "/".join(parts)==name and name not in entries
                and (name in ("package.json","package-lock.json") or name.startswith("dist/")))
        require(type(e["size"]) is int and 0<=e["size"]<=200*1024*1024 and HEX.fullmatch(e["sha256"]))
        total+=e["size"];require(total<=200*1024*1024)
        require(file_digest(p/name)==(e["sha256"],e["size"]));entries[name]=e
    require(entries["dist/server.js"]["sha256"]==data["entrypoint_sha256"]
            and entries["package-lock.json"]["sha256"]==data["lockfile_sha256"]==m["lockfileSha256"] and "package.json" in entries)
    env=p/".env";shared=root/"shared"/".env"
    require(env.is_symlink() and env.lstat().st_uid==uid and os.readlink(env)==str(shared) and env.resolve(strict=True)==shared)
    s=shared.lstat();require(stat.S_ISREG(s.st_mode) and s.st_uid==uid and s.st_nlink==1 and stat.S_IMODE(s.st_mode)==0o600)
    directory(p/"node_modules",False)
def beneath(value,path):
    return value==str(path) or value.startswith(str(path)+"/")
def process_not_using(path):
    # Private releases are owned by this UID. Reject a same-user live cwd,
    # executable or open descriptor in a deletion candidate.
    for p in Path("/proc").iterdir():
        if not p.name.isdigit() or p.name==str(os.getpid()):continue
        try:
            if p.stat().st_uid!=uid:continue
            for n in ("cwd","exe"):
                try:
                    value=os.readlink(p/n)
                    require(not beneath(value.removesuffix(" (deleted)"),path))
                except FileNotFoundError:pass
            for fd in (p/"fd").iterdir():
                try:
                    value=os.readlink(fd)
                    require(not beneath(value.removesuffix(" (deleted)"),path))
                except FileNotFoundError:pass
        except FileNotFoundError:continue
def entry_ok(s,device):
    require(s.st_uid==uid and s.st_dev==device)
    if stat.S_ISDIR(s.st_mode):require(not(s.st_mode&0o022))
    elif stat.S_ISREG(s.st_mode):require(s.st_nlink==1 and not(s.st_mode&0o022))
    else:require(stat.S_ISLNK(s.st_mode))
def open_dir(fd,name,expected,device,mount):
    child=os.open(name,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW,dir_fd=fd)
    try:
        s=os.fstat(child);require(ident(s)==ident(expected) and s.st_dev==device and mnt(child)==mount)
        return child
    except BaseException:os.close(child);raise
def snapshot(fd,device,mount):
    data={}
    def walk(parent,prefix,depth):
        require(depth<=MAX_DEPTH)
        for name in sorted(os.listdir(parent)):
            key=prefix+(name,);s=os.stat(name,dir_fd=parent,follow_symlinks=False);entry_ok(s,device)
            require(len(data)<MAX_ENTRIES)
            link=os.readlink(name,dir_fd=parent) if stat.S_ISLNK(s.st_mode) else None
            data[key]=(sig(s),link)
            if not stat.S_ISDIR(s.st_mode):
                entry=os.open(name,os.O_PATH|os.O_NOFOLLOW,dir_fd=parent)
                try:require(sig(os.fstat(entry))==sig(s) and mnt(entry)==mount)
                finally:os.close(entry)
            if stat.S_ISDIR(s.st_mode):
                child=open_dir(parent,name,s,device,mount)
                try:walk(child,key,depth+1)
                finally:os.close(child)
    walk(fd,(),0);return data
def snapshot_digest(tree):
    h=hashlib.sha256()
    for key,value in tree.items():
        h.update(json.dumps((key,value),ensure_ascii=True,separators=(",",":")).encode()+b"\n")
    return h.hexdigest()
def remove_tree(fd,tree,device,mount):
    children={}
    for key in tree:children.setdefault(key[:-1],set()).add(key[-1])
    def walk(parent,prefix):
        names=sorted(os.listdir(parent))
        require(set(names)==children.get(prefix,set()))
        for name in names:
            key=prefix+(name,);s=os.stat(name,dir_fd=parent,follow_symlinks=False);entry_ok(s,device)
            expected,link=tree[key];require(sig(s)==expected)
            if stat.S_ISDIR(s.st_mode):
                child=open_dir(parent,name,s,device,mount)
                try:
                    walk(child,key)
                    require(ident(os.stat(name,dir_fd=parent,follow_symlinks=False))==ident(os.fstat(child)))
                    os.rmdir(name,dir_fd=parent)
                finally:os.close(child)
            else:
                if stat.S_ISLNK(s.st_mode):require(os.readlink(name,dir_fd=parent)==link)
                require(sig(os.stat(name,dir_fd=parent,follow_symlinks=False))==expected)
                os.unlink(name,dir_fd=parent)
        require(not os.listdir(parent))
    walk(fd,())
def history_inventory(initial_sha):
    if not os.path.lexists(history):return {},[]
    directory(history);items=sorted(history.iterdir());require(len(items)<=MAX_HISTORY)
    inventory={};records=[]
    for item in items:
        require(item.suffix==".json" and RID.fullmatch(item.stem))
        raw=read_safe(item);d=strict(raw);active,_,verified=terminal(d,initial_sha)
        require(d["target"]["release_id"]==item.stem)
        inventory[item.name]=sha(raw);records.append((verified,d,active))
    return inventory,records
def same_history(initial_sha,expected):
    actual,_=history_inventory(initial_sha);require(actual==expected)
def rename_noreplace(fd,src,dst):
    lib=ctypes.CDLL(None,use_errno=True)
    rename=lib.renameat2;rename.argtypes=[ctypes.c_int,ctypes.c_char_p,ctypes.c_int,ctypes.c_char_p,ctypes.c_uint];rename.restype=ctypes.c_int
    require(rename(fd,os.fsencode(src),fd,os.fsencode(dst),1)==0)
try:
    require(uid==1000 and RID.fullmatch(rid) and HEX.fullmatch(archive))
    for p in (home,root,releases,state,root/"shared"):directory(p)
    require(root==home/".hobbystamp-deploy")
    check_lock()
    initial_raw=read_safe(initial);initial_sha=sha(initial_raw);require(isinstance(strict(initial_raw),dict) and bool(strict(initial_raw)))
    raw=read_safe(record);d=strict(raw);active,process,verified=terminal(d,initial_sha)
    require(d["phase"]=="HEALTH_VERIFIED" and d["target"]["release_id"]==rid and d["target"]["commit_sha"]==commit and d["target"]["archive_sha256"]==archive)
    active_path=release_ref(active);link=current_link(active_path);process_identity=live_identity(process,active_path)
    protected={release_ref(d["previous"]),active_path,legacy}
    verify_ref(d["previous"]);verify_ref(active)
    initial_ref={"kind":"initial","path":str(legacy),"release_id":None,
                "entrypoint_sha256":"9774eb20171c6c4e3bbc57a52efa98ca82c5256921c1ebfe3decb95eec5e57f8",
                "lockfile_sha256":"7eccbd495c6b02112cb2caa18b4873481a03be8a72075741dfde94ba35e308d8"}
    verify_ref(initial_ref)
    inventory,records=history_inventory(initial_sha)
    known={}
    def add(data):
        p=release_ref(data)
        if p in known:require(same_ref(known[p],data))
        else:known[p]=data
    add(active);add(d["previous"]);add(initial_ref)
    for when,h,a in records:
        require(when<=verified)
        add(h["previous"]);add(h["target"])
        if h["target"]["release_id"]==rid:require(inventory[rid+".json"]==sha(raw))
    # One extra verified historical active release, beyond both current journal references.
    for when,h,a in sorted(records,key=lambda x:x[0],reverse=True):
        p=release_ref(a)
        if p not in protected and os.path.lexists(p):
            verify_ref(a);protected.add(p);break
    candidates={}
    for when,h,a in records:
        p=release_ref(h["target"])
        if h["phase"]=="HEALTH_VERIFIED" and p not in protected and os.path.lexists(p):
            require(p not in candidates);candidates[p]=h["target"]
    fd=os.open(releases,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try:
        device=os.fstat(fd).st_dev;mount=mnt(fd);root_id=ident(os.fstat(fd))
        require(root_id==ident(directory(releases)))
        rfd=os.open(root,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
        try:require(mnt(rfd)==mount and os.fstat(rfd).st_dev==device)
        finally:os.close(rfd)
        def recheck():
            check_lock();require(ident(directory(releases))==root_id and read_safe(record)==raw and read_safe(initial)==initial_raw)
            require(current_link(active_path)==link and live_identity(process,active_path)==process_identity)
            same_history(initial_sha,inventory)
            for p in protected:
                if p in known:require(p.resolve(strict=True)==p and stat.S_ISDIR(p.lstat().st_mode))
        plans={}
        # Validate all eligible trees before deleting any. Unknown and failed-release directories are never selected.
        for p,data in sorted(candidates.items()):
            verify_ref(data);process_not_using(p)
            s=os.stat(p.name,dir_fd=fd,follow_symlinks=False);entry_ok(s,device)
            child=open_dir(fd,p.name,s,device,mount)
            try:plans[p]=(sig(s),snapshot_digest(snapshot(child,device,mount)))
            finally:os.close(child)
        removed=0
        for p,(expected,tree_digest) in plans.items():
            recheck();process_not_using(p);verify_ref(candidates[p])
            s=os.stat(p.name,dir_fd=fd,follow_symlinks=False);require(sig(s)==expected)
            child=open_dir(fd,p.name,s,device,mount)
            try:
                tree=snapshot(child,device,mount);require(snapshot_digest(tree)==tree_digest)
                quarantine=".retired-"+p.name+"-"+secrets.token_hex(12)
                # Quarantine is a sibling of managed releases; never re-use or automatically process leftovers.
                recheck();require(sig(os.stat(p.name,dir_fd=fd,follow_symlinks=False))==expected)
                rename_noreplace(fd,p.name,quarantine);os.fsync(fd)
                require(ident(os.stat(quarantine,dir_fd=fd,follow_symlinks=False))==ident(os.fstat(child))==expected[:4])
                recheck();process_not_using(releases/quarantine);require(snapshot(child,device,mount)==tree)
                remove_tree(child,tree,device,mount)
                require(ident(os.stat(quarantine,dir_fd=fd,follow_symlinks=False))==ident(os.fstat(child)))
                os.rmdir(quarantine,dir_fd=fd);os.fsync(fd);require(not os.path.lexists(p));removed+=1
            finally:os.close(child)
        recheck()
        print("Release retention protected: PASS")
        print("Historical releases removed:",removed)
        print("Release cleanup: PASS")
    finally:os.close(fd)
except Exception:
    print("Release cleanup: DEFERRED (safety check or I/O failure)")
    sys.exit(1)
RETENTION_PY
    ) 2>/dev/null
}

verify_read_only() {
    stage_begin verify_runtime
    local rc
    [[ "$mode" == verify && "$lock_held" == 0 && -z "$lock_fd" && -z "$log_token" ]] || fail 10 verify_mode_safety
    if env -i PATH="$PATH" LC_ALL=C timeout --kill-after=2s 90s python3 -I -B - \
        "$deployment_root" "$deployment_home" "$NODE_EXECUTABLE" 2>/dev/null <<'VERIFY_PY'
import contextlib,datetime,fcntl,hashlib,json,os,re,stat,sys
from pathlib import Path,PurePosixPath
root,home=map(Path,sys.argv[1:3]);node=sys.argv[3]
state=root/"state";releases=root/"releases";current=root/"current"
record=state/"transition.json";initial=state/"initial-rollback.json"
legacy=home/".hobbystamp-200-8._b1in3zq"/"backend";pmhome=home/".pm2"
uid=os.geteuid();PORT=3000
def require(ok):
    if not ok:raise ValueError("retention_rejected")
def strict(data):
    def pairs(xs):
        obj={}
        for k,v in xs:
            require(k not in obj);obj[k]=v
        return obj
    return json.loads(data,object_pairs_hook=pairs)
def sha(b):return hashlib.sha256(b).hexdigest()
def ident(s):return (s.st_dev,s.st_ino,s.st_uid,s.st_mode)
def sig(s):return ident(s)+(s.st_nlink,s.st_size,s.st_mtime_ns,s.st_ctime_ns)
def directory(p,private=True):
    s=p.lstat()
    require(p.resolve(strict=True)==p and stat.S_ISDIR(s.st_mode) and s.st_uid==uid
            and (stat.S_IMODE(s.st_mode)==0o700 if private else not(s.st_mode&0o022)))
    return s
def read_safe(p,limit=1024*1024,private=True,allow_empty=False):
    require(p.resolve(strict=True)==p)
    with os.fdopen(os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK),"rb") as f:
        s=os.fstat(f.fileno())
        require(stat.S_ISREG(s.st_mode) and s.st_uid==uid and s.st_nlink==1
                and (stat.S_IMODE(s.st_mode)==0o600 if private else not(s.st_mode&0o022))
                and (0 if allow_empty else 1)<=s.st_size<=limit)
        raw=f.read(limit+1)
        require(len(raw)==s.st_size and sig(os.fstat(f.fileno()))==sig(s))
        return raw
def file_digest(p,private=True,limit=200*1024*1024):
    require(p.resolve(strict=True)==p)
    with os.fdopen(os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK),"rb") as f:
        s=os.fstat(f.fileno())
        require(stat.S_ISREG(s.st_mode) and s.st_uid==uid and s.st_nlink==1
                and (stat.S_IMODE(s.st_mode)==0o600 if private else not(s.st_mode&0o022)) and 0<=s.st_size<=limit)
        h=hashlib.sha256();size=0
        while True:
            chunk=f.read(1024*1024)
            if not chunk:break
            size+=len(chunk);require(size<=limit);h.update(chunk)
        require(size==s.st_size and sig(os.fstat(f.fileno()))==sig(s))
        return h.hexdigest(),size
RID = re.compile(r"[0-9a-f]{12}-[1-9][0-9]{0,19}-[1-9][0-9]{0,19}")
HEX = re.compile(r"[0-9a-f]{64}")
def release_ref(data):
    require(isinstance(data,dict))
    p=Path(data["path"])
    require(str(p)==data["path"] and isinstance(data["entrypoint_sha256"],str) and HEX.fullmatch(data["entrypoint_sha256"])
            and isinstance(data["lockfile_sha256"],str) and HEX.fullmatch(data["lockfile_sha256"]))
    if data["kind"]=="initial":
        require(p==legacy and data["release_id"] is None)
    else:
        require(data["kind"]=="managed" and p.parent==releases and RID.fullmatch(p.name) and data["release_id"]==p.name
                and re.fullmatch(r"[0-9a-f]{40}",data["commit_sha"]) and p.name.startswith(data["commit_sha"][:12]+"-")
                and HEX.fullmatch(data["manifest_sha256"]))
    return p

def same_ref(a,b):
    keys=("kind","path","release_id","entrypoint_sha256","lockfile_sha256","commit_sha","manifest_sha256")
    return all(a.get(k)==b.get(k) for k in keys)

def stamp(value):
    require(isinstance(value,str))
    t=datetime.datetime.fromisoformat(value)
    require(t.utcoffset()==datetime.timedelta(0))
    return t

def terminal(d,initial_sha):
    require(isinstance(d,dict) and type(d["schema_version"]) is int and d["schema_version"]==1
            and d["initial_rollback_sha256"]==initial_sha)
    old,new=d["previous"],d["target"]
    a,b=release_ref(old),release_ref(new)
    require(a!=b and new["kind"]=="managed" and HEX.fullmatch(new["archive_sha256"]))
    require(d["previous_link"]==str(a) or (a.parent==releases and d["previous_link"]=="releases/"+a.name))
    if d["phase"]=="HEALTH_VERIFIED":
        require("rollback" not in d)
        active=new;health=d["health"];p=d["new_process"]
    else:
        require(d["phase"]=="ROLLBACK_VERIFIED")
        r=d["rollback"]
        require(r["from"]==str(b) and r["to"]==str(a) and same_ref(d["active_release"],old))
        active=old;health=r["health"];p=r["new_process"]
    require(health["result"]=="PASS" and type(health["consecutive_passes"]) is int and health["consecutive_passes"]>=2)
    verified=stamp(health["verified_at"])
    require(verified>=stamp(d["created_at"]))
    require(p["name"]=="hobbystamp-backend" and p["status"]=="online"
            and type(p["pid"]) is int and p["pid"]>1 and isinstance(p["start_ticks"],str) and p["start_ticks"].isdigit()
            and type(p["daemon_pid"]) is int and p["daemon_pid"]>1 and isinstance(p["daemon_start_ticks"],str) and p["daemon_start_ticks"].isdigit())
    return active,p,verified

def verify_ref(data):
    p=release_ref(data);directory(p)
    if data["kind"]=="initial":
        directory(legacy.parent)
        require(data["entrypoint_sha256"]=="9774eb20171c6c4e3bbc57a52efa98ca82c5256921c1ebfe3decb95eec5e57f8"
                and data["lockfile_sha256"]=="7eccbd495c6b02112cb2caa18b4873481a03be8a72075741dfde94ba35e308d8"
                and file_digest(p/"dist/server.js",False)[0]==data["entrypoint_sha256"]
                and file_digest(p/"package-lock.json",False)[0]==data["lockfile_sha256"])
        s=(p/".env").lstat();require(stat.S_ISREG(s.st_mode) and s.st_uid==uid and s.st_nlink==1 and stat.S_IMODE(s.st_mode)==0o600)
        return
    raw=read_safe(p/"release-manifest.json",16*1024*1024);m=strict(raw)
    require(sha(raw)==data["manifest_sha256"] and type(m["schemaVersion"]) is int and m["schemaVersion"]==1
            and m["releaseId"]==p.name and m["commitSha"]==data["commit_sha"]
            and p.name==f"{m['commitSha'][:12]}-{m['runId']}-{m['runAttempt']}")
    entries={};total=0
    require(isinstance(m["files"],list) and 0<len(m["files"])<=10000)
    for e in m["files"]:
        name=e["path"];parts=PurePosixPath(name).parts
        require(isinstance(name,str) and name and not name.startswith("/") and "\\" not in name
                and all(re.fullmatch(r"[A-Za-z0-9_.-]+",part) and part not in (".","..") for part in parts)
                and "/".join(parts)==name and name not in entries
                and (name in ("package.json","package-lock.json") or name.startswith("dist/")))
        require(type(e["size"]) is int and 0<=e["size"]<=200*1024*1024 and HEX.fullmatch(e["sha256"]))
        total+=e["size"];require(total<=200*1024*1024)
        require(file_digest(p/name)==(e["sha256"],e["size"]));entries[name]=e
    require(entries["dist/server.js"]["sha256"]==data["entrypoint_sha256"]
            and entries["package-lock.json"]["sha256"]==data["lockfile_sha256"]==m["lockfileSha256"] and "package.json" in entries)
    env=p/".env";shared=root/"shared"/".env"
    require(env.is_symlink() and env.lstat().st_uid==uid and os.readlink(env)==str(shared) and env.resolve(strict=True)==shared)
    s=shared.lstat();require(stat.S_ISREG(s.st_mode) and s.st_uid==uid and s.st_nlink==1 and stat.S_IMODE(s.st_mode)==0o600)
    directory(p/"node_modules",False)
# Existing lock file only: a nonblocking shared flock protects the whole snapshot.
# No lock file is created, written, removed, or exclusively locked by verify.
@contextlib.contextmanager
def idle_lock():
    p=state/"deploy.lock"
    state_identity=ident(directory(state))
    dirfd=os.open(state,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW|os.O_CLOEXEC)
    fd=None
    def snapshot():
        require(ident(os.fstat(dirfd))==state_identity and ident(directory(state))==state_identity)
        try:
            return os.stat(p.name,dir_fd=dirfd,follow_symlinks=False)
        except FileNotFoundError:
            return None
    try:
        s=snapshot()
        if s is None:
            # Mutating commands never unlink their lock file. Catch first creation
            # even if a deployment acquired and released it during this snapshot.
            yield None
            require(snapshot() is None)
        else:
            require(stat.S_ISREG(s.st_mode) and s.st_uid==uid and s.st_nlink==1 and stat.S_IMODE(s.st_mode)==0o600)
            fd=os.open(p.name,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC,dir_fd=dirfd)
            require(sig(os.fstat(fd))==sig(s))
            try:
                fcntl.flock(fd,fcntl.LOCK_SH|fcntl.LOCK_NB)
            except BlockingIOError:
                raise BlockingIOError("deployment_busy") from None
            def unchanged():
                now=snapshot()
                require(now is not None and sig(now)==sig(s) and sig(os.fstat(fd))==sig(s))
            unchanged()
            yield sig(s)
            unchanged()
    finally:
        try:
            if fd is not None:os.close(fd)
        finally:
            os.close(dirfd)

def config_metadata(p,private=True):
    s=p.lstat()
    require(p.resolve(strict=True)==p and stat.S_ISREG(s.st_mode) and s.st_uid==uid and s.st_nlink==1
            and (stat.S_IMODE(s.st_mode)==0o600 if private else not(s.st_mode&0o022)) and 0<s.st_size<=16*1024*1024)
    return sig(s)

def link_identity():
    s=current.lstat()
    require(stat.S_ISLNK(s.st_mode) and s.st_uid==uid)
    raw=os.readlink(current);p=current.resolve(strict=True)
    require((p==legacy or (p.parent==releases and RID.fullmatch(p.name)))
            and (raw==str(p) or (p.parent==releases and raw=="releases/"+p.name)))
    return sig(s),raw,p

def process(pid):
    require(type(pid) is int and pid>1)
    p=Path("/proc")/str(pid);require(p.stat().st_uid==uid)
    f=(p/"stat").read_text().rsplit(")",1)[1].split()
    require(f[0] not in ("Z","X","x","T","t") and f[19].isdigit())
    return p,f[19],int(f[1])

def socket_inodes(p):
    out=set()
    for fd in (p/"fd").iterdir():
        try:
            link=os.readlink(fd)
            m=re.fullmatch(r"socket:\[([0-9]+)\]",link)
            if m:out.add(m[1])
        except FileNotFoundError:pass
    return out

def rpc_socket(daemon):
    p=pmhome/"rpc.sock";s=p.lstat()
    require(stat.S_ISSOCK(s.st_mode) and s.st_uid==uid)
    matches=[]
    for line in Path("/proc/net/unix").read_text().splitlines()[1:]:
        f=line.split(maxsplit=7)
        if len(f)==8 and f[7]==str(p):
            require(f[4]=="0001" and f[5]=="01" and int(f[3],16)&0x10000)
            matches.append(f[6])
    require(len(matches)==1 and matches[0] in socket_inodes(daemon))
    return sig(s),matches[0]

def listeners():
    found=[]
    for name in ("tcp","tcp6"):
        p=Path("/proc/net")/name
        if name=="tcp6" and not p.exists():continue
        for line in p.read_text().splitlines()[1:]:
            f=line.split()
            require(len(f)>=10)
            addr,port=f[1].split(":")
            if int(port,16)==PORT and f[3]=="0A":
                require(int(f[7])==uid and addr in {"00000000","0100007F","0"*32,"0000000000000000FFFF00000100007F","0000000000000000FFFF000000000000"})
                found.append((addr,f[9]))
    require(bool(found));return sorted(found)

def pid_from(p):
    b=read_safe(p,128,False).strip()
    require(re.fullmatch(rb"[1-9][0-9]{0,9}",b))
    return int(b)

def runtime(active):
    directory(pmhome,False);directory(pmhome/"pids",False)
    daemon_id=pid_from(pmhome/"pm2.pid");daemon,ticks,_=process(daemon_id)
    title=(daemon/"cmdline").read_bytes()
    require(len(title)<=65536 and b"PM2" in title and b"God Daemon" in title
            and (daemon/"exe").resolve(strict=True)==Path(node).resolve(strict=True))
    rpc=rpc_socket(daemon)
    # PM2's named PID file and direct child relation identify the application
    # without a CLI/RPC request (which could start a missing daemon).
    files=[p for p in (pmhome/"pids").iterdir() if re.fullmatch(r"hobbystamp-backend-[0-9]+\.pid",p.name)]
    require(len(files)==1)
    app_id=pid_from(files[0]);app,start,parent=process(app_id)
    require(parent==daemon_id and (app/"cwd").resolve(strict=True)==active
            and (app/"exe").resolve(strict=True)==Path(node).resolve(strict=True))
    owned=socket_inodes(app);ports=listeners()
    require(all(inode in owned for _,inode in ports))
    return daemon_id,ticks,rpc,files[0].name,app_id,start,ports

phase=31
try:
    require(uid==1000 and root==home/".hobbystamp-deploy")
    for p in (home,root,state,releases,root/"shared",root/"staging"):directory(p)
    with idle_lock():
        shared=root/"shared"/".env";config=root/"shared"/"ecosystem.config.cjs"
        shared_signature=config_metadata(shared);config_raw=read_safe(config,1024*1024)
        phase=32
        initial_raw=read_safe(initial);require(isinstance(strict(initial_raw),dict) and bool(strict(initial_raw)))
        initial_ref={"kind":"initial","path":str(legacy),"release_id":None,
                     "entrypoint_sha256":"9774eb20171c6c4e3bbc57a52efa98ca82c5256921c1ebfe3decb95eec5e57f8",
                     "lockfile_sha256":"7eccbd495c6b02112cb2caa18b4873481a03be8a72075741dfde94ba35e308d8"}
        verify_ref(initial_ref);directory(legacy/"node_modules",False)
        link=link_identity();active=link[2]
        raw=read_safe(record) if os.path.lexists(record) else None
        if raw is None:
            require(active==legacy)
            kind="INITIAL"
        else:
            d=strict(raw);ref,_,_=terminal(d,sha(initial_raw))
            require(release_ref(ref)==active and sha(config_raw)==d["pm2_config_sha256"])
            verify_ref(ref)
            if d["phase"]=="HEALTH_VERIFIED":verify_ref(d["previous"])
            kind="INITIAL" if active==legacy else "MANAGED"
        if active==legacy:config_metadata(legacy/".env")
        phase=33
        identity=runtime(active)
        phase=34
        require(link_identity()==link and runtime(active)==identity
                and read_safe(initial)==initial_raw
                and (read_safe(record) if os.path.lexists(record) else None)==raw
                and read_safe(config,1024*1024)==config_raw and config_metadata(shared)==shared_signature)
    print("Verification configuration metadata: PASS")
    print("Verification release integrity: PASS ("+kind+")")
    print("Verification PM2 daemon and backend listener identity: PASS")
    print("Verification snapshot consistency: PASS")
    print("Verification mode: PASS (READ_ONLY)")
except BlockingIOError:
    sys.exit(35)
except Exception:
    sys.exit(phase)
VERIFY_PY
    then
        return 0
    else
        rc=$?
        case "$rc" in
            31) fail 10 verify_paths ;;
            32) fail 10 verify_release_state ;;
            33) fail 10 verify_process ;;
            34) fail 10 verify_snapshot ;;
            35) fail 3 verify_deployment_busy ;;
            *) fail 10 verify_runtime ;;
        esac
    fi
}

run_preflight() {
    stage_begin preflight
    local -a required=(
        bash id uname stat df awk flock node pm2 curl
        readlink realpath mv ln rm chmod mktemp date sleep timeout
        sha256sum env python3
    )

    if [[ "$mode" != rollback ]]; then
        required+=(aws npm tar gzip mkdir find sort cp rmdir)
    fi

    local tool executable
    for tool in "${required[@]}"; do
        if ! executable=$(type -P "$tool") || [[ ! -x "$executable" ]]; then
            printf 'Required command unavailable: %s\n' "$tool"
            fail 10 required_commands
        fi
    done

    [[ "$(uname -s)" == Linux ]] || fail 10 runtime_identity
    (( EUID == 1000 )) || fail 10 runtime_identity
    [[ "$(id -un)" == "$EXPECTED_USER" ]] || fail 10 runtime_identity

    local directory
    for directory in "$deployment_home" "$deployment_root" "$state_directory" "$deployment_root/shared" "$deployment_root/releases"; do
        private_directory "$directory" || fail 10 runtime_paths
    done

    if [[ "$mode" != rollback ]]; then
        private_directory "$deployment_root/staging" || fail 10 runtime_paths

        local staging_device release_device root_device
        staging_device=$(stat -c '%d' -- "$deployment_root/staging") || fail 10 runtime_paths
        release_device=$(stat -c '%d' -- "$deployment_root/releases") || fail 10 runtime_paths
        root_device=$(stat -c '%d' -- "$deployment_root") || fail 10 runtime_paths

        [[ "$staging_device" == "$release_device" && "$release_device" == "$root_device" ]] || fail 10 runtime_paths
    fi

    local node_version default_node_version npm_version
    [[ -f "$NODE_EXECUTABLE" && -x "$NODE_EXECUTABLE" ]] || fail 10 runtime_node
    if [[ "$mode" == verify ]]; then
        node_version=$(env -i PATH="$PATH" LC_ALL=C timeout 5s "$NODE_EXECUTABLE" --version 2>/dev/null) || fail 10 runtime_node
        default_node_version=$(env -i PATH="$PATH" LC_ALL=C timeout 5s node --version 2>/dev/null) || fail 10 runtime_node
    else
        node_version=$("$NODE_EXECUTABLE" --version 2>/dev/null) || fail 10 runtime_node
        default_node_version=$(node --version 2>/dev/null) || fail 10 runtime_node
    fi
    [[ "$node_version" == v22.23.2 && "$default_node_version" == v22.23.2 ]] || fail 10 runtime_node

    if [[ "$mode" != rollback ]]; then
        if [[ "$mode" == verify ]]; then
            # Read installed npm metadata rather than invoking npm (which can create cache/log files).
            npm_version=$(env -i PATH="$PATH" LC_ALL=C timeout 5s python3 -I -B - "$(type -P npm)" 2>/dev/null <<'NPM_VERSION_PY'
import json,os,stat,sys
from pathlib import Path
p=Path(sys.argv[1]).resolve(strict=True)
if p.name!="npm-cli.js" or p.parent.name!="bin" or p.parent.parent.name!="npm":sys.exit(1)
q=p.parent.parent/"package.json"
with os.fdopen(os.open(q,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK),"rb") as f:
    s=os.fstat(f.fileno())
    if not stat.S_ISREG(s.st_mode) or s.st_mode&0o022 or s.st_uid not in (0,os.geteuid()) or not 0<s.st_size<=1024*1024:sys.exit(1)
    raw=f.read(1024*1024+1)
    if len(raw)!=s.st_size:sys.exit(1)
    data=json.loads(raw)
    if data["name"]!="npm":sys.exit(1)
    print(data["version"])
NPM_VERSION_PY
            ) || fail 10 runtime_npm
        else
            npm_version=$(npm_config_update_notifier=false npm_config_offline=true npm_config_logs_max=0 npm --version 2>/dev/null) || fail 10 runtime_npm
        fi
        [[ "$npm_version" =~ ^10\.[0-9]+\.[0-9]+$ ]] || fail 10 runtime_npm

    fi

    env -i PATH="$PATH" LC_ALL=C timeout 5s python3 -I -B -c 'import sys; sys.exit(0 if sys.version_info >= (3, 9) else 1)' >/dev/null 2>&1 || fail 10 runtime_python

    local disk_kib memory_kib
    disk_kib=$(df -Pk -- "$deployment_root" | awk 'NR == 2 && NF >= 6 {print $4; found=1} END {if (NR != 2 || !found) exit 1}') || fail 10 resource_disk
    [[ "$disk_kib" =~ ^(0|[1-9][0-9]{0,14})$ ]] || fail 10 resource_disk

    memory_kib=$(awk '$1=="MemAvailable:" {n++; if (NF!=3 || $3!="kB") bad=1; print $2} END {if (n!=1 || bad) exit 1}' "$MEMINFO_FILE") || fail 10 resource_memory
    [[ "$memory_kib" =~ ^(0|[1-9][0-9]{0,14})$ ]] || fail 10 resource_memory

    printf 'Available disk KiB: %s\n' "$disk_kib"
    printf 'Available memory KiB: %s\n' "$memory_kib"

    if [[ "$mode" != rollback ]]; then
        (( disk_kib >= 1048576 )) || fail 10 resource_disk
        (( memory_kib >= 262144 )) || fail 10 resource_memory
    else
        printf 'Rollback installation resource thresholds: NOT REQUIRED\n'
    fi

    printf 'Runtime preflight: PASS\n'
}

acquire_deployment_lock() {
    stage_begin deployment_lock_preflight
    failed_stage=deployment_lock_preflight

    (( EUID == 1000 )) ||
        fail 10 deployment_lock_preflight

    command -v flock >/dev/null 2>&1 ||
        fail 10 deployment_lock_preflight

    command -v stat >/dev/null 2>&1 ||
        fail 10 deployment_lock_preflight

    private_directory "$deployment_home" ||
        fail 10 deployment_lock_preflight

    private_directory "$deployment_root" ||
        fail 10 deployment_lock_preflight

    private_directory "$state_directory" ||
        fail 10 deployment_lock_preflight

    if [[ -e "$lock_path" || -L "$lock_path" ]]; then
        safe_lock_file ||
            fail 10 deployment_lock_preflight
    fi

    if ! { exec {lock_fd}>>"$lock_path"; } 2>/dev/null; then
        fail 10 deployment_lock_preflight
    fi

    safe_lock_file ||
        fail 10 deployment_lock_preflight

    local path_identity descriptor_identity rc

    path_identity=$(stat -c '%d:%i:%u:%a:%h' -- "$lock_path")

    descriptor_identity=$(stat -Lc '%d:%i:%u:%a:%h' \
        -- "/proc/$$/fd/$lock_fd")

    [[ "$path_identity" == "$descriptor_identity" ]] ||
        fail 10 deployment_lock_preflight

    if flock -n -E 3 "$lock_fd" 2>/dev/null; then
        lock_held=1
        printf 'Deployment lock acquired: PASS\n'
    else
        rc=$?

        if (( rc == 3 )); then
            fail 3 deployment_lock_busy
        fi

        fail 10 deployment_lock_preflight
    fi
}

trap 'finish "$?"' EXIT
trap unexpected_error ERR
trap 'fail 70 interrupted' INT TERM HUP

stage_begin command_dispatch
failed_stage=command_dispatch

case "${1-}" in
    deploy|verify|rollback)
        mode=$1
        shift
        ;;
    *)
        fail 2 command_dispatch
        ;;
esac

if [[ "$mode" == deploy ]]; then
    stage_begin input_validation
    parse_deploy_arguments "$@"
elif (( $# != 0 )); then
    fail 2 command_dispatch
fi

run_preflight

if [[ "$mode" == verify ]]; then
    verify_read_only
    exit 0
fi

if [[ "$mode" == deploy || "$mode" == rollback ]]; then
    acquire_deployment_lock
    begin_audit_log
fi

case "$mode" in
    deploy)
        download_release_artifacts
        verify_release_artifacts
        prepare_release_directory
        install_release_dependencies
        connect_release_configuration
        execute_release_migrations
        record_release_transition
        switch_current_release
        switch_backend_process
        verify_backend_health
        [[ "$health_ready" == 1 ]] || fail 70 internal_error
        ;;
    rollback)
        rollback_previous_release
        [[ "$rollback_status" == SUCCESS ]] || fail 20 manual_rollback
        ;;
    *)
        fail 2 command_dispatch
        ;;
esac
exit 0
