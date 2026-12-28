<?php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') {http_response_code(404);exit;}
require __DIR__.'/../workflow_daily.php';
function check($v,string $label): void {if(!$v)throw new RuntimeException('FAIL '.$label);echo "PASS $label\n";}
function rejects(callable $f,string $label):void{try{$f();}catch(InvalidArgumentException|JsonException $e){check(true,$label);return;}throw new RuntimeException('Expected rejection: '.$label);}
function sample():array{
 $cloud=[];foreach(['render','replit','google','microsoft','samsung'] as $p)$cloud[$p]=['state'=>'unknown','observed_at'=>null];
 return ['schema'=>1,'day'=>'2026-12-29','generated_at'=>'2026-12-28T18:31:00Z','oldest_app_observed_at'=>'2026-12-28T18:29:00Z','app_counts'=>['responded'=>2,'unreachable'=>1,'registry_only'=>1,'other'=>0,'total'=>4],'sites'=>['build'=>'responded','try'=>'unknown','buy'=>'unreachable'],'services'=>['prometheus'=>'responded','grafana'=>'unknown','loki'=>'unreachable','jenkins'=>'auth-required'],'ci_counts'=>['success'=>1,'failure'=>1,'other'=>0,'total'=>2],'cloud'=>$cloud,'requests'=>['pending'=>1,'observed'=>0,'held'=>0,'other'=>0,'total'=>1]];
}
$clock=new DateTimeImmutable('2026-12-28T18:32:00Z');$owner='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';$other='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
check(wf_owner(['id'=>$owner],$owner),'configured owner');check(!wf_owner(['id'=>$other],$owner)&&!wf_owner(['id'=>$owner],'')&&!wf_owner(null,$owner),'other/anonymous/missing owner denied');
check(!wf_csrf('','')&&!wf_csrf(str_repeat('x',32),'bad')&&wf_csrf(str_repeat('x',32),str_repeat('x',32)),'strict csrf');
$v=sample();$r=wf_validate(json_encode($v),$clock);check($r['day']==='2026-12-29','IST midnight');
$v=sample();$v['app_counts']['responded']='2';rejects(fn()=>wf_validate(json_encode($v),$clock),'numeric strings refused');
$v=sample();$v['app_counts']['total']=99;rejects(fn()=>wf_validate(json_encode($v),$clock),'counter reconciliation');
$v=sample();$v['private_path']='D:/private';rejects(fn()=>wf_validate(json_encode($v),$clock),'extra private fields refused');
$v=sample();$v['day']='2026-12-28';rejects(fn()=>wf_validate(json_encode($v),$clock),'wrong IST day refused');
$v=sample();$v['cloud']['render']['state']='cached-deploy';rejects(fn()=>wf_validate(json_encode($v),$clock),'missing cloud observation refused');
$v=sample();$v['oldest_app_observed_at']='2026-12-28T18:40:00Z';rejects(fn()=>wf_validate(json_encode($v),$clock),'future observation refused');
$v=sample();$v['generated_at']='2026-10-01T12:00:00Z';$v['day']='2026-10-01';rejects(fn()=>wf_validate(json_encode($v),$clock),'expired report refused');
rejects(fn()=>wf_validate(str_repeat('x',16385),$clock),'oversize refused');
function exercise(PDO $db,array $r,string $owner,string $other,DateTimeImmutable $clock):void{
 check(wf_store($db,$owner,$r,$clock)['state']==='accepted','first insert');
 $second=$clock->modify('+1 second');$dup=wf_store($db,$owner,$r,$second);check($dup['state']==='duplicate'&&$dup['received_epoch']===$clock->getTimestamp(),'identical retry preserves receipt');
 $alter=$r;$alter['sites']['build']='unknown';check(wf_store($db,$owner,$alter,$second)['state']==='conflict','same timestamp conflict');
 $new=$r;$new['generated_at']='2026-12-28T18:31:30Z';check(wf_store($db,$owner,$new,$second)['state']==='accepted','newer accepted');
 check(wf_store($db,$owner,$r,$second)['state']==='conflict','older rejected');
 check(wf_latest($db,$other)===null,'owner isolation');
 check(wf_store($db,$other,$r,$clock)['state']==='accepted'&&wf_latest($db,$other)['report']['generated_at']===$r['generated_at'],'separate owner record');
 check(wf_latest($db,$owner)['report']['generated_at']===$new['generated_at'],'latest retained');
}
$db=new PDO('sqlite::memory:',null,null,[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]);
$db->exec('CREATE TABLE workflow_daily_reports(owner_id TEXT,report_day TEXT,captured_epoch INTEGER,digest TEXT,payload TEXT,received_epoch INTEGER,PRIMARY KEY(owner_id,report_day))');
exercise($db,$r,$owner,$other,$clock);
if(getenv('DAYPILOT_WORKFLOW_MYSQL_FIXTURE')==='1'){
 check(getenv('DB_HOST')==='127.0.0.1'&&getenv('DB_NAME')==='daypilot'&&getenv('DB_USER')==='daypilot'&&getenv('DB_PASS')==='test-pass','disposable fixture guard');
 $mysql=new PDO('mysql:host=127.0.0.1;dbname=daypilot;charset=utf8mb4','daypilot','test-pass',[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
 $mysql->exec(file_get_contents(__DIR__.'/../migrations/004_workflow_daily.sql'));
 $o=bin2hex(random_bytes(18));$other2=bin2hex(random_bytes(18));exercise($mysql,$r,$o,$other2,$clock);
}
echo "Workflow fixture tests complete.\n";
