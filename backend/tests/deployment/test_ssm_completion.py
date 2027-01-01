import ast, copy, datetime, io, json, os, pathlib, re, subprocess, sys, tempfile, textwrap, urllib.request
from unittest.mock import patch
workflow=pathlib.Path(sys.argv[1]).read_text()
code=textwrap.dedent(re.search(r"(?ms)^          python3 -B <<'OIDC_PY'\n(.*?)^          OIDC_PY$",workflow).group(1))
prefix,mark,main=code.partition("\ntry:\n")
assert mark and "SSM_DISPATCH_ENABLED = True" in prefix
assert main.index("command_id = dispatch_release(")<main.index("if command_id is not None:")<main.index("wait_for_invocation(")<main.index("session_env.clear()")
assert 'PRODUCTION_DEPLOYMENT_VERIFIED=PASS' in workflow
assert "cancel-command" not in code and "timeout-minutes: 90" in workflow and "timeout-minutes: 80" in workflow
ns={}
exec(compile(prefix,"<definitions>","exec"),ns)
wait=ns["wait_for_invocation"]; Error=ns["InvocationError"]
cid="12345678-1234-1234-1234-123456789abc"
commit="a"*40; release=commit[:12]+"-123-1"; sha="b"*64
instance="i-0ee900f3c776318eb"; doc="HobbyStampBackendDeploy"
receipt={"release_id":release,"archive_sha256":sha}
env=dict(GITHUB_REF="refs/heads/main",DEPLOY_ENABLED="true",ARTIFACT_VERIFIED="true",
         GITHUB_REPOSITORY_ID="1236020737",GITHUB_EVENT_NAME="push",AWS_REGION="ap-northeast-2",
         AWS_ROLE_ARN="arn:aws:iam::719535286551:role/HobbyStampBackendDeployRole",
         BACKEND_INSTANCE_ID=instance,GITHUB_SHA=commit,VERIFIED_RELEASE_ID=release,VERIFIED_ARCHIVE_SHA256=sha)
session=dict(AWS_REGION="ap-northeast-2",AWS_ACCESS_KEY_ID="synthetic",AWS_SECRET_ACCESS_KEY="synthetic",AWS_SESSION_TOKEN="synthetic-old")
summary=("\n===== Deployment Summary =====\nMODE=deploy\nRESULT=SUCCESS\nEXIT_CODE=0\n"
         "FAILED_STAGE=NOT_APPLICABLE\nCOMMIT_SHA="+commit+"\nRELEASE_ID="+release+
         "\nARCHIVE_SHA256="+sha+"\nROLLBACK_STATUS=NOT_REQUIRED\nDURATION_SECONDS=42\n")
success=dict(CommandId=cid,InstanceId=instance,DocumentName=doc,DocumentVersion="2",
             PluginName="guardedBackendOperation",Status="Success",StatusDetails="Success",ResponseCode=0,
             StandardOutputContent=summary,StandardErrorContent="")
def response(**kw): return {**success,**kw}
def state(status,detail): return response(Status=status,StatusDetails=detail,ResponseCode=-1,StandardOutputContent="")
pending=state("Pending","Pending")
progress=state("InProgress","In Progress")
count=0
def run(label, events, *, ok=False, enabled=True, limit=3900, expiry=900, renew="yes", expected_reads=None,
        expected_refresh=0, overrides=None, command=cid, initial_session=None):
    global count
    events=list(events); reads=[]; refreshes=[]; clock=[0.]
    current=dict(session if initial_session is None else initial_session)
    def monotonic(): return clock[0]
    def sleep(seconds): assert 0 < seconds <= 5; clock[0]+=seconds
    def refresh():
        refreshes.append(1)
        if renew=="fail": raise RuntimeError("secret diagnostic")
        new={**session,"AWS_SESSION_TOKEN":"synthetic-new"}
        if renew=="invalid": new["AWS_SESSION_TOKEN"]=""
        return new,datetime.datetime.now(datetime.timezone.utc)+datetime.timedelta(seconds=900)
    def aws(argv, **kw):
        reads.append(argv)
        assert argv==["aws","--no-cli-pager","--region","ap-northeast-2","--endpoint-url",
                     "https://ssm.ap-northeast-2.amazonaws.com","--cli-connect-timeout","10","--cli-read-timeout","35",
                     "ssm","get-command-invocation","--command-id",cid,"--instance-id",instance,
                     "--plugin-name","guardedBackendOperation","--output","json"]
        assert kw["env"]["AWS_MAX_ATTEMPTS"]=="1" and kw["env"]["AWS_SESSION_TOKEN"]==("synthetic-new" if refreshes else "synthetic-old")
        assert 0 < kw["timeout"] <= 50 and kw["capture_output"] and not kw["check"] and not kw.get("shell",False)
        event=events.pop(0) if events else pending
        if event=="timeout": raise subprocess.TimeoutExpired(argv,1)
        if event=="network": raise OSError("synthetic")
        if event=="badjson": return subprocess.CompletedProcess(argv,0,"INVALID","")
        if isinstance(event,str): return subprocess.CompletedProcess(argv,1,"","An error occurred ("+event+")")
        return subprocess.CompletedProcess(argv,0,json.dumps(event),"")
    with tempfile.TemporaryDirectory() as tmp:
        out=pathlib.Path(tmp)/"output"
        with patch.dict(os.environ,{**env,**(overrides or {}),"GITHUB_OUTPUT":str(out)},clear=True),patch.dict(ns,{"SSM_DISPATCH_ENABLED":enabled,"SSM_WAIT_SECONDS":limit}),patch.object(subprocess,"run",side_effect=aws),patch.object(ns["time"],"monotonic",side_effect=monotonic),patch.object(ns["time"],"sleep",side_effect=sleep):
            try: result=wait(current,datetime.datetime.now(datetime.timezone.utc)+datetime.timedelta(seconds=expiry),command,receipt,refresh)
            except Error: assert not ok,label
            else: assert ok and result==42,label
        if ok: assert out.read_text()=="deployment_verified=true\ndeployment_duration_seconds=42\n"
        else: assert not out.exists(),label
    if expected_reads is not None: assert len(reads)==expected_reads,(label,len(reads))
    assert len(refreshes)==expected_refresh,label
    count+=1; print(label+": PASS")
run("Successful verified summary",[success],ok=True,expected_reads=1)
run("Pending InProgress Success",[pending,progress,success],ok=True,expected_reads=3)
run("Delayed then success",[state("Delayed","Delayed"),success],ok=True,expected_reads=2)
run("Initial eventual consistency",[ "InvocationDoesNotExist",success],ok=True,expected_reads=2)
run("Invocation missing after observation",[pending,"InvocationDoesNotExist"],expected_reads=2)
run("Missing invocation window exhausted",["InvocationDoesNotExist"]*20,expected_reads=19)
run("Read throttling recovery",["ThrottlingException",success],ok=True,expected_reads=2)
run("Read timeout recovery",["timeout",success],ok=True,expected_reads=2)
run("Read network recovery",["network",success],ok=True,expected_reads=2)
run("Transient retry budget exhausted",["InternalServerError"]*6,expected_reads=6)
run("Read access denied",["AccessDeniedException"],expected_reads=1)
run("Read expired token fails closed",["ExpiredToken"],expected_reads=1)
run("Terminal failed",[state("Failed","Failed")],expected_reads=1)
run("Terminal cancelled",[state("Cancelled","Cancelled")],expected_reads=1)
run("Delivery timed out",[state("TimedOut","Delivery Timed Out")],expected_reads=1)
run("Execution timed out",[state("TimedOut","Execution Timed Out")],expected_reads=1)
run("Undeliverable",[state("Failed","Undeliverable")],expected_reads=1)
run("Terminated",[state("Cancelled","Terminated")],expected_reads=1)
run("Cancelling then cancelled",[state("Cancelling","Cancelling"),state("Cancelled","Cancelled")],expected_reads=2)
run("Unknown status",[state("Unrecognized","Unrecognized")],expected_reads=1)
run("Unknown detail",[state("InProgress","unexpected")],expected_reads=1)
run("Malformed JSON",["badjson"],expected_reads=1)
run("Wrong command ID",[response(CommandId="other")],expected_reads=1)
run("Wrong instance",[response(InstanceId="other")],expected_reads=1)
run("Wrong document",[response(DocumentName="other")],expected_reads=1)
run("Wrong document version",[response(DocumentVersion="1")],expected_reads=1)
run("Wrong plugin",[response(PluginName="other")],expected_reads=1)
run("Success with nonzero response code",[response(ResponseCode=1)],expected_reads=1)
run("Success with boolean response code",[response(ResponseCode=False)],expected_reads=1)
run("Success with conflicting details",[response(StatusDetails="Failed")],expected_reads=1)
run("Success without summary",[response(StandardOutputContent="")],expected_reads=1)
run("Success with truncated summary",[response(StandardOutputContent="x"*24000)],expected_reads=1)
run("Duplicate summary",[response(StandardOutputContent=summary+summary)],expected_reads=1)
run("Wrong release",[response(StandardOutputContent=summary.replace(release,"other"))],expected_reads=1)
run("Wrong checksum",[response(StandardOutputContent=summary.replace(sha,"c"*64))],expected_reads=1)
run("Wrong commit",[response(StandardOutputContent=summary.replace(commit,"c"*40))],expected_reads=1)
run("Rollback not deployment success",[response(StandardOutputContent=summary.replace("MODE=deploy","MODE=rollback"))],expected_reads=1)
run("Recovered not deployment success",[response(StandardOutputContent=summary.replace("RESULT=SUCCESS","RESULT=RECOVERED"))],expected_reads=1)
run("Unexpected summary field",[response(StandardOutputContent=summary+"EXTRA=1\n")],expected_reads=1)
run("Invalid duration",[response(StandardOutputContent=summary.replace("SECONDS=42","SECONDS=3601"))],expected_reads=1)
run("Local deadline bounded",[pending]*5,limit=12,expected_reads=3)
run("Production gate blocks polling",[],enabled=False,expected_reads=0)
run("Malformed command ID blocks polling",[],command="bad",expected_reads=0)
run("Feature branch blocks polling",[],overrides={"GITHUB_REF":"refs/heads/feature"},expected_reads=0)
run("Mismatched verified release blocks polling",[],overrides={"VERIFIED_RELEASE_ID":"wrong"},expected_reads=0)
run("Missing credential blocks polling",[],initial_session={**session,"AWS_SESSION_TOKEN":""},expected_reads=0)
run("Expiring credentials renewed",[success],expiry=30,ok=True,expected_refresh=1,expected_reads=1)
run("Credential renewal failure stops",[],expiry=30,renew="fail",expected_refresh=1,expected_reads=0)
run("Invalid renewed credentials stop",[],expiry=30,renew="invalid",expected_refresh=1,expected_reads=0)
run("Insufficient renewal window stops",[],expiry=30,limit=60,expected_reads=0)
# Test actual shared OIDC acquisition helper twice with fake GitHub HTTP and STS.
def oidc_test(label, wrong_account=False, wrong_role=False, expired=False, redirect=False):
    global count
    calls=[]; tokens=[]
    base={"AWS_REGION":"ap-northeast-2","AWS_CONFIG_FILE":"/synthetic/config"}
    name="hobbystamp-cd-123-1"
    def open_token(request,timeout):
        assert timeout==20 and "audience=sts.amazonaws.com" in request.full_url
        token=f"header.payload{len(tokens)}.signature"; tokens.append(token)
        return io.BytesIO(json.dumps({"value":token}).encode())
    class Opener:
        open=staticmethod(open_token)
    def aws(args, passed_env):
        calls.append(args[:2])
        if args[:2]==["sts","assume-role-with-web-identity"]:
            assert passed_env==base and args[-2:]==["--duration-seconds","900"]
            token_path=pathlib.Path(args[args.index("--web-identity-token")+1].removeprefix("file://"))
            assert token_path.read_text()==tokens[-1] and token_path.stat().st_mode & 0o777 == 0o600
            return {"Credentials":{"AccessKeyId":"fake-access","SecretAccessKey":"fake-secret","SessionToken":"fake-session",
                "Expiration":(datetime.datetime.now(datetime.timezone.utc)+datetime.timedelta(seconds=60 if expired else 900)).isoformat()}}
        assert passed_env["AWS_SESSION_TOKEN"]=="fake-session"
        return {"Account":"0" if wrong_account else "719535286551",
                "Arn":"wrong" if wrong_role else "arn:aws:sts::719535286551:assumed-role/HobbyStampBackendDeployRole/"+name}
    with tempfile.TemporaryDirectory() as tmp,patch.dict(os.environ,{**env,"ACTIONS_ID_TOKEN_REQUEST_URL":"https://token.actions.githubusercontent.com/path" if not redirect else "https://wrong.example/path","ACTIONS_ID_TOKEN_REQUEST_TOKEN":"synthetic"},clear=True),patch.object(urllib.request,"build_opener",return_value=Opener()),patch.dict(ns,{"aws_json":aws,"mask":lambda _:None}):
        root=pathlib.Path(tmp)
        try:
            first,ex=ns["issue_oidc_session"](base,root,name)
            assert not (wrong_account or wrong_role or expired or redirect)
            second,ex=ns["issue_oidc_session"](base,root,name)
            assert first==second and len(tokens)==2 and len(calls)==4
            assert not (root/"oidc-token").exists()
        except RuntimeError:
            assert wrong_account or wrong_role or expired or redirect
        assert not (root/"oidc-token").exists()
    count+=1;print(label+": PASS")
oidc_test("Fresh OIDC token and identity on each renewal")
oidc_test("Renewal rejects wrong account",wrong_account=True)
oidc_test("Renewal rejects wrong role",wrong_role=True)
oidc_test("Renewal rejects short lifetime",expired=True)
oidc_test("Renewal rejects unexpected token endpoint",redirect=True)
assert count==55,count
print("SSM completion tests: 55/55 PASS")


run("Repair: compact progress then success",
    [state("InProgress","InProgress"),success],
    ok=True,expected_reads=2)

run("Repair: pending compact progress success",
    [pending,state("InProgress","InProgress"),success],
    ok=True,expected_reads=3)

run("Repair: mixed progress representations",
    [progress,state("InProgress","InProgress"),success],
    ok=True,expected_reads=3)

run("Repair: unknown detail remains rejected",
    [state("InProgress","unexpected")],
    expected_reads=1)

run("Repair: conflicting pending detail rejected",
    [state("Pending","InProgress")],
    expected_reads=1)

run("Repair: compact progress then terminal failure",
    [state("InProgress","InProgress"),state("Failed","Failed")],
    expected_reads=2)

assert count==61,count
print("SSM completion tests: 61/61 PASS")
