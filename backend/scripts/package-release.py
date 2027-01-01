#!/usr/bin/env python3

"""Create a backend release archive from compiled build output."""

import argparse
import gzip
import json
import os
import re
import stat
import tarfile
import tempfile
from pathlib import Path


MAX_ARCHIVE_BYTES = 100 * 1024 * 1024
MAX_INPUT_BYTES = 200 * 1024 * 1024
MAX_FILES = 10000
EXPECTED_MIGRATIONS = 11

ALLOWED_DIST_SUFFIXES = {
    ".js",
    ".cjs",
    ".mjs",
    ".json",
}

SAFE_COMPONENT = re.compile(
    r"^[A-Za-z0-9_][A-Za-z0-9_.-]*$"
)

FORBIDDEN_NAMES = {
    "node_modules",
    "tests",
    "test",
    "__tests__",
    "coverage",
    "secrets",
    "credentials",
    "certificates",
    "private",
    "fixtures",
    "mocks",
}


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def reject_link(path):
    metadata = path.lstat()

    require(
        not stat.S_ISLNK(metadata.st_mode),
        f"Symbolic link rejected: {path.name}",
    )

    attributes = getattr(
        metadata, "st_file_attributes", 0
    )

    reparse_flag = getattr(
        stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0
    )

    require(
        not attributes & reparse_flag,
        f"Reparse point rejected: {path.name}",
    )

    return metadata


def validate_component(name):
    require(
        SAFE_COMPONENT.fullmatch(name) is not None,
        f"Unsafe path component: {name}",
    )

    lower = name.lower()

    require(
        lower not in FORBIDDEN_NAMES
        and not lower.startswith(".")
        and not lower.endswith(".")
        and not lower.endswith(".test.js")
        and not lower.endswith(".spec.js"),
        f"Forbidden path component: {name}",
    )


def validate_file(path):
    metadata = reject_link(path)

    require(
        stat.S_ISREG(metadata.st_mode),
        f"Non-regular file rejected: {path.name}",
    )

    require(
        metadata.st_nlink == 1,
        f"Hard-linked file rejected: {path.name}",
    )

    return metadata.st_size


def read_json(path):
    validate_file(path)

    with path.open(
        "r", encoding="utf-8"
    ) as handle:
        return json.load(handle)


def collect_inputs(backend):
    reject_link(backend)

    require(
        backend.is_dir(),
        "Backend directory not found",
    )

    package_path = backend / "package.json"
    lock_path = backend / "package-lock.json"

    package = read_json(package_path)
    lock = read_json(lock_path)

    require(
        lock.get("lockfileVersion") == 3,
        "Expected npm lockfile version 3",
    )

    lock_root = lock.get("packages", {}).get("")

    require(
        isinstance(lock_root, dict),
        "Lockfile root package missing",
    )

    require(
        package.get("name") == lock_root.get("name"),
        "Package name mismatch",
    )

    require(
        package.get("version") == lock_root.get("version"),
        "Package version mismatch",
    )

    for field in (
        "dependencies",
        "devDependencies",
        "optionalDependencies",
        "peerDependencies",
    ):
        require(
            package.get(field, {})
            == lock_root.get(field, {}),
            f"Dependency manifest mismatch: {field}",
        )

    dist = backend / "dist"

    reject_link(dist)

    require(
        dist.is_dir(),
        "Compiled dist directory missing",
    )

    files = {
        "package.json": package_path,
        "package-lock.json": lock_path,
    }

    def walk(directory):
        for child in sorted(
            directory.iterdir(),
            key=lambda item: item.name,
        ):
            validate_component(child.name)
            metadata = reject_link(child)

            if stat.S_ISDIR(metadata.st_mode):
                walk(child)
                continue

            require(
                stat.S_ISREG(metadata.st_mode),
                "Unexpected compiled file type",
            )

            # Source maps and declarations are not
            # needed by the production runtime.
            if (
                child.name.endswith(".map")
                or child.name.endswith(".d.ts")
            ):
                continue

            require(
                child.suffix.lower()
                in ALLOWED_DIST_SUFFIXES,
                f"Unexpected compiled file: {child.name}",
            )

            validate_file(child)

            relative = child.relative_to(
                backend
            ).as_posix()

            require(
                relative not in files,
                "Duplicate archive entry",
            )

            files[relative] = child

    walk(dist)

    require(
        "dist/server.js" in files,
        "Compiled server entry point missing",
    )

    migrations = [
        name
        for name in files
        if name.startswith("dist/migrations/")
        and name.endswith(".js")
    ]

    require(
        len(migrations) == EXPECTED_MIGRATIONS,
        "Unexpected compiled migration count",
    )

    migration_sources = [
        name
        for name in files
        if name.endswith(
            "/migration-data-source.js"
        )
    ]

    require(
        len(migration_sources) == 1,
        "Expected compiled migration data source",
    )

    require(
        len(files) <= MAX_FILES,
        "Too many package files",
    )

    folded_names = [
        name.casefold() for name in files
    ]

    require(
        len(set(folded_names)) == len(files),
        "Case-insensitive archive path collision",
    )

    total_bytes = sum(
        validate_file(path)
        for path in files.values()
    )

    require(
        0 < total_bytes <= MAX_INPUT_BYTES,
        "Package input size outside allowed range",
    )

    return files, migrations, total_bytes


def write_archive(files, output):
    require(
        output.name.endswith(".tar.gz"),
        "Expected .tar.gz output",
    )

    require(
        output.parent.is_dir(),
        "Output directory must already exist",
    )

    require(
        not os.path.lexists(output),
        "Output already exists",
    )

    fd, temp_name = tempfile.mkstemp(
        prefix=".backend-package-",
        suffix=".tmp",
        dir=output.parent,
    )

    os.close(fd)
    temporary = Path(temp_name)

    try:
        with temporary.open("wb") as raw:
            with gzip.GzipFile(
                filename="",
                mode="wb",
                fileobj=raw,
                mtime=0,
            ) as compressed:
                with tarfile.open(
                    fileobj=compressed,
                    mode="w",
                    format=tarfile.PAX_FORMAT,
                ) as archive:

                    for name, path in sorted(
                        files.items()
                    ):
                        size = validate_file(path)

                        info = tarfile.TarInfo(name)
                        info.size = size
                        info.mode = 0o644
                        info.uid = 0
                        info.gid = 0
                        info.uname = ""
                        info.gname = ""
                        info.mtime = 0

                        with path.open("rb") as handle:
                            archive.addfile(
                                info, handle
                            )

        require(
            0 < temporary.stat().st_size
            <= MAX_ARCHIVE_BYTES,
            "Archive size outside allowed range",
        )

        with tarfile.open(
            temporary, "r:gz"
        ) as archive:

            members = archive.getmembers()

            require(
                len(members) == len(files),
                "Archive entry count mismatch",
            )

            require(
                all(
                    member.isfile()
                    for member in members
                ),
                "Unexpected archive entry type",
            )

            require(
                sorted(
                    member.name
                    for member in members
                ) == sorted(files),
                "Archive inventory mismatch",
            )

            require(
                all(
                    member.size
                    == files[member.name].stat().st_size
                    for member in members
                ),
                "Archive member size mismatch",
            )

        # Publish without replacing an existing file.
        os.link(temporary, output)

    finally:
        temporary.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(
        description=__doc__
    )

    parser.add_argument(
        "--backend",
        required=True,
        type=Path,
    )

    parser.add_argument(
        "--output",
        required=True,
        type=Path,
    )

    args = parser.parse_args()

    backend = args.backend.absolute()
    output = args.output.absolute()

    require(
        not output.is_relative_to(backend),
        "Archive output must be outside backend",
    )

    files, migrations, total_bytes = (
        collect_inputs(backend)
    )

    write_archive(files, output)

    print("Archive created: PASS")
    print("Packaged files:", len(files))
    print("Compiled migrations:", len(migrations))
    print("Input bytes:", total_bytes)
    print("Archive bytes:", output.stat().st_size)
    print("Archive inventory verification: PASS")


if __name__ == "__main__":
    main()
