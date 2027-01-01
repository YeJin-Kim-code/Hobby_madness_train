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
    def test(label,candidate='healthfail',recovery='normal',which='managed',schema=True,expect='RECOVERED',phase='ROLLBACK_VERIFIED',reason='HTTP_STATUS',ops=('delete','start'),replay=False,cleanup_failure=False):
        global count
        cleanup_new()
        dest=previous if which=='managed' else legacy
        if current.is_symlink():current.unlink()
        current.symlink_to(target);calls.write_text('');http.write_text('')
        prior=launch(dest,'fixture prior backend');pt=ticks(prior.pid);stop(prior)
        old=server(target,candidate)
        journal={'schema_version':1,'phase':'PM2_STARTED','previous':copy.deepcopy(prev if which=='managed' else leg),'previous_link':str(dest),'target':copy.deepcopy(tar),'initial_rollback_sha256':sha(initial.read_bytes()),'process':{'name':'hobbystamp-backend','pid':prior.pid,'start_ticks':pt,'daemon_pid':daemon.pid,'daemon_start_ticks':ticks(daemon.pid),'status':'online'},'pm2_config_sha256':sha(config.read_bytes()),'previous_pm2_id':7,'new_process':{'name':'hobbystamp-backend','pid':old.pid,'pm2_id':7,'start_ticks':ticks(old.pid),'daemon_pid':daemon.pid,'daemon_start_ticks':ticks(daemon.pid),'status':'online'}}
        if replay:
            journal['phase']='ROLLBACK_PM2_START_INTENT';journal['rollback']={'kind':'automatic'}
        meta={'status':'online','exec_mode':'fork_mode','kill_timeout':15000,'pm_cwd':str(current),'pm_exec_path':str(current/'dist/server.js')}
        ctl={'case':recovery,'apps':[{'name':'hobbystamp-backend','pm_id':7,'pid':old.pid,'pm2_env':meta},{'name':'other-app','pm_id':4,'pid':222}],'target':str(target),'previous':str(dest),'current':str(current),'node':node,'config':str(config),'server':str(srv),'port':port,'http':str(http),'lock':str(lock)}
        record.write_text(json.dumps(journal));raw=record.read_bytes();control.write_text(json.dumps(ctl));before=current.lstat().st_ino
        stage=root/'staging';cache=stage/('npm-'+target.name+'.abcdefgh');download=stage/('download-'+target.name+'.abcdefgh')
        cache.mkdir();download.mkdir();(cache/'synthetic').write_text('fixture')
        arc=download/('backend-'+target.name+'.tar.gz');arc.write_text('fixture');P(str(arc)+'.sha256').write_text('fixture')
        if cleanup_failure:(download/'unexpected').write_text('keep')
        try:
            started=time.monotonic()
            r=run('bash',str(fixture),'deploy','--commit-sha','b'*40,'--release-id',target.name,'--archive-sha256','0'*64,env={**os.environ,'TEST_HOME':str(home),'TEST_NODE':node,'TEST_PM2':str(mock),'TEST_USER':user,'TEST_ACTIVATION':'1','TEST_SCHEMA':'1' if schema else '0','TEST_CACHE':str(cache),'TEST_DOWNLOAD':str(download),'AWS_ACCESS_KEY_ID':'SECRET_DO_NOT_PRINT'})
            elapsed=time.monotonic()-started
            res=json.loads(record.read_text());actual=[x.split(' ',1)[0] for x in calls.read_text().splitlines() if not x.startswith('jlist')]
            rc=0 if expect=='SUCCESS' else 15;failure='NOT_APPLICABLE' if rc==0 else 'health_check'
            status='NOT_REQUIRED' if rc==0 else 'SUCCESS' if expect=='RECOVERED' else 'NOT_ATTEMPTED' if not schema or replay else 'FAILED'
            if not(r.returncode==rc and f'EXIT_CODE={rc}\n' in r.stdout and f'FAILED_STAGE={failure}\n' in r.stdout and f'RESULT={expect}\n' in r.stdout and f'ROLLBACK_STATUS={status}\n' in r.stdout and not r.stderr and actual==list(ops) and res['phase']==phase):
                print(label+': FAIL\n'+r.stdout+r.stderr,flush=True);print('Phase:',res.get('phase'),'operations:',actual,flush=True);raise RuntimeError('health/rollback integration')
            ck('SECRET_DO_NOT_PRINT' not in r.stdout+r.stderr+record.read_text(),'secret output')
            events=[json.loads(x) for x in http.read_text().splitlines()]
            ck(all(e['held'] is True for e in events),'HTTP lock witness')
            if replay:
                ck(record.read_bytes()==raw and not events,'unfinished rollback preserved')
            else:
                h=res['health'];ck(h['attempts']>=2 and h['elapsed_ms']<=6000 and elapsed<45,'bounded actual probes')
                ck(h['result']==('PASS' if rc==0 else 'FAIL') and h['reason']==reason,'actual candidate HTTP evidence '+str(h))
                ck(any(e['mode']==candidate for e in events),'candidate HTTP was exercised')
                ck(h['consecutive_passes']==2 if rc==0 else h['consecutive_passes']<2,'candidate consecutive passes')
            if expect=='RECOVERED' or phase in ('ROLLBACK_HEALTH_FAILED','ROLLBACK_PM2_REMOVE_INTENT','ROLLBACK_PM2_START_INTENT') and not replay:
                b=res['rollback'];ck(b['kind']=='automatic' and b['original_failure_code']==15 and b['original_failure_stage']=='health_check','original failure provenance')
                ck(current.resolve()==dest and res['previous']==journal['previous'] and res['target']==journal['target'],'recovery link and provenance')
                if expect=='RECOVERED':
                    ck(res['active_release']==journal['previous'] and b['health']['result']=='PASS' and b['health']['consecutive_passes']==2 and old.poll() is not None,'recovery health and original process removal')
                    restored=b['new_process']['pid']
                    ck(restored!=old.pid and P(f'/proc/{restored}/cwd').resolve()==dest and P(f'/proc/{restored}/exe').resolve()==P(node).resolve(),'independent restored process identity')
                    ck(ticks(restored)==b['new_process']['start_ticks'] and b['new_process']['daemon_pid']==daemon.pid,'restored process start identity')
                    ck(any(e['mode']==recovery and e['path']=='/ready' for e in events),'rollback HTTP readiness')
                    if recovery=='recover':ck(b['health']['attempts']>=4,'rollback retries')
                elif phase=='ROLLBACK_HEALTH_FAILED':
                    ck(b['health']['result']=='FAIL' and b['health']['consecutive_passes']<2 and 'active_release' not in res,'failed recovery is not marked healthy')
            else:
                ck(current.resolve()==target and current.lstat().st_ino==before and old.poll() is None,'candidate untouched')
                if not replay:ck('rollback' not in res,'no rollback journal')
            ck(not list(state.glob('.transition-health-*')) and not list(state.glob('.transition-rollback-*')) and not list(root.glob('.current-rollback-*')),'temporary journal cleanup')
            ck(not cache.exists() and (download.exists()==cleanup_failure),'staging cleanup')
            if cleanup_failure:
                ck((download/'unexpected').read_text()=='keep' and not arc.exists() and 'Download staging cleanup: FAILED' in r.stdout,'cleanup refusal preserves data and exit')
            ck(sha(config.read_bytes())==journal['pm2_config_sha256'] and sha(initial.read_bytes())==journal['initial_rollback_sha256'],'shared configuration and initial rollback record preserved')
            ck(sha((target/'release-manifest.json').read_bytes())==tar['manifest_sha256'] and sha((previous/'release-manifest.json').read_bytes())==prev['manifest_sha256'] and legacy.is_dir(),'release files preserved')
            ck('Deployment lock released: PASS' in r.stdout,'lock release evidence')
            with lock.open('r') as fd:fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
            if rc:
                ck('AUDIT stage=health_check status=FAIL exit=15' in r.stdout,'health audit')
                ck(r.stdout.index('AUDIT stage=health_check status=FAIL exit=15')<r.stdout.index('AUDIT stage=deployment_lock_cleanup status=PASS'),'ordered lock release')
            ck([a for a in json.loads(control.read_text())['apps'] if a['name']=='other-app']==[{'name':'other-app','pm_id':4,'pid':222}],'unrelated app preserved')
            count+=1;print(label+': PASS',flush=True)
        finally:
            cleanup_new();stop(old)
            if download.exists():shutil.rmtree(download)
            if cache.exists():shutil.rmtree(cache)
    test('Actual readiness 503 triggers verified rollback')
    test('Actual liveness 500 triggers verified rollback',candidate='dead')
    test('Actual hanging readiness request triggers verified rollback',candidate='slow',reason='CONNECTION_OR_TIMEOUT')
    test('Invalid HTTP body triggers verified rollback',candidate='invalid',reason='INVALID_JSON')
    test('Flapping readiness never achieves two consecutive passes',candidate='flap')
    test('Initial legacy release is restored',which='initial')
    test('Restored readiness retries and becomes healthy',recovery='recover')
    test('Restored readiness failure preserves exit 15',recovery='healthfail',expect='RECOVERY_FAILED',phase='ROLLBACK_HEALTH_FAILED')
    test('PM2 delete failure preserves exit 15',recovery='deletefail',expect='RECOVERY_FAILED',phase='ROLLBACK_PM2_REMOVE_INTENT',ops=('delete',))
    test('PM2 start failure preserves exit 15',recovery='startfail',expect='RECOVERY_FAILED',phase='ROLLBACK_PM2_START_INTENT')
    test('Unproven database compatibility refuses rollback',schema=False,expect='RECOVERY_FAILED',phase='HEALTH_FAILED',ops=())
    test('Existing unfinished rollback is never replayed',replay=True,expect='RECOVERY_FAILED',phase='ROLLBACK_PM2_START_INTENT',ops=())
    test('Artifact cleanup failure preserves original exit 15',cleanup_failure=True)
    test('Transient candidate readiness recovers without rollback',candidate='recover',expect='SUCCESS',phase='HEALTH_VERIFIED',reason='NONE',ops=())
    test('Healthy candidate does not trigger rollback',candidate='normal',expect='SUCCESS',phase='HEALTH_VERIFIED',reason='NONE',ops=())
    ck(count==15,'registered test count')
    ck(hashlib.sha256(source.read_bytes()).hexdigest()=="fe0e9efdf970686a6f665064101972f709aa682e266ec809b78cbbbd845bb702",'source preserved')
    print('Health failure and automatic rollback integration tests: 15/15 PASS',flush=True)
finally:
    cleanup_new();sock.close()
    for child in procs:stop(child)
    tmp.cleanup()
