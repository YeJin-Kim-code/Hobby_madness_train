from fixture import *

require(os.getuid() == 1000, "Non-root execution")

status = pathlib.Path("/proc/self/status").read_text()
require("NoNewPrivs:\t1" in status, "Privilege escalation blocked")
require("CapEff:\t0000000000000000" in status, "Capabilities removed")

mounts = pathlib.Path("/proc/mounts").read_text().splitlines()

def readonly(target):
    return any(
        line.split()[1] == target
        and "ro" in line.split()[3].split(",")
        for line in mounts
    )

require(readonly("/"), "Root filesystem read-only")
require(readonly("/probe"), "Probe mount read-only")
require(readonly("/source"), "Deployment source read-only")

interfaces = set(os.listdir("/sys/class/net"))
require(interfaces == {"lo"}, "External network isolated")

require(
    run_command(["bash", "-n", "/source/deploy-backend.sh"]).returncode == 0,
    "Deployment script syntax"
)

work = workspace()

try:
    require(work.parent == ROOT, "Isolated workspace")

    private = write_file(work / "private", "fixture-only")
    require(
        stat.S_IMODE(private.stat().st_mode) == 0o600,
        "Private fixture permissions"
    )

    try:
        write_file(private, "overwrite")
        raise RuntimeError("Overwrite unexpectedly allowed")
    except FileExistsError:
        pass

    require(private.read_text() == "fixture-only", "Fixture overwrite blocked")

    bindir = work / "bin"
    bindir.mkdir(mode=0o700)

    make_stub(bindir, "aws", 'printf "mock-aws\\n"')
    make_stub(bindir, "pm2", 'printf "mock-pm2\\n"')
    make_stub(bindir, "npm", 'exit 42')
    make_stub(bindir, "mysql", 'exit 43')

    env = stub_environment(bindir)

    require(
        run_command(["aws"], env).stdout.strip() == "mock-aws",
        "AWS test double"
    )
    require(
        run_command(["pm2"], env).stdout.strip() == "mock-pm2",
        "PM2 test double"
    )
    require(
        run_command(["npm"], env).returncode == 42,
        "Dependency failure test double"
    )
    require(
        run_command(["mysql"], env).returncode == 43,
        "Database failure test double"
    )
    require(
        not any(k.startswith("AWS_") for k in env),
        "AWS credential environment excluded"
    )

    sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    try:
        sock.bind(str(work / "rpc.sock"))
        require(
            stat.S_ISSOCK((work / "rpc.sock").stat().st_mode),
            "Real Unix socket fixture"
        )
    finally:
        sock.close()

finally:
    cleanup(work)

require(not work.exists(), "Temporary workspace cleanup")

print("Isolation harness tests: 18/18 PASS", flush=True)
