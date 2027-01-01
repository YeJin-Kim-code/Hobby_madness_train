from fixture import *
import datetime, fcntl, gzip, hashlib, io, json, re, signal, tarfile, time
P=pathlib.Path
source=P("/source/deploy-backend.sh")
expected="fe0e9efdf970686a6f665064101972f709aa682e266ec809b78cbbbd845bb702"
def sha(b): return hashlib.sha256(b).hexdigest()
def ck(ok,label):
    if not ok: raise RuntimeError(label)
def rep(s,a,b,n=1):
    ck(s.count(a)==n,"Exact fixture anchor: "+a[:65])
    return s.replace(a,b)
def js(o): return json.dumps(o,sort_keys=True).encode()
def run(*a,**k): return subprocess.run(a,capture_output=True,text=True,timeout=120,**k)
os.umask(0o077)
ck(os.geteuid()==1000 and sha(source.read_bytes())==expected,"Source and isolated UID")
src=source.read_text()
ck(src.endswith('case "$mode" in\n    deploy)\n        download_release_artifacts\n        verify_release_artifacts\n        prepare_release_directory\n        install_release_dependencies\n        connect_release_configuration\n        execute_release_migrations\n        record_release_transition\n        switch_current_release\n        switch_backend_process\n        verify_backend_health\n        [[ "$health_ready" == 1 ]] || fail 70 internal_error\n        ;;\n    rollback)\n        rollback_previous_release\n        [[ "$rollback_status" == SUCCESS ]] || fail 20 manual_rollback\n        ;;\n    *)\n        fail 2 command_dispatch\n        ;;\nesac\nexit 0\n'),"Active production entrypoint")
r=run("bash","-n",str(source));ck(r.returncode==0 and not r.stderr,"Original Bash syntax")
home=workspace();root=home/".hobbystamp-deploy";state=root/"state";current=root/"current"
pmhome=home/".pm2";config=root/"shared/ecosystem.config.cjs";initial=state/"initial-rollback.json"
legacy=home/".hobbystamp-200-8._b1in3zq/backend";lock=state/"deploy.lock"
node=shutil.which("node");user=run("id","-un").stdout.strip();ck(node and user,"Runtime")
bindir=home/"bin";artifacts=home/"artifacts";journal=state/"transition.json"
http=home/"http.jsonl";events=home/"external.jsonl";ctl=pmhome/"mock.json"
procs=[];sock=None
def put(p,b):
    p.parent.mkdir(parents=True,exist_ok=True)
    p.write_bytes(b.encode() if isinstance(b,str) else b)
def launch(cwd,title):
    p=subprocess.Popen([node,"-e","process.title="+json.dumps(title)+";setInterval(()=>{},1000)"],cwd=cwd,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    procs.append(p)
    for _ in range(200):
        if title.encode() in P(f"/proc/{p.pid}/cmdline").read_bytes(): return p
        ck(p.poll() is None,"Fixture process exited");time.sleep(.025)
    raise RuntimeError("Fixture process readiness")
def ticks(pid): return P(f"/proc/{pid}/stat").read_text().rsplit(")",1)[1].split()[19]
def dead(pid):
    try:return P(f"/proc/{pid}/stat").read_text().rsplit(")",1)[1].split()[0]=="Z"
    except FileNotFoundError:return True
def protected_bytes():
    return {str(p):sha(p.read_bytes()) for p in (legacy/"dist/server.js",legacy/"package-lock.json",legacy/".env",initial,config,root/"shared/.env",home/"ca.pem")}
try:
    for d in (root,state,root/"shared",root/"staging",root/"releases",pmhome,legacy,bindir,artifacts):
        d.mkdir(parents=True,exist_ok=True)
    port=3000
    with socket.socket() as probe:probe.bind(("127.0.0.1",port))
    sock=socket.socket(socket.AF_UNIX);sock.bind(str(pmhome/"rpc.sock"))
    r=run(node,"-e",'const {X509Certificate}=require("node:crypto");const c=require("node:tls").rootCertificates.find(x=>{const c=new X509Certificate(x);return c.ca&&Date.parse(c.validFrom)<Date.now()&&Date.parse(c.validTo)>Date.now()});if(!c)process.exit(1);process.stdout.write(c)')
    ck(r.returncode==0 and "BEGIN CERTIFICATE" in r.stdout,"Synthetic CA");put(home/"ca.pem",r.stdout)
    envtext="\n".join(["DB_HOST=fixture.ap-northeast-2.rds.amazonaws.com","DB_PORT=3306","DB_USERNAME=fixture","DB_PASSWORD=SECRET_DO_NOT_PRINT","DB_DATABASE=hobbystamp","DB_SSL_CA_PATH="+str(home/"ca.pem"),"JWT_SECRET=synthetic","JWT_ISSUER=fixture","JWT_AUDIENCE=fixture","FRONTEND_URL=https://example.invalid","NODE_ENV=production"])+"\n"
    put(legacy/".env",envtext);put(root/"shared/.env",envtext)
    put(legacy/"dist/server.js","// synthetic original\n");put(legacy/"package-lock.json",'{"lockfileVersion":3}\n')
    put(initial,'{"record":"synthetic initial rollback"}\n')
    current.symlink_to(legacy)
    conf={"name":"hobbystamp-backend","cwd":str(current),"script":str(current/"dist/server.js"),"interpreter":node,"exec_mode":"fork","instances":1,"watch":False,"kill_timeout":15000,"env":{"NODE_ENV":"production"},"args":[],"node_args":[]}
    put(config,"module.exports="+json.dumps({"apps":[conf]})+";")
    daemon=launch(home,"PM2 v7.0.4: God Daemon (fixture)");put(pmhome/"pm2.pid",str(daemon.pid))
    old=launch(legacy,"fixture original backend")
    other={"name":"other-app","pm_id":4,"pid":222}
    def app(pid,base,pmid):
        return {"name":"hobbystamp-backend","pm_id":pmid,"pid":pid,"pm2_env":{"status":"online","exec_mode":"fork_mode","kill_timeout":15000,"pm_cwd":str(base),"pm_exec_path":str(base/"dist/server.js")}}
    put(ctl,js({"apps":[app(old.pid,legacy,7),other],"node":node,"current":str(current),"config":str(config),"lock":str(lock),"events":str(events),"http":str(http),"port":port}))
    # All external-command doubles enforce the real exclusive lock and record only safe tokens.
    common=r'''#!/usr/bin/env python3
import json,os,pathlib,signal,subprocess,sys,time
P=pathlib.Path
home=P(__file__).resolve().parent.parent
d=json.loads((home/".pm2/mock.json").read_text());args=sys.argv[1:]
def held():
    assert "AWS_ACCESS_KEY_ID" not in os.environ and "DB_PASSWORD" not in os.environ
    assert subprocess.run(["flock","-n","-E","3",d["lock"],"true"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode==3
def event(kind,value):
    with open(d["events"],"a") as f:f.write(json.dumps([kind,value])+"\n")
'''
    put(bindir/"aws",common+r'''
held()
assert len(args)==20 and args[:2]==["s3api","get-object"] and args[2:4]==["--bucket","hobbystamp-backend-artifacts"]
key=args[5];rid=key.split("/")[1];name=key.split("/")[-1]
assert args[4]=="--key" and args[6:-1]==["--expected-bucket-owner","719535286551","--region","ap-northeast-2","--endpoint-url","https://s3.ap-northeast-2.amazonaws.com","--checksum-mode","ENABLED","--cli-connect-timeout","10","--cli-read-timeout","60","--no-cli-pager","--output","json"]
assert key=="releases/"+rid+"/"+name and name in ("backend-"+rid+".tar.gz","backend-"+rid+".tar.gz.sha256")
assert os.environ["AWS_CONFIG_FILE"]==os.environ["AWS_SHARED_CREDENTIALS_FILE"]=="/dev/null"
dest=P(args[-1]);assert dest.name==name and dest.parent.parent==home/".hobbystamp-deploy/staging"
dest.write_bytes((home/"artifacts"/name).read_bytes());event("aws",key)
print("{}")
'''.replace("len(args)==20","len(args)==22"))
    put(bindir/"npm",common+r'''
if args==["--version"]: print("10.9.8");sys.exit(0)
held();assert os.environ["NODE_ENV"]=="production"
cwd=P.cwd()
assert cwd.parent==home/".hobbystamp-deploy/releases"
if args[0]=="ci":
    assert args==["ci","--omit=dev","--ignore-scripts","--no-audit","--no-fund","--no-progress","--strict-ssl=true","--registry=https://registry.npmjs.org/","--fetch-retries=1","--fetch-timeout=60000","--maxsockets=4","--workspaces=false"]
    assert P(os.environ["npm_config_userconfig"]).read_bytes()==P(os.environ["npm_config_globalconfig"]).read_bytes()==b""
    p=cwd/"node_modules/dotenv";p.mkdir(parents=True)
    (p/"index.js").write_text(r'exports.parse=b=>Object.fromEntries(b.toString().trim().split(/\r?\n/).map(x=>{const i=x.indexOf("=");return [x.slice(0,i),x.slice(i+1)]}));')
elif args[0]=="ls":assert args==["ls","--omit=dev","--all"]
else:sys.exit(99)
event("npm",args[0])
''')
    put(bindir/"pm2",common+r'''
held()
f=home/".pm2/mock.json"
if args==["jlist"]: print(json.dumps(d["apps"]));sys.exit(0)
a=[x for x in d["apps"] if x["name"]=="hobbystamp-backend"]
if len(args)==2 and args[0]=="delete":
    assert len(a)==1 and args[1]==str(a[0]["pm_id"])
    pid=a[0]["pid"];os.kill(pid,signal.SIGTERM)
    for _ in range(200):
        try:
            if (P("/proc")/str(pid)/"stat").read_text().rsplit(")",1)[1].split()[0]=="Z":break
        except FileNotFoundError:break
        time.sleep(.025)
    else:sys.exit(1)
    d["apps"]=[x for x in d["apps"] if x["name"]!="hobbystamp-backend"]
    event("pm2","delete")
elif args==["start",d["config"],"--only","hobbystamp-backend"]:
    assert not a
    base=P(d["current"]).resolve()
    child=subprocess.Popen([d["node"],str(base/"dist/server.js"),str(d["port"]),d["http"],d["lock"]],cwd=base,env={"PATH":os.environ["PATH"],"HOME":str(home),"NODE_ENV":"production"},stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,start_new_session=True)
    d["newpid"]=child.pid
    d["apps"].append({"name":"hobbystamp-backend","pm_id":8,"pid":child.pid,"pm2_env":{"status":"online","exec_mode":"fork_mode","kill_timeout":15000,"pm_cwd":str(base),"pm_exec_path":str(base/"dist/server.js")}})
    event("pm2","start")
else:sys.exit(99)
f.write_text(json.dumps(d))
''')
    # Only the capacity probe needs a fixture: runner home is deliberately limited to 32 MiB.
    make_stub(bindir,"df",'''[[ "$1" == -Pk && "$2" == -- && "$3" == "'''+str(root)+'''" ]]
printf 'Filesystem 1024-blocks Used Available Capacity Mounted-on\\nfixture 4194304 0 4194304 0%% /fixture\\n'
''')
    for name in ("aws","npm","pm2"):(bindir/name).chmod(0o700)
    http_code=r'''const http=require("node:http"),fs=require("node:fs"),cp=require("node:child_process");
const [port,log,lock]=process.argv.slice(2);
http.createServer((req,res)=>{
const held=cp.spawnSync("flock",["-n","-E","3",lock,"true"]).status===3;
fs.appendFileSync(log,JSON.stringify({path:req.url,held,pid:process.pid})+"\n");
const b=JSON.stringify({status:req.url==="/health"?"ok":"ready"});
res.writeHead(held?200:500,{"Cache-Control":"no-store","Content-Type":"application/json","Content-Length":Buffer.byteLength(b)});res.end(b);
}).listen(Number(port),"127.0.0.1");
'''
    migrate=r'''const fs=require("node:fs"),cp=require("node:child_process");
const h=process.env.HOME;
if(process.argv[2]!=="status"||process.env.DB_HOST!==process.env.DEPLOY_MIGRATION_EXPECTED_DB_HOST||process.env.DB_DATABASE!=="hobbystamp"||process.env.DB_PASSWORD!=="SECRET_DO_NOT_PRINT"||cp.spawnSync("flock",["-n","-E","3",h+"/.hobbystamp-deploy/state/deploy.lock","true"]).status!==3)process.exit(9);
fs.appendFileSync(h+"/external.jsonl",JSON.stringify(["migration","status"])+"\n");
for(const x of ["Database identity: PASS","TLS verification: PASS","Migration history: PASS","Expected migrations: 11","Applied migrations: 11","Pending migrations: 0"])console.log(x);
for(let i=0;i<11;i++)console.log("APPLIED: Fixture"+(1796796137112+i));
'''
    stages=["command_dispatch","input_validation","preflight","deployment_lock_preflight","logging_setup","artifact_download","artifact_verification","release_preparation","dependency_installation","release_configuration","release_migration","transition_record","current_switch","pm2_switch","health_check","release_retention","dependency_cache_cleanup","artifact_cleanup","deployment_lock_cleanup"]
    f=rep(src,"deployment_home=/home/ec2-user","deployment_home="+str(home))
    f=rep(f,"readonly EXPECTED_USER=ec2-user","readonly EXPECTED_USER="+user)
    f=rep(f,"readonly NODE_EXECUTABLE=/usr/bin/node-22","readonly NODE_EXECUTABLE="+node)
    f=rep(f,"readonly AWS_EXECUTABLE=/usr/bin/aws","readonly AWS_EXECUTABLE="+str(bindir/"aws"))
    f=rep(f,"export PATH=/usr/bin:/bin:/usr/local/bin:/usr/sbin:/sbin","export PATH="+str(bindir)+":/usr/bin:/bin:/usr/local/bin:/usr/sbin:/sbin")
    f=rep(f,'"$pm2_bin" == /usr/bin/pm2','"$pm2_bin" == '+str(bindir/"pm2"),2)
    for oldhash,p in (("9774eb20171c6c4e3bbc57a52efa98ca82c5256921c1ebfe3decb95eec5e57f8",legacy/"dist/server.js"),("7eccbd495c6b02112cb2caa18b4873481a03be8a72075741dfde94ba35e308d8",legacy/"package-lock.json")):
        f=rep(f,oldhash,sha(p.read_bytes()),6)
    for tag in ("HEALTH_PY","ROLLBACK_PY"):
        body=f.split("<<'"+tag+"'\n")[1].split("\n"+tag+"\n")[0]
        short=rep(rep(rep(body,"TOTAL_SECONDS=60.0","TOTAL_SECONDS=10.0"),"REQUEST_SECONDS=3.0","REQUEST_SECONDS=1.0"),"RETRY_SECONDS=2.0","RETRY_SECONDS=0.2")
        short=rep(short,"PORT=3000","PORT="+str(port))
        compile(short,tag,"exec");f=rep(f,body,short)
    ck(f.endswith('case "$mode" in\n    deploy)\n        download_release_artifacts\n        verify_release_artifacts\n        prepare_release_directory\n        install_release_dependencies\n        connect_release_configuration\n        execute_release_migrations\n        record_release_transition\n        switch_current_release\n        switch_backend_process\n        verify_backend_health\n        [[ "$health_ready" == 1 ]] || fail 70 internal_error\n        ;;\n    rollback)\n        rollback_previous_release\n        [[ "$rollback_status" == SUCCESS ]] || fail 20 manual_rollback\n        ;;\n    *)\n        fail 2 command_dispatch\n        ;;\nesac\nexit 0\n'),"Actual production entrypoint preserved in fixture")
    fixture=home/"dispatch.sh";put(fixture,f)
    r=run("bash","-n",str(fixture));ck(r.returncode==0 and not r.stderr,"Fixture Bash syntax")
    baseline=protected_bytes()
    print("Pinned source and actual entrypoint preserved: PASS",flush=True)
    prior=legacy;pid=old.pid;previous_record=None;completed=[]
    for idx,c in enumerate(("a","b"),1):
        commit=c*40;rid=commit[:12]+"-"+str(12345+idx)+"-1";target=root/"releases"/rid;name="backend-"+rid+".tar.gz"
        pkg={"name":"fixture","version":"1.0.0","dependencies":{"dotenv":"1.0.0"}}
        lockfile={"name":"fixture","version":"1.0.0","lockfileVersion":3,"packages":{"":pkg,"node_modules/dotenv":{"version":"1.0.0","resolved":"https://registry.npmjs.org/dotenv/-/dotenv-1.0.0.tgz","integrity":"sha512-"+"A"*86+"=="}}}
        files={"package.json":js(pkg),"package-lock.json":js(lockfile),"dist/server.js":http_code.encode(),"dist/config/deployment-migration-runner.js":migrate.encode(),"dist/config/migration-data-source.js":b"// fixture","dist/config/env.config.js":b'exports.validateStartupEnvironment=x=>{if(x.NODE_ENV!=="production"||!x.DB_PASSWORD)throw Error("fixture")};',"dist/config/database-tls.js":b'exports.resolveDatabaseTls=()=>({ca:require("fs").readFileSync(process.env.DB_SSL_CA_PATH),rejectUnauthorized:true,verifyIdentity:true,minVersion:"TLSv1.2"});'}
        for i in range(11):files[f"dist/migrations/{i+1}-fixture.js"]=b"// synthetic migration"
        m={"schemaVersion":1,"releaseId":rid,"commitSha":commit,"runId":str(12345+idx),"runAttempt":"1","builtAt":"2026-12-29T00:00:00+00:00","nodeVersion":"v22.23.2","npmVersion":"10.9.8","migrationCount":11,"lockfileSha256":sha(files["package-lock.json"]),"files":[{"path":n,"size":len(b),"sha256":sha(b)} for n,b in sorted(files.items())]}
        files["release-manifest.json"]=js(m)
        out=io.BytesIO()
        with gzip.GzipFile(fileobj=out,mode="wb",mtime=0) as gz:
            with tarfile.open(fileobj=gz,mode="w",format=tarfile.PAX_FORMAT) as tar:
                for n,b in sorted(files.items()):
                    info=tarfile.TarInfo(n);info.mode=0o644;info.size=len(b);tar.addfile(info,io.BytesIO(b))
        raw=out.getvalue();digest=sha(raw);put(artifacts/name,raw);put(artifacts/(name+".sha256"),digest+"  "+name+"\n")
        put(events,"");put(http,"")
        r=run("bash",str(fixture),"deploy","--commit-sha",commit,"--release-id",rid,"--archive-sha256",digest,env={**os.environ,"AWS_ACCESS_KEY_ID":"SECRET_DO_NOT_PRINT"})
        ck("SECRET_DO_NOT_PRINT" not in r.stdout+r.stderr,"Secret output")
        if r.returncode or r.stderr or "RESULT=SUCCESS\n" not in r.stdout:print(r.stdout+r.stderr,flush=True);raise RuntimeError("Full deployment failed")
        ck(all(x+"\n" in r.stdout for x in ("EXIT_CODE=0","FAILED_STAGE=NOT_APPLICABLE","ROLLBACK_STATUS=NOT_REQUIRED","AUDIT_PERSISTENCE=PASS","Release cleanup: PASS","Migration execution: NOT REQUIRED")), "Successful deployment evidence")
        a=[(s,t,int(code)) for s,t,code in re.findall(r"^AUDIT stage=(\w+) status=(\w+) exit=(\d+) elapsed_ms=\d+$",r.stdout,re.M)]
        ck(a==[(s,"PASS",0) for s in stages]+[("overall","SUCCESS",0)],"All stages executed in order: "+str(a))
        d=json.loads(journal.read_text());p=d["new_process"];newpid=p["pid"]
        ck(d["phase"]=="HEALTH_VERIFIED" and d["health"]["result"]=="PASS" and d["health"]["consecutive_passes"]==2 and d["target"]["archive_sha256"]==digest and d["previous"]["path"]==str(prior) and "rollback" not in d,"Actual transition and health journal")
        ck(current.resolve()==target and newpid!=pid and dead(pid) and ticks(newpid)==p["start_ticks"] and P(f"/proc/{newpid}/cwd").resolve()==target and P(f"/proc/{newpid}/exe").resolve()==P(node).resolve() and p["daemon_pid"]==daemon.pid,"Process replacement and current target")
        ev=[json.loads(x) for x in events.read_text().splitlines()]
        ck(ev==[["aws","releases/"+rid+"/"+name],["aws","releases/"+rid+"/"+name+".sha256"],["npm","ci"],["npm","ls"],["migration","status"],["pm2","delete"],["pm2","start"]],"Exact infrastructure double calls")
        h=[json.loads(x) for x in http.read_text().splitlines()]
        ck(len(h)>=4 and all(e["held"] and e["pid"]==newpid for e in h) and [e["path"] for e in h[-4:]]==["/health","/ready","/health","/ready"],"Actual HTTP and lock witness")
        ck(all((target/n).read_bytes()==b for n,b in files.items()) and (target/".env").resolve()==root/"shared/.env" and protected_bytes()==baseline,"Artifact and protected configuration")
        ck(not list((root/"staging").iterdir()) and not list(state.glob(".transition*")) and not list(root.glob(".current-*")),"Temporary staging and intent cleanup")
        with lock.open("rb") as fd:fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
        logname=re.search(r"^AUDIT_FILE=([0-9TZa-f-]+\.log)$",r.stdout,re.M).group(1);log=state/"logs"/logname
        ck(stat.S_IMODE(log.stat().st_mode)==0o600 and "SECRET_DO_NOT_PRINT" not in log.read_text() and all(line in log.read_text() for line in r.stdout.splitlines() if line.startswith("AUDIT stage=")),"Private persistent audit")
        ck([x for x in json.loads(ctl.read_text())["apps"] if x["name"]=="other-app"]==[other],"Unrelated process unchanged")
        if previous_record:
            ck((state/"release-history"/(prior.name+".json")).read_bytes()==previous_record and prior.is_dir(),"Previous healthy release history and protection")
        ck(legacy.is_dir() and all(p.is_dir() for p in completed),"All protected release paths preserved")
        completed.append(target);previous_record=journal.read_bytes();prior=target;pid=newpid
        print(("Initial legacy to managed" if idx==1 else "Managed to next managed")+" deployment: PASS (19 stages, actual HTTP, lock, cleanup)",flush=True)
    ck(len(list((state/"logs").glob("*.log")))==2 and sha(source.read_bytes())==expected,"Two independent audit logs; original source intact")
    print("Full normal deployment integration tests: 2/2 PASS",flush=True)
finally:
    if ctl.exists():
        pid=json.loads(ctl.read_text()).get("newpid")
        if pid and not dead(pid):
            try:
                proc=P(f"/proc/{pid}")
                cmd=(proc/"cmdline").read_bytes()
                if proc.stat().st_uid==os.geteuid() and str(root/"releases").encode() in cmd and b"dist/server.js" in cmd:os.kill(pid,signal.SIGTERM)
            except ProcessLookupError:pass
    for p in procs:
        if p.poll() is None:p.terminate()
        p.wait(timeout=5)
    if sock:sock.close()
    cleanup(home)
