import os
import re
import json
import copy
import stat
import socket
import hashlib
import pathlib
import tempfile
import subprocess
import shutil
import datetime
import fcntl
import time

P = pathlib.Path
SOURCE_HASH = "30883ccba5b2e39f7126ef058db33a6aa23fe57d3f112c7d3d917e15098c1a5d"
HOME = P("/home/ec2-user")
NODE = shutil.which("node")
count = 0
os.umask(0o077)

def ck(ok, msg):
    if not ok:
        raise RuntimeError(msg)

def sha(data):
    return hashlib.sha256(data).hexdigest()

def write(p, data):
    p.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    if isinstance(data, str):
        data = data.encode()
    p.write_bytes(data)
    p.chmod(0o600)
    return p

def dump(p, data):
    return write(p, json.dumps(data, sort_keys=True))

def ticks(pid):
    return P(f"/proc/{pid}/stat").read_text().rsplit(")",1)[1].split()[19]

def stop(proc):
    if proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(timeout=3)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=3)

def extract(source, name):
    anchor = "\n" + name + "() {"
    ck(source.count(anchor) == 1, "function anchor")
    body = source.split(anchor,1)[1]
    boundary = re.search(r"\n[a-zA-Z_][a-zA-Z_0-9]*\(\) \{",body)
    ck(boundary is not None,"next function boundary")
    block = body[:boundary.start()]
    end = block.rfind("\n}")
    ck(end >= 0,"complete function")
    return name + "() {" + block[:end+2] + "\n"

sources = list(P("/source").rglob("deploy-backend.sh"))
ck(len(sources) == 1,"isolated deployment source")
source_path = sources[0]
ck(sha(source_path.read_bytes()) == SOURCE_HASH,"source integrity")
original = source_path.read_text()
retention = extract(original,"prune_old_releases")
ck(NODE is not None,"node runtime")
ck(os.geteuid() == 1000,"isolated UID")
ck(set(os.listdir("/sys/class/net")) == {"lo"},"network isolation")

legacy_entry = b"synthetic legacy entrypoint\n"
legacy_lock = b'{"name":"synthetic-legacy"}\n'

# Replace only the two fixed legacy fixture digests.
# All deletion, identity, history and filesystem checks remain intact.
for old,new in (
    ("9774eb20171c6c4e3bbc57a52efa98ca82c5256921c1ebfe3decb95eec5e57f8",
     sha(legacy_entry)),
    ("7eccbd495c6b02112cb2caa18b4873481a03be8a72075741dfde94ba35e308d8",
     sha(legacy_lock))
):
    ck(retention.count(old) == 2,"legacy digest anchor")
    retention = retention.replace(old,new)

syntax = subprocess.run(
    ["bash","-n","-c",retention],
    capture_output=True,text=True
)
ck(syntax.returncode == 0 and not syntax.stderr,"Bash syntax")

print("Exact retention function and isolated legacy digests: PASS",flush=True)

def inventory(path):
    result = {}
    for p in sorted(path.rglob("*")):
        key = str(p.relative_to(path))
        s = p.lstat()
        if p.is_symlink():
            result[key] = ("link",os.readlink(p),s.st_ino)
        elif p.is_file():
            result[key] = ("file",sha(p.read_bytes()),s.st_ino,
                           stat.S_IMODE(s.st_mode))
        elif p.is_dir():
            result[key] = ("dir",s.st_ino,stat.S_IMODE(s.st_mode))
        else:
            result[key] = ("special",s.st_ino)
    return result

def scenario(label,case):
    global count
    children = []
    sock = None

    with tempfile.TemporaryDirectory(
        prefix="day8-retention-",dir=HOME
    ) as temp:

        home = P(temp)
        root = home/".hobbystamp-deploy"
        state = root/"state"
        releases = root/"releases"
        history = state/"release-history"
        shared = root/"shared"/".env"
        legacy = home/".hobbystamp-200-8._b1in3zq"/"backend"
        current = root/"current"
        record = state/"transition.json"
        initial = state/"initial-rollback.json"
        lock = state/"deploy.lock"
        pmhome = home/".pm2"

        for p in (history,releases,legacy,pmhome):
            p.mkdir(parents=True,mode=0o700)

        write(shared,"NODE_ENV=production\n")
        write(lock,"")
        write(legacy/"dist/server.js",legacy_entry)
        write(legacy/"package-lock.json",legacy_lock)
        write(legacy/".env","NODE_ENV=production\n")

        leg = {
            "kind":"initial",
            "path":str(legacy),
            "release_id":None,
            "entrypoint_sha256":sha(legacy_entry),
            "lockfile_sha256":sha(legacy_lock)
        }

        dump(initial,{"fixture":"initial rollback"})
        initial_sha = sha(initial.read_bytes())

        def managed(n):
            commit = str(n)*40
            rid = commit[:12] + "-" + str(n) + "-1"
            p = releases/rid
            p.mkdir(mode=0o700)
            files = {
                "dist/server.js":
                    b"require('node:fs').writeFileSync(process.env.FIXTURE_READY_FILE || '/tmp/retention-unused-ready','READY');setInterval(()=>{},1000);\n",
                "package.json":
                    b'{"name":"retention-fixture"}\n',
                "package-lock.json":
                    b'{"lockfileVersion":3}\n'
            }
            entries = []
            for name,data in files.items():
                write(p/name,data)
                entries.append({
                    "path":name,
                    "size":len(data),
                    "sha256":sha(data)
                })

            manifest = {
                "schemaVersion":1,
                "releaseId":rid,
                "commitSha":commit,
                "runId":n,
                "runAttempt":1,
                "lockfileSha256":sha(files["package-lock.json"]),
                "files":entries
            }

            m = dump(p/"release-manifest.json",manifest)
            (p/"node_modules").mkdir(mode=0o700)
            (p/".env").symlink_to(shared)

            return {
                "kind":"managed",
                "path":str(p),
                "release_id":rid,
                "commit_sha":commit,
                "manifest_sha256":sha(m.read_bytes()),
                "entrypoint_sha256":sha(files["dist/server.js"]),
                "lockfile_sha256":sha(files["package-lock.json"]),
                "archive_sha256":sha(rid.encode())
            }

        oldest,spare,previous,active,unknown = [
            managed(n) for n in range(1,6)
        ]

        old_path = P(oldest["path"])
        spare_path = P(spare["path"])
        previous_path = P(previous["path"])
        active_path = P(active["path"])
        unknown_path = P(unknown["path"])

        current.symlink_to(active_path)

        sentinel = write(home/"outside-sentinel","DO NOT DELETE\n")
        quarantine = releases/".retired-interrupted-fixture"
        quarantine.mkdir(mode=0o700)
        write(quarantine/"remaining-file","interrupted cleanup\n")

        try:
            daemon = subprocess.Popen(
                [NODE,"-e","setInterval(()=>{},1000)",
                 "PM2 God Daemon"],
                cwd=pmhome,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL
            )
            children.append(daemon)

            ready_file = home/"active-process.ready"

            ck(not ready_file.exists(),
               "fresh readiness signal")

            app = subprocess.Popen(
                [NODE,str(active_path/"dist/server.js")],
                cwd=active_path,
                env={
                    **os.environ,
                    "FIXTURE_READY_FILE":str(ready_file)
                },
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL
            )
            children.append(app)

            deadline = time.monotonic() + 10.0

            while time.monotonic() < deadline:
                ck(app.poll() is None,
                   "active process exited before readiness")

                if ready_file.exists():
                    if ready_file.read_text() == "READY":
                        break

                time.sleep(0.025)
            else:
                raise RuntimeError(
                    "active process startup timeout"
                )

            ck(app.poll() is None,
               "active process ready")

            ck(
                P(f"/proc/{app.pid}/cwd").resolve()
                == active_path,
                "ready process cwd"
            )

            ck(
                P(f"/proc/{app.pid}/exe").resolve()
                == P(NODE).resolve(),
                "ready process executable"
            )

            write(pmhome/"pm2.pid",str(daemon.pid))
            sock = socket.socket(socket.AF_UNIX,socket.SOCK_STREAM)
            sock.bind(str(pmhome/"rpc.sock"))
            sock.listen(1)

            proc = {
                "name":"hobbystamp-backend",
                "pid":app.pid,
                "start_ticks":ticks(app.pid),
                "daemon_pid":daemon.pid,
                "daemon_start_ticks":ticks(daemon.pid),
                "status":"online"
            }

            def terminal(old,new,day):
                stamp = datetime.datetime(
                    2026,12,day,tzinfo=datetime.timezone.utc
                ).isoformat()

                return {
                    "schema_version":1,
                    "phase":"HEALTH_VERIFIED",
                    "created_at":stamp,
                    "previous":copy.deepcopy(old),
                    "previous_link":old["path"],
                    "target":copy.deepcopy(new),
                    "initial_rollback_sha256":initial_sha,
                    "new_process":copy.deepcopy(proc),
                    "health":{
                        "result":"PASS",
                        "consecutive_passes":2,
                        "verified_at":stamp
                    }
                }

            histories = [
                terminal(leg,oldest,1),
                terminal(oldest,spare,2),
                terminal(spare,previous,3)
            ]

            for h in histories:
                dump(
                    history/(h["target"]["release_id"]+".json"),
                    h
                )

            journal = terminal(previous,active,4)
            dump(record,journal)

            mode = "deploy"
            health_ready = 1
            lock_held = 1
            expected_rc = 0
            expected_removed = 1

            if case == "unknown":
                for p in history.iterdir():
                    p.unlink()
                expected_removed = 0

            elif case == "symlink":
                (old_path/"outside-link").symlink_to(sentinel)

            elif case == "tampered":
                write(old_path/"dist/server.js","tampered\n")
                expected_rc = 1

            elif case == "active_tampered":
                ck(app.poll() is None,
                   "active process alive before tampering")

                ck(ready_file.read_text() == "READY",
                   "entrypoint already executed")

                write(active_path/"dist/server.js","tampered\n")

                ck(app.poll() is None,
                   "active process alive after tampering")

                expected_rc = 1

            elif case == "previous_tampered":
                write(previous_path/"dist/server.js","tampered\n")
                expected_rc = 1

            elif case == "live":
                child = subprocess.Popen(
                    [NODE,"-e","setInterval(()=>{},1000)"],
                    cwd=old_path,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL
                )
                children.append(child)
                ck(P(f"/proc/{child.pid}/cwd").resolve() ==
                   old_path,"candidate process cwd")
                expected_rc = 1

            elif case == "hardlink":
                os.link(sentinel,old_path/"unsafe-hardlink")
                expected_rc = 1

            elif case == "bad_history":
                write(
                    history/(oldest["release_id"]+".json"),
                    '{"schema_version":1,"schema_version":1}'
                )
                expected_rc = 1

            elif case == "unfinished":
                journal["phase"] = "PM2_STARTED"
                dump(record,journal)
                expected_rc = 1

            elif case == "unhealthy":
                health_ready = 0
                expected_rc = 1

            elif case == "no_lock":
                lock_held = 0
                expected_rc = 1

            elif case == "rollback":
                mode = "rollback"
                expected_rc = 1

            if expected_rc != 0:
                expected_removed = 0

            protected = [
                active_path,previous_path,spare_path,
                unknown_path,legacy,quarantine
            ]

            snapshots = {
                p:inventory(p) for p in protected
            }

            old_snapshot = inventory(old_path)
            shared_snapshot = shared.read_bytes()
            sentinel_snapshot = sentinel.read_bytes()
            state_snapshot = inventory(state)
            current_inode = current.lstat().st_ino
            current_target = os.readlink(current)

            script = home/"run-retention.sh"

            shell = """#!/bin/bash
set -Eeuo pipefail
umask 077
export PATH=/usr/bin:/bin:/usr/local/bin
export LC_ALL=C
deployment_home="$1"
deployment_root="$deployment_home/.hobbystamp-deploy"
state_directory="$deployment_root/state"
lock_path="$state_directory/deploy.lock"
release_id="$2"
commit_sha="$3"
archive_sha256="$4"
NODE_EXECUTABLE="$5"
EXPECTED_USER="$(id -un)"
mode="$6"
health_ready="$7"
lock_held="$8"
transition_ready=1
rollback_status=NOT_REQUIRED
lock_fd=
""" + retention + """
if [[ "$lock_held" == 1 ]]; then
    exec {lock_fd}>>"$lock_path"
    flock -n "$lock_fd"
fi
prune_old_releases
"""

            write(script,shell)

            def invoke():
                return subprocess.run(
                    [
                        "bash",str(script),str(home),
                        active["release_id"],
                        active["commit_sha"],
                        active["archive_sha256"],
                        NODE,mode,str(health_ready),str(lock_held)
                    ],
                    capture_output=True,text=True,timeout=30
                )

            result = invoke()

            try:
                ck(result.returncode == expected_rc,
                   "unexpected return code")

                ck(not result.stderr,"unexpected stderr")

                if expected_rc == 0:
                    ck("Release cleanup: PASS" in result.stdout,
                       "retention success marker")
                    ck(
                        f"Historical releases removed: {expected_removed}"
                        in result.stdout,
                        "exact deletion count"
                    )

                if expected_removed:
                    ck(not os.path.lexists(old_path),
                       "eligible release removed")
                else:
                    ck(inventory(old_path) == old_snapshot,
                       "candidate preserved")

                for p,before in snapshots.items():
                    ck(p.is_dir() and inventory(p) == before,
                       "protected release changed: "+str(p))

                ck(current.lstat().st_ino == current_inode,
                   "current link inode")
                ck(os.readlink(current) == current_target,
                   "current link target")
                ck(current.resolve() == active_path,
                   "active release unchanged")

                ck(inventory(state) == state_snapshot,
                   "transition and history preserved")
                ck(shared.read_bytes() == shared_snapshot,
                   "shared configuration preserved")
                ck(sentinel.read_bytes() == sentinel_snapshot,
                   "outside file preserved")
                ck(app.poll() is None,"active process preserved")
                ck(daemon.poll() is None,"daemon preserved")
                ck(ticks(app.pid) == proc["start_ticks"],
                   "active process identity")

                ck(
                    sorted(p.name for p in releases.glob(".retired-*"))
                    == [quarantine.name],
                    "no unexpected quarantine leftovers"
                )

                if case == "repeat":
                    second = invoke()
                    ck(second.returncode == 0,
                       "second retention exit")
                    ck("Historical releases removed: 0" in second.stdout,
                       "idempotent deletion")
                    for p,before in snapshots.items():
                        ck(inventory(p) == before,
                           "repeat protected release")
                    ck(inventory(state) == state_snapshot,
                       "repeat history preserved")

                with lock.open("r") as fd:
                    fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)

            except Exception:
                print(label+": FAIL",flush=True)
                print("Exit:",result.returncode,flush=True)
                print(result.stdout+result.stderr,flush=True)
                raise

            count += 1
            print(label+": PASS",flush=True)

        finally:
            if sock is not None:
                sock.close()
            for child in reversed(children):
                stop(child)

scenario("Only eligible historical release removed","normal")
scenario("Repeated cleanup is idempotent","repeat")
scenario("Unknown releases retained without history","unknown")
scenario("External symlink target preserved","symlink")
scenario("Tampered deletion candidate retained","tampered")
scenario("Tampered active release blocks cleanup","active_tampered")
scenario("Tampered previous release blocks cleanup","previous_tampered")
scenario("Live process release retained","live")
scenario("Hardlink candidate rejected","hardlink")
scenario("Invalid history blocks cleanup","bad_history")
scenario("Unfinished deployment blocks cleanup","unfinished")
scenario("Unhealthy deployment blocks cleanup","unhealthy")
scenario("Missing deployment lock blocks cleanup","no_lock")
scenario("Rollback mode blocks cleanup","rollback")
scenario("Interrupted cleanup quarantine preserved","quarantine")

ck(count == 15,"registered test count")
ck(sha(source_path.read_bytes()) == SOURCE_HASH,
   "production source preserved")

print("Release retention integration tests: 15/15 PASS",flush=True)
