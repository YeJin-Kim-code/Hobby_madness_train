#!/usr/bin/env python3

"""Build a versioned backend release and SHA-256 checksum."""

import argparse
import datetime
import hashlib
import importlib.util
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

sys.dont_write_bytecode = True

EXPECTED_NODE = "v22.23.2"
EXPECTED_NPM = "10.9.8"

SHA_PATTERN = re.compile(r"[0-9a-f]{40}")
NUMBER_PATTERN = re.compile(r"[1-9][0-9]{0,19}")


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def sha256(path):
    digest = hashlib.sha256()

    with path.open("rb") as handle:
        for chunk in iter(
            lambda: handle.read(1024 * 1024),
            b"",
        ):
            digest.update(chunk)

    return digest.hexdigest()


def release_id(commit, run_id, attempt):
    require(
        SHA_PATTERN.fullmatch(commit) is not None,
        "Invalid full Git commit SHA",
    )

    require(
        NUMBER_PATTERN.fullmatch(run_id) is not None,
        "Invalid run ID",
    )

    require(
        NUMBER_PATTERN.fullmatch(attempt) is not None,
        "Invalid run attempt",
    )

    return f"{commit[:12]}-{run_id}-{attempt}"


def load_packager():
    path = Path(__file__).with_name(
        "package-release.py"
    )

    spec = importlib.util.spec_from_file_location(
        "release_packager",
        path,
    )

    require(
        spec is not None
        and spec.loader is not None,
        "Cannot load packaging module",
    )

    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)

    return module


def git_output(git, repo, *args):
    result = subprocess.run(
        [git, "-C", str(repo), *args],
        capture_output=True,
        text=True,
        check=True,
        timeout=30,
    )

    return result.stdout.strip()


def make_manifest(
    commit,
    run_id,
    attempt,
    node_version,
    npm_version,
    files,
    migrations,
):
    identifier = release_id(
        commit,
        run_id,
        attempt,
    )

    require(
        node_version == EXPECTED_NODE,
        "Unexpected Node.js version",
    )

    require(
        npm_version == EXPECTED_NPM,
        "Unexpected npm version",
    )

    inventory = []

    for name, path in sorted(files.items()):
        inventory.append({
            "path": name,
            "size": path.stat().st_size,
            "sha256": sha256(path),
        })

    return {
        "schemaVersion": 1,
        "releaseId": identifier,
        "commitSha": commit,
        "runId": run_id,
        "runAttempt": attempt,
        "builtAt": datetime.datetime.now(
            datetime.timezone.utc
        ).isoformat(),
        "nodeVersion": node_version,
        "npmVersion": npm_version,
        "migrationCount": len(migrations),
        "lockfileSha256": sha256(
            files["package-lock.json"]
        ),
        "files": inventory,
    }


def verify_inputs(manifest, files):
    entries = manifest["files"]

    require(
        len(entries) == len(files),
        "Manifest inventory count mismatch",
    )

    require(
        {entry["path"] for entry in entries}
        == set(files),
        "Manifest inventory mismatch",
    )

    for entry in entries:
        path = files[entry["path"]]

        require(
            path.stat().st_size == entry["size"]
            and sha256(path) == entry["sha256"],
            "Package input changed during build",
        )


def publish_pair(
    archive,
    checksum,
    destination,
):
    archive_target = destination / archive.name
    checksum_target = destination / checksum.name

    require(
        not os.path.lexists(archive_target)
        and not os.path.lexists(checksum_target),
        "Release output already exists",
    )

    archive_published = False
    checksum_published = False

    try:
        os.link(archive, archive_target)
        archive_published = True

        os.link(checksum, checksum_target)
        checksum_published = True

        require(
            sha256(archive_target) == sha256(archive),
            "Published archive hash mismatch",
        )

        require(
            checksum_target.read_bytes()
            == checksum.read_bytes(),
            "Published checksum mismatch",
        )

    except BaseException:
        if checksum_published:
            checksum_target.unlink()

        if archive_published:
            archive_target.unlink()

        raise

    return archive_target, checksum_target


def main():
    parser = argparse.ArgumentParser(
        description=__doc__
    )

    parser.add_argument(
        "--backend", required=True, type=Path
    )
    parser.add_argument(
        "--output-dir", required=True, type=Path
    )
    parser.add_argument(
        "--commit-sha", required=True
    )
    parser.add_argument(
        "--run-id", required=True
    )
    parser.add_argument(
        "--run-attempt", required=True
    )
    parser.add_argument(
        "--node-version", required=True
    )
    parser.add_argument(
        "--npm-version", required=True
    )
    parser.add_argument(
        "--git", default="git"
    )

    args = parser.parse_args()

    identifier = release_id(
        args.commit_sha,
        args.run_id,
        args.run_attempt,
    )

    backend = args.backend.resolve(strict=True)
    destination = args.output_dir.resolve(
        strict=True
    )

    repo = backend.parent

    require(
        backend.name == "backend",
        "Unexpected backend directory",
    )

    require(
        destination.is_dir(),
        "Output directory missing",
    )

    require(
        not destination.is_relative_to(repo),
        "Release output must be outside repository",
    )

    require(
        git_output(
            args.git, repo, "rev-parse", "HEAD"
        ) == args.commit_sha,
        "Git commit does not match release metadata",
    )

    tracked_changes = git_output(
        args.git,
        repo,
        "status",
        "--porcelain",
        "--untracked-files=no",
        "--",
        "backend/src",
        "backend/package.json",
        "backend/package-lock.json",
        "backend/.nvmrc",
        "backend/tsconfig.json",
        "backend/tsconfig.build.json",
    )

    require(
        not tracked_changes,
        "Tracked build inputs have changed",
    )

    packager = load_packager()

    files, migrations, input_bytes = (
        packager.collect_inputs(backend)
    )

    manifest = make_manifest(
        args.commit_sha,
        args.run_id,
        args.run_attempt,
        args.node_version,
        args.npm_version,
        files,
        migrations,
    )

    archive_name = f"backend-{identifier}.tar.gz"

    with tempfile.TemporaryDirectory(
        prefix=".release-build-",
        dir=destination,
    ) as workdir:

        staging = Path(workdir)

        manifest_path = (
            staging / "release-manifest.json"
        )

        manifest_path.write_text(
            json.dumps(
                manifest,
                indent=2,
                sort_keys=True,
                ensure_ascii=True,
            ) + "\n",
            encoding="utf-8",
            newline="\n",
        )

        archive_inputs = dict(files)

        archive_inputs[
            "release-manifest.json"
        ] = manifest_path

        require(
            len(archive_inputs)
            <= packager.MAX_FILES,
            "Manifest exceeds package file limit",
        )

        require(
            input_bytes + manifest_path.stat().st_size
            <= packager.MAX_INPUT_BYTES,
            "Manifest exceeds package input limit",
        )

        verify_inputs(manifest, files)

        archive = staging / archive_name

        packager.write_archive(
            archive_inputs,
            archive,
        )

        verify_inputs(manifest, files)

        # Verify actual archived content against
        # the manifest without extracting files.
        import tarfile

        with tarfile.open(archive, "r:gz") as bundle:

            for entry in manifest["files"]:
                member = bundle.getmember(
                    entry["path"]
                )

                require(
                    member.isfile()
                    and member.size == entry["size"],
                    "Archive member metadata mismatch",
                )

                digest = hashlib.sha256()

                with bundle.extractfile(member) as handle:
                    for chunk in iter(
                        lambda: handle.read(
                            1024 * 1024
                        ),
                        b"",
                    ):
                        digest.update(chunk)

                require(
                    digest.hexdigest()
                    == entry["sha256"],
                    "Archived file checksum mismatch",
                )

            with bundle.extractfile(
                "release-manifest.json"
            ) as handle:

                require(
                    json.load(handle) == manifest,
                    "Archived manifest mismatch",
                )

        digest = sha256(archive)

        checksum = staging / (
            archive_name + ".sha256"
        )

        checksum.write_text(
            f"{digest}  {archive_name}\n",
            encoding="ascii",
            newline="\n",
        )

        archive_target, checksum_target = (
            publish_pair(
                archive,
                checksum,
                destination,
            )
        )

    print("Release ID:", identifier)
    print("Commit SHA:", args.commit_sha)
    print("Run ID:", args.run_id)
    print("Run attempt:", args.run_attempt)
    print("Manifest schema:", 1)
    print("Manifest files:", len(files))
    print("Compiled migrations:", len(migrations))
    print("Archive:", archive_target.name)
    print("Checksum:", checksum_target.name)
    print("Archive SHA256:", digest)
    print("Archive bytes:", archive_target.stat().st_size)
    print("Manifest integrity: PASS")
    print("Release generation: PASS")


if __name__ == "__main__":
    main()
