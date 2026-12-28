import datetime as dt,tempfile,unittest,sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'ops'))
from daily_workflow import Workflow,app_rows,render,job_receipts,run_lock,local_ci_config,cloud_observations
class TestWorkflow(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory(dir=Path(__file__).parent);self.root=Path(self.tmp.name);self.file=self.root/'q.sqlite';self.w=Workflow(self.file);self.calls=[];self.t=dt.datetime(2026,12,28,8,tzinfo=dt.timezone.utc)
  self.apps=app_rows({'apps':[{'id':'a','name':'Portfolio local preview','version':'1','category':'Three websites','url':'http://127.0.0.1:8300/'},{'id':'b','name':'Other','version':'','category':'Learning','url':'https://private.example/'}]})
 def tearDown(self):self.w.close();self.tmp.cleanup()
 def check(self,p):self.calls.append(p);return 'http-responding'
 def observe(self,check=None):return self.w.observe('2026-12-28',self.apps,lambda:self.t,check or self.check)
 def test_restart_no_duplicate(self):
  self.observe();self.w.close();self.w=Workflow(self.file);self.observe();self.assertEqual(self.calls,[8300])
 def test_external_not_accessed(self):self.assertEqual(self.observe()[1]['state'],'registry-only')
 def test_request_allowlist(self):
  for a,x in [('missing','check'),('a','deploy')]:
   with self.assertRaises(ValueError):self.w.request('2026-12-28',a,x,self.apps)
 def test_on_demand(self):
  self.observe();self.w.request('2026-12-28','a','check',self.apps);self.observe();self.assertEqual(self.calls,[8300,8300]);self.assertEqual(self.w.requests('2026-12-28')[0]['state'],'observed-not-QA')
 def test_practice_not_completed(self):
  self.w.request('2026-12-28','a','practice',self.apps);self.observe();self.assertEqual(self.w.requests('2026-12-28')[0]['state'],'independent-practice')
 def test_bounded_retry(self):
  f=lambda p:(self.calls.append(p) or 'not-reachable')
  self.observe(f);self.observe(f);self.t+=dt.timedelta(minutes=11);self.observe(f);self.t+=dt.timedelta(minutes=11);self.observe(f);self.assertEqual(len(self.calls),2)
 def test_registry_changed(self):
  self.observe();self.apps[0]['version']='2';self.observe();self.assertEqual(len(self.calls),2)
 def test_no_qa_claim(self):self.assertTrue(all(x['qa']=='not-run' for x in self.observe()))
 def test_duplicate(self):
  with self.assertRaises(ValueError):app_rows({'apps':[{'id':'a','name':'a'},{'id':'a','name':'b'}]})
 def test_jenkins_last_receipt(self):
  d=self.root/'sample-ci'/'builds'/'3';d.mkdir(parents=True);(d/'build.xml').write_text('<build><timestamp>1700000000000</timestamp><result>SUCCESS</result></build>');self.assertEqual(next(x for x in job_receipts(self.root,['sample-ci']) if x['job']=='sample-ci')['state'],'SUCCESS')
 def test_escape_html(self):
  self.apps[0]['name']='<script>x</script>';r={'day':'2026-12-28','updated':'now','apps':self.observe(),'sites':[],'jenkins':[]};self.assertIn('&lt;script&gt;',render(r));self.assertNotIn('<script>',render(r))
 def test_lock_overlap(self):
  with run_lock(self.root) as a:
   self.assertTrue(a)
   with run_lock(self.root) as b:self.assertFalse(b)
 def test_exhausted_manual_request(self):
  self.observe();self.w.db.execute("update observations set attempts=3 where app='a'");self.w.request('2026-12-28','a','check',self.apps);self.observe();self.assertEqual(self.w.requests('2026-12-28')[0]['state'],'retry-exhausted-hold')
 def test_ci_mapping_and_traversal(self):
  import json
  p=self.root/'jenkins-jobs.json';p.write_text(json.dumps({'jobs':['sample-ci'],'app_jobs':{'a':['sample-ci']}}))
  self.assertEqual(local_ci_config(self.root,self.apps),(['sample-ci'],{'a':['sample-ci']}))
  p.write_text(json.dumps({'jobs':['../secrets'],'app_jobs':{}}))
  with self.assertRaises(ValueError):local_ci_config(self.root,self.apps)
 def test_cloud_stale_and_extra_fields(self):
  import json
  p=self.root/'cloud-observations.json';x={'provider':'Render','name':'demo','state':'historical deploy','observed_at':(self.t-dt.timedelta(days=2)).isoformat(),'detail':'No current health proof','commit':'a'*40,'deployed_at':''};p.write_text(json.dumps([x]))
  self.assertEqual(cloud_observations(self.root,lambda:self.t)[0]['freshness'],'stale-cache')
  x['credential']='bad';p.write_text(json.dumps([x]))
  with self.assertRaises(ValueError):cloud_observations(self.root,lambda:self.t)
if __name__=='__main__':unittest.main()
