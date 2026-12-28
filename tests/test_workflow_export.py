import unittest,sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'ops'))
from export_workflow_summary import projection
class Tests(unittest.TestCase):
 def fixture(self):
  return {'schema':2,'day':'2026-12-29','updated':'2026-12-28T18:31:00+00:00','apps':[{'name':'private name','path':'private path','id':'private-id','state':'http-responding','checked_at':'2026-12-28T18:30:00+00:00'}],'sites':[{'role':'Build','state':'http-responding'}],'monitors':[{'name':'Jenkins','state':'auth-required'}],'jenkins':[{'job':'private job','state':'SUCCESS'}],'cloud':[{'provider':'Render','name':'private service','state':'deployment recorded live','observed_at':'2026-12-28T18:00:00Z','credential':'private credential'}],'requests':[{'app':'private-id','state':'pending-check'}]}
 def test_redaction(self):
  x=projection(self.fixture());self.assertEqual(x['app_counts']['responded'],1);self.assertNotIn('private',str(x));self.assertEqual(x['cloud']['render']['state'],'cached-deploy')
 def test_ist_midnight(self):self.assertEqual(projection(self.fixture())['day'],'2026-12-29')
 def test_wrong_day(self):
  x=self.fixture();x['day']='2026-12-28'
  with self.assertRaises(ValueError):projection(x)
 def test_future_observation(self):
  x=self.fixture();x['apps'][0]['checked_at']='2026-12-28T19:00:00Z'
  with self.assertRaises(ValueError):projection(x)
 def test_empty(self):
  x=self.fixture();x['apps']=[];v=projection(x);self.assertIsNone(v['oldest_app_observed_at']);self.assertEqual(v['app_counts']['total'],0)
 def test_unknown_provider(self):
  x=self.fixture();x['cloud'][0]['provider']='Bad'
  with self.assertRaises(ValueError):projection(x)
if __name__=='__main__':unittest.main()
