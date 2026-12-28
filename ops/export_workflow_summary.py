"""Export only owner-reviewed aggregate counts, never full private workflow or app/job names."""
import argparse,datetime as dt,json,os,tempfile
from pathlib import Path
from collections import Counter
IST=dt.timezone(dt.timedelta(hours=5,minutes=30))
def req(ok,msg='Invalid local snapshot'):
    if not ok:raise ValueError(msg)
def iso(v):
    req(isinstance(v,str) and len(v)<=40)
    t=dt.datetime.fromisoformat(v.replace('Z','+00:00'));req(t.tzinfo is not None)
    return t.astimezone(dt.timezone.utc)
def utc(t):return t.strftime('%Y-%m-%dT%H:%M:%SZ')
def read(p):
    req(p.is_absolute() and p.resolve()==p and p.is_file() and not p.is_symlink() and p.stat().st_size<=524288,'Unsafe snapshot path')
    return json.loads(p.read_bytes())
def bounded(r,key,cap):
    x=r.get(key,[]);req(isinstance(x,list) and len(x)<=cap and all(isinstance(v,dict) for v in x));return x
def counts(rows,mapper,keys):
    c=Counter(mapper(x) for x in rows);return {k:c[k] for k in keys}|{'total':len(rows)}
def projection(r):
    req(isinstance(r,dict) and r.get('schema')==2)
    g=iso(r['updated']);day=g.astimezone(IST).date().isoformat();req(r['day']==day)
    apps=bounded(r,'apps',100);sites=bounded(r,'sites',3);services=bounded(r,'monitors',10)
    obs=[iso(a['checked_at']) for a in apps];req(all(x<=g for x in obs),'App observation newer than generation')
    states={'http-responding':'responded','not-reachable':'unreachable','registry-only':'registry-only'}
    appc=counts(apps,lambda x:states.get(x.get('state'),'other').replace('-','_'),['responded','unreachable','registry_only','other'])
    sitec={k:'unknown' for k in ('build','try','buy')};seen=set()
    for x in sites:
        k=str(x.get('role','')).lower();req(k in sitec and k not in seen);seen.add(k);sitec[k]=states.get(x.get('state'),'unknown')
    servicec={k:'unknown' for k in ('prometheus','grafana','loki','jenkins')};seen=set()
    for x in services:
        k=str(x.get('name','')).lower()
        if k not in servicec:continue
        req(k not in seen);seen.add(k);servicec[k]='auth-required' if x.get('state')=='auth-required' else states.get(x.get('state'),'unknown')
    ci=counts(bounded(r,'jenkins',100),lambda x:{'SUCCESS':'success','FAILURE':'failure'}.get(x.get('state'),'other'),['success','failure','other'])
    reqs=counts(bounded(r,'requests',500),lambda x:{'pending-check':'pending','observed-not-QA':'observed','retry-exhausted-hold':'held','commit-and-QA-hold':'held','owner-review':'held'}.get(x.get('state'),'other'),['pending','observed','held','other'])
    provider={k:{'state':'unknown','observed_at':None} for k in ('render','replit','google','microsoft','samsung')}
    smap={'deployment recorded live':'cached-deploy','Dot connector read verified':'connected-read','connected; empty list':'empty','native connector unavailable':'unavailable'}
    newest={}
    for x in bounded(r,'cloud',50):
        k=str(x.get('provider','')).lower();req(k in provider)
        t=iso(x['observed_at']);req(t<=g,'Connector observation newer than report')
        if k not in newest or t>newest[k]:provider[k]={'state':smap.get(x.get('state'),'unknown'),'observed_at':utc(t)};newest[k]=t
    return {'schema':1,'day':day,'generated_at':utc(g),'oldest_app_observed_at':utc(min(obs)) if obs else None,'app_counts':appc,'sites':sitec,'services':servicec,'ci_counts':ci,'cloud':provider,'requests':reqs}
def main():
    p=argparse.ArgumentParser();p.add_argument('--private-root',required=True);a=p.parse_args();root=Path(a.private_root)
    req(root.is_absolute() and root.is_dir() and root.resolve()==root and not any((x/'.git').exists() for x in (root,*root.parents)),'Use private non-repository directory')
    source=root/'workflow.json';target=root/'workflow-owner-aggregate.json';req(not target.is_symlink())
    data=projection(read(source));raw=json.dumps(data,ensure_ascii=True,separators=(',',':'));req(len(raw.encode())<=16384)
    with tempfile.NamedTemporaryFile(mode='w',encoding='utf8',dir=root,prefix='.owner-aggregate-',delete=False) as f:
        t=Path(f.name);f.write(raw);f.flush();os.fsync(f.fileno())
    os.replace(t,target);print('Redacted owner aggregate prepared locally; no upload. Apps:',data['app_counts']['total'])
if __name__=='__main__':main()
