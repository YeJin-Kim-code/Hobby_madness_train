from fixture import *
import hashlib
import json
import io
import gzip
import tarfile
import copy
import re

source = pathlib.Path("/source/deploy-backend.sh").read_text()
count = 0

def passed(ok, name):
    global count
    require(ok, name)
    count += 1

commit = "a" * 40
release = "aaaaaaaaaaaa-12345-1"
archive_name = f"backend-{release}.tar.gz"

def sha(raw):
    return hashlib.sha256(raw).hexdigest()

def encoded(obj):
    return json.dumps(obj, sort_keys=True).encode()

# Execute the original argument parser without deployment dispatch.
parser = source.split("parse_deploy_arguments() {", 1)[1]
parser = parser.split("\n}\n", 1)[0]
parser = "parse_deploy_arguments() {" + parser + "\n}\n"

shell = """
set -eu
ARTIFACT_BUCKET=hobbystamp-backend-artifacts
ARTIFACT_REGION=ap-northeast-2
fail() { exit "$1"; }
""" + parser + '\nparse_deploy_arguments "$@"\n'

def arguments(c=commit, r=release, h="b"*64):
    return [
        "--commit-sha", c,
        "--release-id", r,
        "--archive-sha256", h
    ]

def input_case(name, args, expected):
    result = run_command(["bash", "-c", shell, "probe", *args])
    passed(result.returncode == expected, name)

input_case("Valid release identity", arguments(), 0)
input_case("Short commit rejected", arguments(c="a"*39), 2)
input_case("Uppercase commit rejected", arguments(c="A"*40), 2)
input_case("Release prefix mismatch rejected", arguments(r="bbbbbbbbbbbb-12345-1"), 2)
input_case("Release traversal rejected", arguments(r="../release"), 2)
input_case("Zero run ID rejected", arguments(r="aaaaaaaaaaaa-0-1"), 2)
input_case("Zero attempt rejected", arguments(r="aaaaaaaaaaaa-12345-0"), 2)
input_case("Invalid checksum rejected", arguments(h="z"*64), 2)
input_case("Missing argument rejected", arguments()[:-1], 2)
input_case("Duplicate argument rejected", arguments()+["--commit-sha",commit], 2)
input_case("Caller-controlled S3 key rejected", arguments()+["--archive-key","other/object"], 2)

# Extract the exact embedded production verifier.
section = source.split("verify_release_artifacts() {", 1)[1]
section = section.split("\nprepare_release_directory() {", 1)[0]
match = re.search(
    r"<<'PYTHON'\n(.*?)\nPYTHON\n",
    section,
    re.S
)
require(match is not None, "Production verifier located")
verifier = match.group(1)

work = workspace()

try:
    root = work / "deployment"
    root.mkdir(mode=0o700)
    for name in ("staging", "releases", "state"):
        (root / name).mkdir(mode=0o700)

    current = root / "current"
    current.symlink_to("releases/previous")

    previous = root / "releases" / "previous"
    previous.mkdir(mode=0o700)
    sentinel = write_file(previous / "sentinel", "previous-release")

    program = write_file(work / "verifier.py", verifier)

    package = {"name": "fixture", "version": "1.0.0"}
    lock = {
        "name": "fixture",
        "version": "1.0.0",
        "lockfileVersion": 3,
        "packages": {"": package}
    }

    files = {
        "package.json": encoded(package),
        "package-lock.json": encoded(lock),
        "dist/server.js": b"module.exports = {};\n",
        "dist/config/deployment-migration-runner.js": b"",
        "dist/config/migration-data-source.js": b""
    }

    for i in range(11):
        files[f"dist/migrations/{i+1}-fixture.js"] = b""

    manifest = {
        "schemaVersion": 1,
        "releaseId": release,
        "commitSha": commit,
        "runId": "12345",
        "runAttempt": "1",
        "builtAt": "2026-12-29T00:00:00+00:00",
        "nodeVersion": "v22.23.2",
        "npmVersion": "10.9.8",
        "migrationCount": 11,
        "lockfileSha256": sha(files["package-lock.json"]),
        "files": [
            {"path": n, "size": len(b), "sha256": sha(b)}
            for n,b in sorted(files.items())
        ]
    }

    def bundle(m=None, changes=None, extra=None):
        members = dict(files)
        if changes:
            members.update(changes)

        members["release-manifest.json"] = encoded(
            manifest if m is None else m
        )

        output = io.BytesIO()

        with gzip.GzipFile(
            fileobj=output, mode="wb", mtime=0
        ) as compressed:
            with tarfile.open(
                fileobj=compressed,
                mode="w",
                format=tarfile.PAX_FORMAT
            ) as tar:
                for name, raw in sorted(members.items()):
                    info = tarfile.TarInfo(name)
                    info.mode = 0o644
                    info.size = len(raw)
                    tar.addfile(info, io.BytesIO(raw))

                if extra:
                    for name, kind, target in extra:
                        info = tarfile.TarInfo(name)
                        info.mode = 0o644
                        info.type = kind
                        info.linkname = target
                        tar.addfile(info, io.BytesIO(b""))

        return output.getvalue()

    archive = root / "staging" / archive_name
    checksum = pathlib.Path(str(archive)+".sha256")

    def artifact_case(name, raw, reason=None,
                      expected_hash=None, external=None,
                      action="verify"):
        digest = expected_hash or sha(raw)

        for path in (archive, checksum):
            if path.exists():
                path.unlink()

        archive.write_bytes(raw)
        archive.chmod(0o600)

        checksum.write_text(
            external if external is not None else
            f"{digest}  {archive_name}\n"
        )
        checksum.chmod(0o600)

        result = run_command([
            "python3", "-I", "-B", str(program),
            str(archive), str(checksum),
            commit, release, digest, action, str(root)
        ], timeout=30)

        if reason is None:
            ok = (
                result.returncode == 0
                and "Artifact verification: PASS" in result.stdout
            )
        else:
            ok = (
                result.returncode == 1
                and f"Artifact rejected: {reason}" in result.stdout
            )

        ok = (
            ok
            and current.readlink() == pathlib.Path("releases/previous")
            and sentinel.read_text() == "previous-release"
            and not (root / "releases" / release).exists()
        )

        if not ok:
            print("Exit:", result.returncode)
            print(result.stdout)
            print(result.stderr)

        passed(ok, name)

    valid = bundle()

    artifact_case("Valid artifact accepted", valid)

    artifact_case(
        "External checksum mismatch rejected",
        valid,
        "external_checksum_mismatch",
        external=f"{'0'*64}  {archive_name}\n"
    )

    artifact_case(
        "Archive digest mismatch rejected",
        valid,
        "archive_sha256_mismatch",
        expected_hash="0"*64
    )

    def manifest_case(name, field, value, reason):
        modified = copy.deepcopy(manifest)
        modified[field] = value
        artifact_case(name, bundle(m=modified), reason)

    manifest_case(
        "Wrong manifest schema version rejected",
        "schemaVersion", 2, "manifest_identity"
    )
    manifest_case(
        "Wrong manifest commit rejected",
        "commitSha", "b"*40, "manifest_identity"
    )
    manifest_case(
        "Wrong manifest release rejected",
        "releaseId", "aaaaaaaaaaaa-999-1", "manifest_identity"
    )
    manifest_case(
        "Wrong Node version rejected",
        "nodeVersion", "v20.0.0", "manifest_identity"
    )
    manifest_case(
        "Wrong npm version rejected",
        "npmVersion", "9.0.0", "manifest_identity"
    )

    artifact_case(
        "Rehashed tampered member rejected",
        bundle(changes={"dist/server.js": b"tampered"}),
        "manifest_member_mismatch"
    )

    manifest_case(
        "Wrong lockfile digest rejected",
        "lockfileSha256", "0"*64, "lockfile_sha256"
    )
    manifest_case(
        "Wrong migration count rejected",
        "migrationCount", 10, "migration_count"
    )

    artifact_case(
        "Parent traversal rejected",
        bundle(extra=[("../escape.js", tarfile.REGTYPE, "")]),
        "unsafe_archive_path"
    )
    artifact_case(
        "Absolute archive path rejected",
        bundle(extra=[("/tmp/escape.js", tarfile.REGTYPE, "")]),
        "unsafe_archive_path"
    )
    artifact_case(
        "Nested traversal rejected",
        bundle(extra=[("dist/../../escape.js", tarfile.REGTYPE, "")]),
        "unsafe_archive_path"
    )
    artifact_case(
        "Symbolic link rejected",
        bundle(extra=[("dist/link.js", tarfile.SYMTYPE, "/tmp/escape")]),
        "unexpected_tar_metadata"
    )
    artifact_case(
        "Hard link rejected",
        bundle(extra=[("dist/link.js", tarfile.LNKTYPE, "dist/server.js")]),
        "unexpected_tar_metadata"
    )
    artifact_case(
        "Duplicate member rejected",
        bundle(extra=[("dist/server.js", tarfile.REGTYPE, "")]),
        "duplicate_or_colliding_path"
    )
    artifact_case(
        "Case-insensitive collision rejected",
        bundle(extra=[("dist/SERVER.js", tarfile.REGTYPE, "")]),
        "duplicate_or_colliding_path"
    )
    artifact_case(
        "Forbidden secret directory rejected",
        bundle(extra=[("dist/secrets/key.json", tarfile.REGTYPE, "")]),
        "unsafe_archive_path"
    )
    artifact_case(
        "Unsafe archive cannot enter preparation",
        bundle(extra=[("../escape.js", tarfile.REGTYPE, "")]),
        "unsafe_archive_path",
        action="prepare"
    )

    passed(
        set(p.name for p in (root/"releases").iterdir()) == {"previous"}
        and current.readlink() == pathlib.Path("releases/previous")
        and sentinel.read_text() == "previous-release",
        "Existing release and activation link preserved"
    )

finally:
    cleanup(work)

require(count == 32, f"Expected 32 tests, got {count}")
print(f"Artifact rejection tests: {count}/32 PASS", flush=True)
