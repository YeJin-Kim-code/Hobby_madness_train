import datetime, json, os, pathlib, re, subprocess, sys, tempfile, textwrap
from unittest.mock import patch
workflow=pathlib.Path(sys.argv[1]).read_text()
runtime=textwrap.dedent(re.search(r"(?ms)^          python3 -B <<'ROLLBACK_PY'\n(.*?)^          ROLLBACK_PY$",workflow).group(1))
ns={"__name__":"isolated"}
exec(compile(runtime,"generated_rollback","exec"),ns)
assert ns["ROLLBACK_DISPATCH_ENABLED"] is True
assert ns["SSM_DOCUMENT_VERSION"]=="2" and ns["SSM_DOCUMENT_SHA256"]=="4704bdfae7af02d184b320609d6f3192d771a3bac7d17fbfeefc3cf20cf5e5a9"
env=dict(GITHUB_REPOSITORY_ID="1236020737",GITHUB_REF="refs/heads/main",GITHUB_EVENT_NAME="workflow_dispatch",
    DEPLOY_ENABLED="true",ROLLBACK_CONFIRMATION="ROLLBACK",GITHUB_RUN_ATTEMPT="1",GITHUB_RUN_ID="123",
    AWS_REGION="ap-northeast-2",AWS_ROLE_ARN="arn:aws:iam::719535286551:role/HobbyStampBackendDeployRole",
    BACKEND_INSTANCE_ID="i-0ee900f3c776318eb")
session=dict(AWS_REGION="ap-northeast-2",AWS_ACCESS_KEY_ID="synthetic",AWS_SECRET_ACCESS_KEY="synthetic",AWS_SESSION_TOKEN="synthetic")
cid="12345678-1234-1234-1234-123456789abc"; inst=env["BACKEND_INSTANCE_ID"]; doc="HobbyStampBackendDeploy"
sent=dict(CommandId=cid,DocumentName=doc,DocumentVersion="2",InstanceIds=[inst],Targets=[],Parameters={"Operation":["rollback"]})
proof=("Previous release rollback: PASS\nRollback process identity: PASS\nRollback health and readiness: PASS\n"
       "Transition state: ROLLBACK_VERIFIED\n")
stdout=proof+"\n===== Deployment Summary =====\nMODE=rollback\nRESULT=SUCCESS\nEXIT_CODE=0\nFAILED_STAGE=NOT_APPLICABLE\nCOMMIT_SHA=NOT_APPLICABLE\nRELEASE_ID=NOT_APPLICABLE\nARCHIVE_SHA256=NOT_APPLICABLE\nROLLBACK_STATUS=SUCCESS\nDURATION_SECONDS=42\n"
inv=dict(CommandId=cid,InstanceId=inst,DocumentName=doc,DocumentVersion="2",PluginName="guardedBackendOperation",
         Status="Success",StatusDetails="Success",ResponseCode=0,StandardOutputContent=stdout)
count=0
def test(label, phase, *, enabled=True, overrides=None, events=(), ok=False, expected_calls=0,
         seconds=900, limit=3900, refresh_ok=True, expected_refreshes=0, command=cid):
    global count
    calls=[]; refreshes=[]; clock=[0.]; events=list(events); current=session.copy()
    def refresh():
        refreshes.append(True)
        if not refresh_ok: raise RuntimeError("synthetic failure")
        return session.copy(),datetime.datetime.now(datetime.timezone.utc)+datetime.timedelta(seconds=900)
    def aws(argv,**kw):
        calls.append(argv)
        assert kw["env"]["AWS_MAX_ATTEMPTS"]=="1" and kw["capture_output"] and kw["timeout"]<=50
        assert argv[:11]==["aws","--no-cli-pager","--region","ap-northeast-2","--endpoint-url",
            "https://ssm.ap-northeast-2.amazonaws.com","--cli-connect-timeout","10","--cli-read-timeout","35","ssm"]
        if phase=="send":
            assert argv[11:]==["send-command","--document-name",doc,"--document-version","2",
                "--document-hash",ns["SSM_DOCUMENT_SHA256"],"--document-hash-type","Sha256","--instance-ids",inst,
                "--parameters",'{"Operation":["rollback"]}',"--comment","HobbyStamp manual rollback 123",
                "--timeout-seconds","120","--max-concurrency","1","--max-errors","0","--output","json"]
        else:
            assert argv[11:]==["get-command-invocation","--command-id",cid,"--instance-id",inst,
                               "--plugin-name","guardedBackendOperation","--output","json"]
        event=events.pop(0) if events else (sent if phase=="send" else inv)
        if event=="timeout": raise subprocess.TimeoutExpired(argv,1)
        if event=="badjson": return subprocess.CompletedProcess(argv,0,"not JSON","")
        if isinstance(event,str): return subprocess.CompletedProcess(argv,1,"","An error occurred ("+event+")")
        return subprocess.CompletedProcess(argv,0,json.dumps({"Command":event} if phase=="send" else event),"")
    with tempfile.TemporaryDirectory() as tmp:
        output=pathlib.Path(tmp)/"output"
        with patch.dict(os.environ,{**env,**(overrides or {}),"GITHUB_OUTPUT":str(output)},clear=True),patch.dict(ns,{"ROLLBACK_DISPATCH_ENABLED":enabled,"SSM_WAIT_SECONDS":limit,"issue_oidc_session":lambda *_: (_ for _ in ()).throw(AssertionError("Unexpected OIDC"))}),patch.object(subprocess,"run",side_effect=aws),patch.object(ns["time"],"monotonic",side_effect=lambda:clock[0]),patch.object(ns["time"],"sleep",side_effect=lambda x:clock.__setitem__(0,clock[0]+x)):
            expiry=datetime.datetime.now(datetime.timezone.utc)+datetime.timedelta(seconds=seconds)
            try:
                if phase=="main": ns["run_rollback"]()
                elif phase=="send": assert ns["dispatch_rollback"](current,expiry)==cid
                else: assert ns["wait_for_rollback"](current,expiry,command,refresh)==42
            except (ns["DispatchError"],ns["InvocationError"]):
                assert not ok,label
            else: assert ok,label
        if ok:
            assert output.read_text()==(f"command_id={cid}\ncommand_dispatched=true\n" if phase=="send" else "rollback_verified=true\nrollback_duration_seconds=42\n"),label
        else: assert not output.exists(),label
    assert len(calls)==expected_calls,(label,len(calls))
    assert len(refreshes)==expected_refreshes,label
    count+=1; print(label+": PASS")
def send(**changes): return {**sent,**changes}
def reply(**changes): return {**inv,**changes}
def state(status,details): return reply(Status=status,StatusDetails=details,ResponseCode=-1,StandardOutputContent="")
test("Disabled main blocks OIDC and AWS","main",enabled=False)
test("Feature branch blocked","main",overrides={"GITHUB_REF":"refs/heads/feature"})
test("PR blocked","main",overrides={"GITHUB_EVENT_NAME":"pull_request"})
test("Disabled deployment blocked","main",overrides={"DEPLOY_ENABLED":"false"})
test("Unconfirmed rollback blocked","main",overrides={"ROLLBACK_CONFIRMATION":"wrong"})
test("Rerun attempt blocked","main",overrides={"GITHUB_RUN_ATTEMPT":"2"})
test("Wrong repository blocked","main",overrides={"GITHUB_REPOSITORY_ID":"0"})
test("Wrong role blocked","main",overrides={"AWS_ROLE_ARN":"wrong"})
test("Wrong region blocked","main",overrides={"AWS_REGION":"us-east-1"})
test("Wrong target blocked","main",overrides={"BACKEND_INSTANCE_ID":"wrong"})
test("Invalid run ID blocked","main",overrides={"GITHUB_RUN_ID":"0"})
test("Disabled send blocks AWS","send",enabled=False)
test("Exact rollback-only request","send",ok=True,expected_calls=1)
test("Empty parameter defaults accepted","send",events=[send(Parameters={"Operation":["rollback"],"CommitSha":[""],"ReleaseId":[""],"ArchiveSha256":[""]})],ok=True,expected_calls=1)
test("Nonempty deployment argument rejected","send",events=[send(Parameters={"Operation":["rollback"],"CommitSha":["a"*40]})],expected_calls=1)
test("Unexpected parameter rejected","send",events=[send(Parameters={"Operation":["rollback"],"Command":["x"]})],expected_calls=1)
test("Wrong operation rejected","send",events=[send(Parameters={"Operation":["deploy"]})],expected_calls=1)
test("Wrong document rejected","send",events=[send(DocumentName="other")],expected_calls=1)
test("Wrong document version rejected","send",events=[send(DocumentVersion="1")],expected_calls=1)
test("Wrong target rejected","send",events=[send(InstanceIds=["other"])],expected_calls=1)
test("Invalid command ID rejected","send",events=[send(CommandId="bad")],expected_calls=1)
test("Send timeout never resent","send",events=["timeout"],expected_calls=1)
test("Send denial never resent","send",events=["AccessDenied"],expected_calls=1)
test("Invalid send response never resent","send",events=["badjson"],expected_calls=1)
test("Expiring send credentials blocked","send",seconds=30)
test("Successful rollback and health evidence","wait",ok=True,expected_calls=1)
test("Pending and progress then success","wait",events=[state("Pending","Pending"),state("InProgress","In Progress"),inv],ok=True,expected_calls=3)
test("Eventual consistency then success","wait",events=["InvocationDoesNotExist",inv],ok=True,expected_calls=2)
test("Transient read retry","wait",events=["ThrottlingException",inv],ok=True,expected_calls=2)
test("Failed rollback","wait",events=[state("Failed","Failed")],expected_calls=1)
test("Execution timeout","wait",events=[state("TimedOut","Execution Timed Out")],expected_calls=1)
test("Delivery timeout","wait",events=[state("TimedOut","Delivery Timed Out")],expected_calls=1)
test("Cancelled command","wait",events=[state("Cancelled","Cancelled")],expected_calls=1)
test("Local wait deadline","wait",events=[state("Pending","Pending")]*4,limit=12,expected_calls=3)
test("Wrong invocation identity","wait",events=[reply(InstanceId="other")],expected_calls=1)
test("Wrong plugin","wait",events=[reply(PluginName="other")],expected_calls=1)
test("Nonzero exit code","wait",events=[reply(ResponseCode=1)],expected_calls=1)
test("Missing rollback health proof","wait",events=[reply(StandardOutputContent=stdout.replace("Rollback health and readiness: PASS\n",""))],expected_calls=1)
test("Deploy summary rejected","wait",events=[reply(StandardOutputContent=stdout.replace("MODE=rollback","MODE=deploy"))],expected_calls=1)
test("Failed rollback summary rejected","wait",events=[reply(StandardOutputContent=stdout.replace("ROLLBACK_STATUS=SUCCESS","ROLLBACK_STATUS=FAILED"))],expected_calls=1)
test("Unexpected release identity rejected","wait",events=[reply(StandardOutputContent=stdout.replace("RELEASE_ID=NOT_APPLICABLE","RELEASE_ID=other"))],expected_calls=1)
test("Truncated summary rejected","wait",events=[reply(StandardOutputContent="x"*24000)],expected_calls=1)
test("Polling credential refresh","wait",seconds=30,ok=True,expected_calls=1,expected_refreshes=1)
test("Polling renewal failure stops","wait",seconds=30,refresh_ok=False,expected_refreshes=1)
test("Disabled polling blocks AWS","wait",enabled=False)
assert count==45,count
print("Rollback tests: 45/45 PASS")


test("Repair: compact progress then success","wait",
     events=[state("InProgress","InProgress"),inv],
     ok=True,expected_calls=2)

test("Repair: pending compact progress success","wait",
     events=[state("Pending","Pending"),
             state("InProgress","InProgress"),inv],
     ok=True,expected_calls=3)

test("Repair: mixed progress representations","wait",
     events=[state("InProgress","In Progress"),
             state("InProgress","InProgress"),inv],
     ok=True,expected_calls=3)

test("Repair: unknown detail remains rejected","wait",
     events=[state("InProgress","unexpected")],
     expected_calls=1)

test("Repair: conflicting pending detail rejected","wait",
     events=[state("Pending","InProgress")],
     expected_calls=1)

test("Repair: compact progress then terminal failure","wait",
     events=[state("InProgress","InProgress"),
             state("Failed","Failed")],
     expected_calls=2)

assert count==51,count
print("Rollback tests: 51/51 PASS")
