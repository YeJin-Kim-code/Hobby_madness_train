import copy,fcntl,hashlib,json,os,pathlib,shutil,socket,stat,subprocess,sys,time,tempfile
P=pathlib.Path
probe=P("/source");source=probe/"deploy-backend.sh"
assert hashlib.sha256(source.read_bytes()).hexdigest()=="fe0e9efdf970686a6f665064101972f709aa682e266ec809b78cbbbd845bb702"
tmp=tempfile.TemporaryDirectory(dir="/home/ec2-user",prefix="health-rollback-")
home=P(tmp.name);root=home/'.hobbystamp-deploy';state=root/'state';current=root/'current'
pmhome=home/'.pm2';control=pmhome/'mock.json';calls=pmhome/'calls';config=root/'shared'/'ecosystem.config.cjs';record=state/'transition.json'
legacy=home/'.hobbystamp-200-8._b1in3zq'/'backend';previous=root/'releases'/('a'*12+'-123-1');target=root/'releases'/('b'*12+'-456-1')
node=shutil.which('node');user=subprocess.check_output(['id','-un'],text=True).strip()
def ck(ok,msg):
    if not ok:raise RuntimeError(msg)
def sub(s,a,b):
    ck(s.count(a)==1,'fixture anchor: '+a[:60]);return s.replace(a,b)
def sha(b):return hashlib.sha256(b).hexdigest()
def run(*args,**kw):return subprocess.run(args,capture_output=True,text=True,timeout=90,**kw)
os.umask(0o077);ck(os.geteuid()==1000 and not root.exists() and stat.S_IMODE(home.stat().st_mode)==0o700 and node,'isolation')
root.mkdir();pmhome.mkdir()
for d in ('state','shared','staging','releases'):(root/d).mkdir()
port=3000
srv=home/'server.cjs';srv.write_text(r"""
const http=require('node:http'),fs=require('node:fs'),cp=require('node:child_process');
const [port,mode,log,lock]=process.argv.slice(2);
let n=0;
http.createServer((req,res)=>{
 const held=cp.spawnSync('flock',['-n','-E','3',lock,'true']).status===3;
 fs.appendFileSync(log,JSON.stringify({mode,path:req.url,held})+'\n');
 let status=200;if(req.url==='/ready'){n++;if(mode==='healthfail'||(mode==='recover'&&n<=2)||(mode==='flap'&&n%2===0))status=503}
 if(req.url==='/health'&&mode==='dead')status=500;
 if(!held)status=500;
 const b=mode==='invalid'?'not json':JSON.stringify({status:req.url==='/health'?'ok':status===200?'ready':'not_ready'});
 function reply(){res.writeHead(status,{'Cache-Control':'no-store','Content-Type':'application/json','Content-Length':Buffer.byteLength(b)});res.end(b);}
 if(mode==='slow'&&req.url==='/ready')setTimeout(reply,2000);else reply();
}).listen(Number(port),'127.0.0.1');
""")
cert=home/'ca.pem';r=run(node,'-e','const {X509Certificate}=require("node:crypto");const c=require("node:tls").rootCertificates.find(x=>{const c=new X509Certificate(x);return c.ca&&Date.parse(c.validFrom)<Date.now()&&Date.parse(c.validTo)>Date.now()});if(!c)process.exit(1);process.stdout.write(c)')
ck(r.returncode==0 and 'BEGIN CERTIFICATE' in r.stdout,'synthetic CA');cert.write_text(r.stdout)
envtext='\n'.join(['DB_HOST=test.ap-northeast-2.rds.amazonaws.com','DB_PORT=3306','DB_USERNAME=test','DB_PASSWORD=SECRET_DO_NOT_PRINT','DB_DATABASE=hobbystamp','DB_SSL_CA_PATH='+str(cert),'JWT_SECRET=synthetic','JWT_ISSUER=test','JWT_AUDIENCE=test','FRONTEND_URL=https://example.invalid','NODE_ENV=production'])+'\n'
shared=root/'shared'/'.env';shared.write_text(envtext)
initial=state/'initial-rollback.json';initial.write_text('{"record":"fixture"}')
def make_release(p,commit=None):
    p.mkdir(parents=True);(p/'dist').mkdir();(p/'node_modules'/'dotenv').mkdir(parents=True)
    (p/'node_modules'/'dotenv'/'index.js').write_text(r'exports.parse=b=>Object.fromEntries(b.toString().trim().split(/\r?\n/).map(x=>{const i=x.indexOf("=");return [x.slice(0,i),x.slice(i+1)]}));')
    (p/'package.json').write_text(json.dumps({'dependencies':{'dotenv':'1.0.0'}}))
    (p/'package-lock.json').write_text('{"lockfileVersion":3}')
    (p/'dist'/'server.js').write_text('fixture server');(p/'dist'/'extra.js').write_text('fixture extra')
    if commit is None:(p/'.env').write_text(envtext)
    else:(p/'.env').symlink_to(shared)
    data={'kind':'initial' if commit is None else 'managed','path':str(p),'release_id':None if commit is None else p.name,
          'entrypoint_sha256':sha((p/'dist'/'server.js').read_bytes()),'lockfile_sha256':sha((p/'package-lock.json').read_bytes())}
    if commit:
        _,runid,attempt=p.name.split('-')
        entries=[{'path':n,'size':(p/n).stat().st_size,'sha256':sha((p/n).read_bytes())} for n in ('package.json','package-lock.json','dist/server.js','dist/extra.js')]
        m={'schemaVersion':1,'releaseId':p.name,'commitSha':commit,'runId':runid,'runAttempt':attempt,'lockfileSha256':data['lockfile_sha256'],'files':entries}
        raw=json.dumps(m).encode();(p/'release-manifest.json').write_bytes(raw);data.update(commit_sha=commit,manifest_sha256=sha(raw))
    return data
leg=make_release(legacy);prev=make_release(previous,'a'*40);tar=make_release(target,'b'*40);tar['archive_sha256']='0'*64
sock=socket.socket(socket.AF_UNIX);sock.bind(str(pmhome/'rpc.sock'))
mock=home/'mock-pm2';mock.write_text(r"""#!/usr/bin/env python3
import json,os,pathlib,signal,subprocess,sys,time
p=pathlib.Path(os.environ["PM2_HOME"]);f=p/"mock.json";d=json.loads(f.read_text());args=sys.argv[1:]
assert os.environ.get("NODE_ENV")=="production" and "AWS_ACCESS_KEY_ID" not in os.environ
with (p/"calls").open("a") as out:out.write(" ".join(args[:2])+"\n")
# Every PM2 call must occur while the independent exclusive lock is held.
assert subprocess.run(["flock","-n","-E","3",d["lock"],"true"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode==3
case=d["case"]
def save():f.write_text(json.dumps(d))
if args==["jlist"]:print(json.dumps(d["apps"]));sys.exit(0)
if args==["delete","7"]:
    if case=="deletefail":sys.exit(1)
    if case!="notremoved":
        pid=d["apps"][0]["pid"];os.kill(pid,signal.SIGTERM)
        for _ in range(100):
            try:
                if (pathlib.Path("/proc")/str(pid)/"stat").read_text().rsplit(")",1)[1].split()[0]=="Z":break
            except OSError:break
            time.sleep(.02)
        d["apps"]=[a for a in d["apps"] if a["name"]!="hobbystamp-backend"];save()
    sys.exit(0)
if args==["start",d["config"],"--only","hobbystamp-backend"]:
    if case=="startfail":sys.exit(1)
    env={"PATH":os.environ["PATH"],"HOME":os.environ["HOME"],"NODE_ENV":"production"}
    if case=="unsafeenv":env["DB_PASSWORD"]="SECRET_DO_NOT_PRINT"
    child=subprocess.Popen([d["node"],d["server"],str(d["port"]),case,d["http"],d["lock"]],cwd=d["target"] if case=="wrongcwd" else d["previous"],env=env,stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,start_new_session=True)
    d["newpid"]=child.pid
    d["apps"].append({"name":"hobbystamp-backend","pm_id":8,"pid":child.pid,"pm2_env":{"status":"online","exec_mode":"fork_mode","kill_timeout":15000,"pm_cwd":d["current"],"pm_exec_path":d["current"]+"/dist/server.js","env":{"SECRET":"SECRET_DO_NOT_PRINT"}}})
    if case=="otherchanged":d["apps"][0]["pid"]=333
    save();sys.exit(0)
sys.exit(5)
""");mock.chmod(0o700)
procs=[]
def launch(cwd,title):
    p=subprocess.Popen([node,'-e',f'process.title={json.dumps(title)};setInterval(()=>{{}},1000);'],cwd=cwd,env={'PATH':os.environ['PATH'],'HOME':str(home),'NODE_ENV':'production'},stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL);procs.append(p)
    for _ in range(100):
        if title.encode() in P(f'/proc/{p.pid}/cmdline').read_bytes():return p
        time.sleep(.02)
    raise RuntimeError('process not ready')
def stop(p):
    if p.poll() is None:p.terminate()
    p.wait(timeout=5)
def cleanup_new():
    if control.exists():
        pid=json.loads(control.read_text()).get('newpid')
        if pid:
            try:
                # Clean up only a live process whose command and user match the fixture.
                proc=P(f'/proc/{pid}')
                if proc.stat().st_uid!=os.geteuid() or str(srv).encode() not in (proc/'cmdline').read_bytes():return
                os.kill(pid,15)
                for _ in range(100):
                    try:
                        if (proc/'stat').read_text().rsplit(')',1)[1].split()[0]=='Z':break
                    except FileNotFoundError:break
                    time.sleep(.01)
            except ProcessLookupError:pass
            except FileNotFoundError:pass
try:
    daemon=launch(home,'PM2 v7.0.4: God Daemon (fixture)');(pmhome/'pm2.pid').write_text(str(daemon.pid))
    src=source.read_text()
    ck(src.endswith('case "$mode" in\n    deploy)\n        download_release_artifacts\n        verify_release_artifacts\n        prepare_release_directory\n        install_release_dependencies\n        connect_release_configuration\n        execute_release_migrations\n        record_release_transition\n        switch_current_release\n        switch_backend_process\n        verify_backend_health\n        [[ "$health_ready" == 1 ]] || fail 70 internal_error\n        ;;\n    rollback)\n        rollback_previous_release\n        [[ "$rollback_status" == SUCCESS ]] || fail 20 manual_rollback\n        ;;\n    *)\n        fail 2 command_dispatch\n        ;;\nesac\nexit 0\n'),'activated production entrypoint')
    r=run('bash','-n',str(source));ck(r.returncode==0 and not r.stderr,'original Bash syntax')
    f=sub(src,'deployment_home=/home/ec2-user','deployment_home="$TEST_HOME"')
    f=sub(f,'readonly NODE_EXECUTABLE=/usr/bin/node-22','readonly NODE_EXECUTABLE="$TEST_NODE"')
    f=sub(f,'readonly EXPECTED_USER=ec2-user','readonly EXPECTED_USER="$TEST_USER"')
    f=sub(f,'pm2_bin=$(type -P pm2) || return 5\n    [[ "$pm2_bin" == /usr/bin/pm2 && -x "$pm2_bin" ]] || return 5','pm2_bin="$TEST_PM2"')
    f=sub(f,'\nrun_preflight\n','\n: # preflight tested separately\n')
    for tag in ('HEALTH_PY','ROLLBACK_PY'):
        body=src.split("<<'"+tag+"'\n")[1].split('\n'+tag+'\n')[0]
        compile(body,tag,'exec')
        short=sub(sub(sub(body,'TOTAL_SECONDS=60.0','TOTAL_SECONDS=5.0'),'REQUEST_SECONDS=3.0','REQUEST_SECONDS=1.0'),'RETRY_SECONDS=2.0','RETRY_SECONDS=0.20')
        short=sub(short,'PORT=3000','PORT='+str(port))
        if tag=='ROLLBACK_PY':
            short=short.replace('9774eb20171c6c4e3bbc57a52efa98ca82c5256921c1ebfe3decb95eec5e57f8',leg['entrypoint_sha256']).replace('7eccbd495c6b02112cb2caa18b4873481a03be8a72075741dfde94ba35e308d8',leg['lockfile_sha256'])
        f=sub(f,body,short)
    f=sub(f,'case "$mode" in\n    deploy)\n        download_release_artifacts\n        verify_release_artifacts\n        prepare_release_directory\n        install_release_dependencies\n        connect_release_configuration\n        execute_release_migrations\n        record_release_transition\n        switch_current_release\n        switch_backend_process\n        verify_backend_health\n        [[ "$health_ready" == 1 ]] || fail 70 internal_error\n        ;;\n    rollback)\n        rollback_previous_release\n        [[ "$rollback_status" == SUCCESS ]] || fail 20 manual_rollback\n        ;;\n    *)\n        fail 2 command_dispatch\n        ;;\nesac\nexit 0\n','''stage_begin implementation_pending

if [[ "$mode" == deploy ]]; then
    release_directory="$deployment_root/releases/$release_id"
    transition_ready=1; link_switched=1; pm2_ready=1
    activation_attempted="$TEST_ACTIVATION"
    migration_rollback_safe="$TEST_SCHEMA"
    dependency_cache="$TEST_CACHE"
    download_dir="$TEST_DOWNLOAD"
    archive_path="$download_dir/$archive_name"
    checksum_path="$archive_path.sha256"
    verify_backend_health
    [[ "$health_ready" == 1 ]] || fail 70 internal_error
    exit 0
fi
if [[ "$mode" == rollback ]]; then
    rollback_previous_release
    exit 0
fi
fail 10 implementation_pending
''')
    fixture=home/'fixture.sh';fixture.write_text(f)
    r=run('bash','-n',str(fixture));ck(r.returncode==0 and not r.stderr,'fixture Bash syntax')
    print('Exact source, fixture-only dispatch, health and rollback syntax: PASS',flush=True)
    baseconf={'name':'hobbystamp-backend','cwd':str(current),'script':str(current/'dist/server.js'),'interpreter':node,'exec_mode':'fork','instances':1,'watch':False,'kill_timeout':15000,'env':{'NODE_ENV':'production'},'args':[],'node_args':[]}
    config.write_text('module.exports='+json.dumps({'apps':[baseconf]})+';')
    http=home/'http.jsonl';lock=state/'deploy.lock'
    def ticks(pid):return P(f'/proc/{pid}/stat').read_text().rsplit(')',1)[1].split()[19]
    def server(cwd,mode):
        child=subprocess.Popen([node,str(srv),str(port),mode,str(http),str(lock)],cwd=cwd,env={'PATH':os.environ['PATH'],'HOME':str(home),'NODE_ENV':'production'},stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        procs.append(child)
        for _ in range(160):
            ck(child.poll() is None,'fixture HTTP server exited')
            with socket.socket() as sock:
                sock.settimeout(.05)
                if sock.connect_ex(('127.0.0.1',port))==0:return child
            time.sleep(.025)
        raise RuntimeError('fixture HTTP server unavailable')
    count=0
    def test(label,case="normal",which="managed",phase="ROLLBACK_VERIFIED",
             rc=0,ops=("delete","start"),mutation=None,busy=False,extra=False):
        global count
        cleanup_new()
        dest=previous if which=="managed" else legacy
        if current.is_symlink():current.unlink()
        current.symlink_to(target)
        calls.write_text("")
        http.write_text("")
        prior=launch(dest,"fixture previous backend")
        pt=ticks(prior.pid)
        stop(prior)
        old=server(target,"normal")
        journal={
            "schema_version":1,
            "phase":"HEALTH_VERIFIED",
            "previous":copy.deepcopy(prev if which=="managed" else leg),
            "previous_link":str(dest),
            "target":copy.deepcopy(tar),
            "initial_rollback_sha256":sha(initial.read_bytes()),
            "process":{
                "name":"hobbystamp-backend","pid":prior.pid,
                "start_ticks":pt,"daemon_pid":daemon.pid,
                "daemon_start_ticks":ticks(daemon.pid),"status":"online"
            },
            "pm2_config_sha256":sha(config.read_bytes()),
            "previous_pm2_id":7,
            "new_process":{
                "name":"hobbystamp-backend","pid":old.pid,
                "pm2_id":7,"start_ticks":ticks(old.pid),
                "daemon_pid":daemon.pid,
                "daemon_start_ticks":ticks(daemon.pid),"status":"online"
            },
            "health":{"result":"PASS","consecutive_passes":2}
        }
        meta={
            "status":"online","exec_mode":"fork_mode",
            "kill_timeout":15000,"pm_cwd":str(current),
            "pm_exec_path":str(current/"dist/server.js")
        }
        ctl={
            "case":case,
            "apps":[
                {"name":"hobbystamp-backend","pm_id":7,
                 "pid":old.pid,"pm2_env":meta},
                {"name":"other-app","pm_id":4,"pid":222}
            ],
            "target":str(target),"previous":str(dest),
            "current":str(current),"node":node,
            "config":str(config),"server":str(srv),
            "port":port,"http":str(http),"lock":str(lock)
        }
        restore=[]
        guard=None
        try:
            if mutation=="file":
                p=dest/"dist/server.js"
                restore.append((p,p.read_bytes()))
                p.write_text("tampered fixture")
            elif mutation=="env":
                restore.append((shared,shared.read_bytes()))
                shared.write_text(envtext.replace(
                    "DB_DATABASE=hobbystamp",
                    "DB_DATABASE=wrong_database"
                ))
            elif mutation=="unfinished":
                journal["phase"]="ROLLBACK_PM2_START_INTENT"
                journal["rollback"]={"kind":"manual"}
            elif mutation=="unverified":
                journal["phase"]="HEALTH_FAILED"
                journal["health"]={"result":"FAIL","consecutive_passes":0}

            record.write_text(json.dumps(journal))
            raw=record.read_bytes()
            control.write_text(json.dumps(ctl))
            before=current.lstat().st_ino

            if busy:
                guard=lock.open("a")
                fcntl.flock(guard,fcntl.LOCK_EX|fcntl.LOCK_NB)

            args=["bash",str(fixture),"rollback"]
            if extra:args.append("--unexpected")

            r=run(*args,env={
                **os.environ,
                "TEST_HOME":str(home),
                "TEST_NODE":node,
                "TEST_PM2":str(mock),
                "TEST_USER":user,
                "AWS_ACCESS_KEY_ID":"SECRET_DO_NOT_PRINT"
            })

            res=json.loads(record.read_text())
            actual=[
                x.split(" ",1)[0]
                for x in calls.read_text().splitlines()
                if not x.startswith("jlist")
            ]

            try:
                ck(r.returncode==rc,"exit code")
                ck(f"EXIT_CODE={rc}\n" in r.stdout,"summary exit")
                ck(not r.stderr,"unexpected stderr")
                ck(actual==list(ops),"PM2 operation sequence")
                ck(res["phase"]==phase,"journal phase")
                ck("SECRET_DO_NOT_PRINT" not in
                   r.stdout+r.stderr+record.read_text(),"secret output")

                if rc==0:
                    ck("RESULT=SUCCESS\n" in r.stdout,"success result")
                    ck("ROLLBACK_STATUS=SUCCESS\n" in r.stdout,
                       "rollback success")
                    ck(current.resolve()==dest,"restored link")
                    ck(res["active_release"]==journal["previous"],
                       "active release")
                    b=res["rollback"]
                    ck(b["kind"]=="manual","manual provenance")
                    ck(b["health"]["result"]=="PASS" and
                       b["health"]["consecutive_passes"]==2,
                       "restored health")
                    pid=b["new_process"]["pid"]
                    ck(pid!=old.pid and old.poll() is not None,
                       "old process removed")
                    ck(P(f"/proc/{pid}/cwd").resolve()==dest,
                       "restored process cwd")
                    ck(P(f"/proc/{pid}/exe").resolve()==P(node).resolve(),
                       "restored executable")
                    ck(ticks(pid)==b["new_process"]["start_ticks"],
                       "restored process identity")
                    if case=="recover":
                        ck(b["health"]["attempts"]>=4,"readiness retry")
                elif rc==20:
                    ck("RESULT=FAILED\n" in r.stdout,"failed result")
                    ck("FAILED_STAGE=manual_rollback\n" in r.stdout,
                       "manual failure stage")
                    ck("ROLLBACK_STATUS=FAILED\n" in r.stdout,
                       "failed rollback status")
                elif rc==3:
                    ck("FAILED_STAGE=deployment_lock_busy\n" in r.stdout,
                       "lock conflict")
                elif rc==2:
                    ck("FAILED_STAGE=command_dispatch\n" in r.stdout,
                       "argument rejection")

                if not ops:
                    ck(record.read_bytes()==raw,"journal preserved")
                    ck(current.resolve()==target and
                       current.lstat().st_ino==before,
                       "active link preserved")
                    ck(old.poll() is None,"active process preserved")
                else:
                    ck(current.resolve()==dest,"rollback link")
                    ck(res["rollback"]["kind"]=="manual",
                       "rollback intent")
                    if phase=="ROLLBACK_HEALTH_FAILED":
                        ck(res["rollback"]["health"]["result"]=="FAIL",
                           "failed recovery health")

                events=[
                    json.loads(x)
                    for x in http.read_text().splitlines()
                ]
                ck(all(e["held"] is True for e in events),
                   "HTTP lock witness")
                if rc==0:
                    ck(any(e["path"]=="/ready" for e in events),
                       "actual readiness exercised")

                if not busy:
                    with lock.open("r") as fd:
                        fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)

                ck(not list(state.glob(".transition-rollback-*")),
                   "journal temporary cleanup")
                ck(not list(root.glob(".current-rollback-*")),
                   "link temporary cleanup")
                ck(sha(config.read_bytes())==
                   journal["pm2_config_sha256"],"configuration preserved")

                if case!="otherchanged":
                    ck([a for a in json.loads(control.read_text())["apps"]
                        if a["name"]=="other-app"]==
                       [{"name":"other-app","pm_id":4,"pid":222}],
                       "unrelated app preserved")

            except Exception:
                print(label+": FAIL",flush=True)
                print(r.stdout+r.stderr,flush=True)
                print("Phase:",res.get("phase"),
                      "Operations:",actual,flush=True)
                raise

            count+=1
            print(label+": PASS",flush=True)
        finally:
            if guard is not None:guard.close()
            cleanup_new()
            stop(old)
            for p,data in restore:p.write_bytes(data)

    test("Managed previous release restored")
    test("Initial legacy release restored",which="initial")
    test("Restored readiness retries",case="recover")
    test("Restored health failure",case="healthfail",
         rc=20,phase="ROLLBACK_HEALTH_FAILED")
    test("PM2 delete failure",case="deletefail",
         rc=20,phase="ROLLBACK_PM2_REMOVE_INTENT",ops=("delete",))
    test("PM2 start failure",case="startfail",
         rc=20,phase="ROLLBACK_PM2_START_INTENT")
    test("Tampered release rejected",mutation="file",
         rc=20,phase="HEALTH_VERIFIED",ops=())
    test("Unsafe database configuration rejected",mutation="env",
         rc=20,phase="HEALTH_VERIFIED",ops=())
    test("Unfinished rollback rejected",mutation="unfinished",
         rc=20,phase="ROLLBACK_PM2_START_INTENT",ops=())
    test("Unverified release rejected",mutation="unverified",
         rc=20,phase="HEALTH_FAILED",ops=())
    test("Wrong restored process directory rejected",case="wrongcwd",
         rc=20,phase="ROLLBACK_PM2_START_INTENT")
    test("Unsafe restored process environment rejected",case="unsafeenv",
         rc=20,phase="ROLLBACK_PM2_START_INTENT")
    test("Unrelated process change rejected",case="otherchanged",
         rc=20,phase="ROLLBACK_PM2_START_INTENT")
    test("Exclusive deployment lock conflict",busy=True,
         rc=3,phase="HEALTH_VERIFIED",ops=())
    test("Unexpected rollback arguments rejected",extra=True,
         rc=2,phase="HEALTH_VERIFIED",ops=())

    ck(count==15,"registered test count")
    ck(sha(source.read_bytes())==
       "fe0e9efdf970686a6f665064101972f709aa682e266ec809b78cbbbd845bb702",
       "original source preserved")
    print("Manual rollback integration tests: 15/15 PASS",flush=True)
finally:
    cleanup_new()
    sock.close()
    for child in procs:stop(child)
    tmp.cleanup()
