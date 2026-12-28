"""Read-only daily workflow observations, offline durable queue. No deploy, paid calls or auto approval."""
from contextlib import contextmanager
import argparse,datetime as dt,hashlib,html,http.client,json,os,re,sqlite3,tempfile,urllib.parse,xml.etree.ElementTree as ET
from pathlib import Path
IST=dt.timezone(dt.timedelta(hours=5,minutes=30))
PORTS={8200,8201,8300,8780,8781,8782,8783,8784,8785,8786,8787,8788,8791,8792,8793,8794,8795,8796,8797,8798,8799,8812,8813,11434}
PROVIDERS={'Render','Replit','Google','Microsoft','Samsung'}
SITES={'Portfolio local preview':('Build','Recruiter portfolio; verify release evidence before publishing'),'App Gallery local preview':('Try','Demonstrate verified apps only'),'Business Store local preview':('Buy','Synthetic product and payment preview only; no checkout')}
ACTIONS={'check','review','practice','prepare'}
def req(ok,msg):
    if not ok:raise ValueError(msg)
def linked(p):return p.is_symlink() or bool(getattr(p.lstat(),'st_file_attributes',0)&0x400)
def safe_read(p,limit=1048576):
    p=Path(p);req(p.is_file() and not linked(p) and p.stat().st_size<=limit,'unavailable/unsafe input');return p.read_bytes()
def obj(p):return json.loads(safe_read(p))
def canonical(v):return json.dumps(v,ensure_ascii=False,sort_keys=True,separators=(',',':'),allow_nan=False)
def digest(v):return hashlib.sha256(canonical(v).encode()).hexdigest()
def now():return dt.datetime.now(dt.timezone.utc)
def stamp(t):return t.astimezone(dt.timezone.utc).isoformat()
def txt(x,n):req(isinstance(x,str) and len(x)<=n,'invalid string');return x
def app_rows(raw):
    req(isinstance(raw,dict) and isinstance(raw.get('apps'),list) and len(raw['apps'])<=100,'invalid registry');out=[];seen=set()
    for a in raw['apps']:
        i=txt(a['id'],80);req(re.fullmatch(r'[A-Za-z0-9_-]{1,80}',i) and i not in seen,'duplicate/invalid app id');seen.add(i)
        port=None
        try:
            p=urllib.parse.urlsplit(a.get('url') or '')
            if p.scheme=='http' and p.hostname=='127.0.0.1' and p.port in PORTS and not(p.username or p.password or p.query or p.fragment) and p.path in ('','/','/index.html','/index.php'):port=p.port
        except (ValueError,AttributeError):pass
        out.append({'id':i,'name':txt(a['name'],100),'version':txt(a.get('version') or '',60),'category':txt(a.get('category') or '',100),'port':port})
    return out
def probe(port):
    req(port in PORTS,'port not allowed')
    c=http.client.HTTPConnection('127.0.0.1',port,timeout=1.5)
    try:
        c.request('GET','/',headers={'Connection':'close'});r=c.getresponse()
        return 'http-responding' if 200<=r.status<300 else ('auth-required' if r.status in (401,403) else 'http-unverified')
    except (OSError,http.client.HTTPException):return 'not-reachable'
    finally:c.close()
def job_receipts(root,jobs=()):
    if root is None:return []
    root=Path(root)
    if not root.is_dir() or linked(root):return [{'job':j,'state':'unknown'} for j in jobs]
    root=root.resolve()
    out=[]
    for j in jobs:
        d=root/j/'builds'
        try:
            req(d.is_dir() and not linked(d) and d.resolve().is_relative_to(root),'build receipts unavailable')
            dirs=sorted((x for x in d.iterdir() if x.name.isdigit() and x.is_dir() and not linked(x)),key=lambda x:int(x.name),reverse=True)[:3]
            for x in dirs:
                try:
                    p=x/'build.xml';req(x.resolve().is_relative_to(root),'unsafe receipt')
                    b=safe_read(p,2097152);markup=b.decode('utf-8-sig').upper();req('<!DOCTYPE' not in markup and '<!ENTITY' not in markup,'unsafe XML')
                    e=ET.fromstring(b);result=e.findtext('result');ts=e.findtext('timestamp');req(result in ('SUCCESS','FAILURE','ABORTED','UNSTABLE','NOT_BUILT') and ts and ts.isdigit(),'unfinished receipt')
                    out.append({'job':j,'build':int(x.name),'state':result,'observed':stamp(dt.datetime.fromtimestamp(int(ts)/1000,dt.timezone.utc))});break
                except (OSError,ValueError,OverflowError,UnicodeError,ET.ParseError):continue
            else:out.append({'job':j,'state':'unknown'})
        except (OSError,ValueError):out.append({'job':j,'state':'unknown'})
    return out
class Workflow:
    def __init__(self,path):
        path=Path(path);path.parent.mkdir(parents=True,exist_ok=True);req(not linked(path.parent),'linked state directory')
        if path.exists():req(not linked(path),'linked state file')
        self.db=sqlite3.connect(path,timeout=5,isolation_level=None)
        self.db.execute('create table if not exists observations(day text, app text, fingerprint text, payload text, attempts integer, primary key(day,app))')
        self.db.execute('create table if not exists request(day text, app text, action text, state text, primary key(day,app,action))')
    def close(self):self.db.close()
    def request(self,day,app,action,apps):
        req(action in ACTIONS and app in {a['id'] for a in apps},'unsupported app/action')
        state='pending-check' if action=='check' else 'owner-review' if action=='review' else 'independent-practice' if action=='practice' else 'commit-and-QA-hold'
        self.db.execute('insert or ignore into request values(?,?,?,?)',(day,app,action,state))
        return self.db.execute('select state from request where day=? and app=? and action=?',(day,app,action)).fetchone()[0]
    def observe(self,day,apps,clock=now,check=probe):
        result=[];portcache={}
        for a in apps:
            fp=digest(a);old=self.db.execute('select fingerprint,payload,attempts from observations where day=? and app=?',(day,a['id'])).fetchone()
            manual=self.db.execute("select 1 from request where day=? and app=? and action='check' and state='pending-check'",(day,a['id'])).fetchone()
            if old and old[0]==fp:
                prev=json.loads(old[1])
                if (not manual and (prev['state']!='not-reachable' or old[2]>=2)) or old[2]>=3:
                    if manual:self.db.execute("update request set state='retry-exhausted-hold' where day=? and app=? and action='check'",(day,a['id']))
                    result.append(prev);continue
                if not manual and (clock()-dt.datetime.fromisoformat(prev['checked_at'])).total_seconds()<600:
                    result.append(prev);continue
            if a['port'] is None:state='registry-only'
            else:
                if a['port'] not in portcache:portcache[a['port']]=check(a['port'])
                state=portcache[a['port']]
            payload={**a,'state':state,'checked_at':stamp(clock()),'qa':'not-run','next':'Open local app or verify pinned source/QA' if state=='http-responding' else 'Hold runtime until verified; preserve existing data'}
            tries=old[2]+1 if old and old[0]==fp else 1
            self.db.execute('BEGIN IMMEDIATE')
            try:
                self.db.execute('insert into observations values(?,?,?,?,?) on conflict(day,app) do update set fingerprint=excluded.fingerprint,payload=excluded.payload,attempts=excluded.attempts',(day,a['id'],fp,canonical(payload),tries))
                if manual:self.db.execute("update request set state='observed-not-QA' where day=? and app=? and action='check'",(day,a['id']))
                self.db.execute('COMMIT')
            except BaseException:self.db.execute('ROLLBACK');raise
            result.append(payload)
        return result
    def requests(self,day):
        return [{'app':a,'action':x,'state':s} for a,x,s in self.db.execute('select app,action,state from request where day=? order by app,action',(day,))]
def local_ci_config(root,apps):
    p=root/'jenkins-jobs.json'
    if not p.exists():return [],{}
    c=obj(p);req(set(c)=={'jobs','app_jobs'} and isinstance(c['jobs'],list) and len(c['jobs'])<=100 and isinstance(c['app_jobs'],dict),'CI config invalid')
    jobs=c['jobs'];req(len(set(jobs))==len(jobs) and all(isinstance(j,str) and re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,99}',j) for j in jobs),'CI job name invalid')
    valid={a['id'] for a in apps};mapping={}
    for app,js in c['app_jobs'].items():
        if app not in valid:continue
        req(isinstance(js,list) and len(js)<=10 and all(j in jobs for j in js),'CI mapping invalid')
        mapping[app]=js
    return jobs,mapping
def cloud_observations(root,clock=now):
    p=root/'cloud-observations.json'
    if not p.exists():return []
    data=obj(p);req(isinstance(data,list) and len(data)<=50,'cloud cache invalid')
    out=[]
    for x in data:
        req(isinstance(x,dict) and set(x)=={'provider','name','state','observed_at','detail','commit','deployed_at'},'cloud cache fields invalid')
        req(x['provider'] in PROVIDERS,'cloud provider invalid')
        item={k:txt(x[k],n) for k,n in [('provider',20),('name',100),('state',80),('observed_at',40),('detail',220),('commit',40),('deployed_at',40)]}
        req(not item['commit'] or re.fullmatch('[a-f0-9]{40}',item['commit']),'invalid commit')
        t=dt.datetime.fromisoformat(item['observed_at'].replace('Z','+00:00'));req(t.tzinfo is not None,'timestamp must include offset')
        age=(clock()-t).total_seconds();req(age>=-300,'future observation')
        if item['deployed_at']:
            d=dt.datetime.fromisoformat(item['deployed_at'].replace('Z','+00:00'));req(d.tzinfo is not None,'invalid release time')
        item['freshness']='cached' if age<=86400 else 'stale-cache'
        out.append(item)
    return out
def private_dir(root):
    p=Path(root)
    req(p.is_absolute() and p.parent.is_dir(),'private root requires existing absolute parent')
    for a in (p,*p.parents):
        if a.exists():req(not linked(a),'linked private ancestor')
    req(p.resolve()==p,'private root must be canonical')
    req(not (p/'.git').exists() and not any((a/'.git').exists() for a in p.parents),'no repository data destination')
    p.mkdir(exist_ok=True);return p
@contextmanager
def run_lock(root):
    p=root/'workflow.lock'
    if p.exists():req(not linked(p),'linked lock')
    with p.open('a+b') as f:
        f.seek(0,2)
        if f.tell()==0:f.write(b'x');f.flush()
        f.seek(0);taken=False
        try:
            if os.name=='nt':
                import msvcrt;msvcrt.locking(f.fileno(),msvcrt.LK_NBLCK,1)
            else:
                import fcntl;fcntl.flock(f,fcntl.LOCK_EX|fcntl.LOCK_NB)
            taken=True
        except OSError:pass
        try:yield taken
        finally:
            if taken:
                f.seek(0)
                if os.name=='nt':msvcrt.locking(f.fileno(),msvcrt.LK_UNLCK,1)
                else:fcntl.flock(f,fcntl.LOCK_UN)
def monitors():
    out=[]
    for name,port,path in [('Prometheus',9090,'/-/ready'),('Grafana',3000,'/api/health'),('Loki',3100,'/ready'),('Jenkins',8080,'/login')]:
        c=http.client.HTTPConnection('127.0.0.1',port,timeout=1.5)
        try:
            c.request('GET',path,headers={'Connection':'close'});r=c.getresponse();state='http-responding' if r.status==200 else 'auth-required' if r.status in (401,403) else 'http-unverified'
        except (OSError,http.client.HTTPException):state='not-reachable'
        finally:c.close()
        out.append({'name':name,'state':state,'checked_at':stamp(now())})
    return out
def snapshot_summary(path):
    if not path:return {'state':'unknown'}
    try:
        o=obj(path);st=o['generated_at'];observed=dt.datetime.fromisoformat(st.replace('Z','+00:00'));age=(now()-observed).total_seconds()
        req(-30<=age<=1800,'stale snapshot');services=[]
        for s in o.get('services',[])[:10]:services.append({'name':txt(s['name'],60),'state':txt(s['state'],60)})
        return {'state':'fresh','checked_at':st,'services':services,'mission_day':o.get('mission_day'),'practice':'unreported unless independent ledger verified'}
    except (ValueError,KeyError,OSError,TypeError):return {'state':'unknown-or-stale'}
def write_atomic(p,data):
    p.parent.mkdir(parents=True,exist_ok=True);req(not linked(p.parent),'linked output folder')
    if p.exists():req(not linked(p),'linked output')
    with tempfile.NamedTemporaryFile(mode='w',encoding='utf8',dir=p.parent,prefix='.workflow-',delete=False) as f:
        t=Path(f.name);f.write(data);f.flush();os.fsync(f.fileno())
    os.replace(t,p)
def render(report):
    esc=lambda x:html.escape(str(x),quote=True)
    rows=[]
    for a in report['apps']:
        name=esc(a['name']);url=f'http://127.0.0.1:{a["port"]}/' if a['port'] else None
        rows.append('<tr><td>'+('<a href="'+url+'">'+name+'</a>' if url else name)+'</td><td>'+esc(a['version'] or 'unknown')+'</td><td>'+esc(a['category'])+'</td><td>'+esc(a['state'])+'</td><td>'+esc(a['qa'])+'</td><td>'+esc(a.get('ci','not configured'))+'</td></tr>')
    sites=''.join('<li><strong>'+esc(x['role'])+'</strong> · '+esc(x['name'])+' · '+esc(x['state'])+' — '+esc(x['next'])+'</li>' for x in report['sites'])
    jobs=''.join('<tr><td>'+esc(j['job'])+'</td><td>'+esc(j.get('build',''))+'</td><td>'+esc(j['state'])+'</td><td>'+esc(j.get('observed','unknown'))+'</td></tr>' for j in report['jenkins'])
    monitors=''.join('<li>'+esc(x['name'])+' · '+esc(x['state'])+' · '+esc(x['checked_at'])+'</li>' for x in report.get('monitors',[]))
    requests=''.join('<li>'+esc(x['app'])+' · '+esc(x['action'])+' · '+esc(x['state'])+'</li>' for x in report.get('requests',[]))
    cloud=''.join('<tr><td>'+esc(x['provider'])+'</td><td>'+esc(x['name'])+'</td><td>'+esc(x['state'])+'</td><td>'+esc(x['freshness'])+'</td><td>'+esc(x['detail'])+' '+esc(x.get('commit',''))+'</td></tr>' for x in report.get('cloud',[]))
    return '<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>DayPilot · Daily Operations</title><style>body{font:16px system-ui;margin:25px auto;max-width:1050px;padding:0 18px;background:#101827;color:#e8f0ff}a{color:#89d5ff}table{width:100%;border-collapse:collapse}td,th{border-bottom:1px solid #39516c;padding:9px;text-align:left}section{background:#1c2b44;padding:18px;border-radius:15px;margin:15px 0;overflow:auto}strong{color:#75dfbb}small{color:#a8b7d3}</style><h1>DayPilot · Daily Operations</h1><p>'+esc(report['day'])+' · '+esc(report['updated'])+'</p><section><h2>Three website plan</h2><ul>'+sites+'</ul><small>No deployment or payment enabled.</small></section><section><h2>'+str(len(rows))+' registered apps</h2><p>Local HTTP observation is not functional QA; registry-only items need on-demand checks.</p><table><thead><tr><th>App</th><th>Version marker</th><th>Track</th><th>Observed</th><th>QA</th><th>CI receipt / plan</th></tr></thead><tbody>'+''.join(rows)+'</tbody></table></section><section><h2>Jenkins historical receipts</h2><p>Last completed build receipt, not fresh execution or current health.</p><table><tr><th>Job</th><th>Build</th><th>Result</th><th>Timestamp UTC</th></tr>'+jobs+'</table></section><section><h2>Live local infrastructure</h2><ul>'+monitors+'</ul><p>Container and Kubernetes readiness require separate verified observations.</p></section><section><h2>Owner requests</h2><ul>'+requests+'</ul></section><section><h2>Connected cloud &amp; devices</h2><p>Private cached observations; not automatic API access or health proof. Offline cache remains available.</p><table><tr><th>Provider</th><th>Resource</th><th>Observed state</th><th>Freshness</th><th>Evidence</th></tr>'+cloud+'</table></section><section><h2>Online / offline</h2><p>Offline work records persist locally. Hosted signed transport for this workflow is HOLD; existing legacy sync untouched. Public releases require exact approved candidate and independent QA.</p></section>'
def main():
    p=argparse.ArgumentParser();p.add_argument('--inventory',required=True);p.add_argument('--private-root',required=True);p.add_argument('--snapshot');p.add_argument('--jenkins');p.add_argument('--request',nargs=2);a=p.parse_args()
    root=private_dir(a.private_root)
    with run_lock(root) as locked:
        if not locked:print('Workflow already running; skipped');return
        apps=app_rows(obj(a.inventory));day=now().astimezone(IST).date().isoformat();w=Workflow(root/'workflow.sqlite')
        try:
            if a.request:print('Request:',w.request(day,*a.request,apps))
            rows=w.observe(day,apps);sites=[{'role':SITES[x['name']][0], 'name':x['name'],'state':x['state'],'next':SITES[x['name']][1]} for x in rows if x['name'] in SITES]
            try:jobs,mapping=local_ci_config(root,apps);receipts=job_receipts(a.jenkins,jobs)
            except (ValueError,OSError,KeyError,TypeError):receipts=[];mapping={}
            latest={x['job']:x for x in receipts}
            for x in rows:
                matched=mapping.get(x['id'],[]);x['ci']='; '.join(j+' #'+str(latest.get(j,{}).get('build','?'))+' '+latest.get(j,{}).get('state','unknown') for j in matched) if matched else 'Normal-user CI plan pending exact source'
            try:cloud=cloud_observations(root)
            except (ValueError,OSError,TypeError,KeyError):cloud=[]
            r={'schema':2,'day':day,'updated':stamp(now()),'apps':rows,'sites':sites,'jenkins':receipts,'cloud':cloud,'monitors':monitors(),'snapshot':snapshot_summary(a.snapshot),'requests':w.requests(day),'online_sync':'HOLD new workflow transport; existing sync unchanged','paid_calls':0,'public_writes':0}
            dest=root/'workflow.json';write_atomic(dest,canonical(r));write_atomic(dest.with_suffix('.html'),render(r));print(json.dumps({'apps':len(rows),'sites':len(sites),'jenkins_receipts':len(r['jenkins']),'responding':sum(x['state']=='http-responding' for x in rows),'report':str(dest)}))
        finally:w.close()
if __name__=='__main__':main()
