<?php
declare(strict_types=1);
if (!defined('DAYPILOT_WORKFLOW_VIEW') || DAYPILOT_WORKFLOW_VIEW !== true) {http_response_code(404);exit;}
$clock=new DateTimeImmutable('now',new DateTimeZone('UTC'));
$notice='';$error='';$entry=null;
$secure=(!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS']!=='off') || (PHP_SAPI==='cli-server' && ($_SERVER['REMOTE_ADDR']??'')==='127.0.0.1' && getenv('DAYPILOT_WORKFLOW_FIXTURE')==='1');
if(!$secure){http_response_code(403);exit('HTTPS is required.');}
$method=$_SERVER['REQUEST_METHOD']??'GET';
if(!in_array($method,['GET','POST'],true)){http_response_code(405);exit;}
if($method==='POST'){
    if(!wf_csrf($_SESSION['csrf']??null,$_POST['csrf']??null)){http_response_code(403);exit('Refresh and try again.');}
    try{
        wf_require((int)($_SERVER['CONTENT_LENGTH']??0)<=65536,'Request too large.');
        $file=$_FILES['summary']??null;wf_require(is_array($file) && ($file['error']??null)===UPLOAD_ERR_OK && is_int($file['size']??null) && $file['size']<=16384 && is_string($file['tmp_name']??null) && is_uploaded_file($file['tmp_name']),'Select a redacted workflow aggregate JSON, maximum 16 KiB.');
        $raw=file_get_contents($file['tmp_name'],false,null,0,16385);wf_require(is_string($raw),'Import unavailable.');
        $report=wf_validate($raw,$clock);$result=wf_store(db(),$user['id'],$report,$clock);
        if($result['state']==='conflict'){http_response_code(409);$error='An older or conflicting report cannot replace a newer daily record.';}
        else{$notice=$result['state']==='duplicate'?'Identical report already received; original receipt retained.':'Aggregate accepted. No task was executed.';}
    }catch(InvalidArgumentException|JsonException $e){http_response_code(422);$error='Invalid aggregate. Use the local redacted exporter; never upload the full private workflow report.';}
    catch(Throwable $e){http_response_code(503);$error='Workflow storage is unavailable. No successful import is claimed.';}
}
try{$entry=wf_latest(db(),$user['id']);}catch(Throwable $e){http_response_code(503);$error=$error?:'Workflow storage unavailable. The additive migration is required in staging.';}
function wf_e(mixed $v):string{return htmlspecialchars((string)$v,ENT_QUOTES|ENT_SUBSTITUTE,'UTF-8');}
$r=$entry['report']??null;
$serviceLabels=['prometheus'=>'Prometheus','grafana'=>'Grafana','loki'=>'Loki','jenkins'=>'Jenkins'];
$siteLabels=['build'=>['Build','Recruiter portfolio'],'try'=>['Try','Project gallery'],'buy'=>['Buy','Business storefront']];
?>
<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>DayPilot | Daily Operations</title><link rel="stylesheet" href="assets/workflow-daily.css?v=1"></head>
<body><header class="top"><a href="workspace.php" class="logo"><span>D</span> DAYPILOT <small>PRIVATE WORKSPACE</small></a><a class="back" href="workspace.php">Back to Control Center</a></header>
<main class="shell"><section class="hero"><div><p class="eyebrow">BUILD · TRY · BUY</p><h1>Daily Operations</h1><p>One private view of local execution, CI receipts, and cloud observations. Evidence, not assumptions.</p></div><div class="badge"><?= $r ? wf_e(wf_fresh($r['generated_at'],$clock,1800)) : 'Awaiting first report' ?></div></section>
<?php if($notice):?><p class="notice" role="status"><?=wf_e($notice)?></p><?php endif;?>
<?php if($error):?><p class="error" role="alert" tabindex="0"><?=wf_e($error)?></p><?php endif;?>
<?php if($r):?>
<section class="meta"><span>IST report day <strong><?=wf_e($r['day'])?></strong></span><span>Generated UTC <strong><?=wf_e($r['generated_at'])?></strong></span><span>Received UTC <strong><?=wf_e(gmdate('Y-m-d H:i:s',$entry['received_epoch']))?></strong></span><span>Oldest app observation <strong><?=wf_e($r['oldest_app_observed_at']??'Unknown')?></strong> <?=wf_e(wf_fresh($r['oldest_app_observed_at'],$clock,1800))?></span></section>
<section class="kpis" aria-label="App counts">
<?php foreach(['total'=>'Registered apps','responded'=>'HTTP responded','unreachable'=>'Not reachable','registry_only'=>'Registry only'] as $key=>$label):?><article class="card"><p><?=wf_e($label)?></p><strong><?=wf_e($r['app_counts'][$key])?></strong><small>Not functional QA</small></article><?php endforeach;?>
</section>
<section class="panel"><h2>Three-website plan</h2><div class="sites"><?php foreach($siteLabels as $k=>$v):?><article class="site"><p class="eyebrow"><?=wf_e($v[0])?></p><h3><?=wf_e($v[1])?></h3><p class="pill"><?=wf_e($r['sites'][$k])?></p><small>Local preview evidence; oldest app age: <?=wf_e(wf_fresh($r['oldest_app_observed_at'],$clock,1800))?>. Release separate.</small></article><?php endforeach;?></div></section>
<div class="grid"><section class="panel"><h2>Infrastructure</h2><p class="muted">Local endpoint observations, not hosted uptime or Kubernetes app health.</p><ul class="list"><?php foreach($serviceLabels as $key=>$label):?><li><span><?=wf_e($label)?></span><strong><?=wf_e($r['services'][$key])?></strong></li><?php endforeach;?></ul></section>
<section class="panel"><h2>CI evidence</h2><div class="ci"><div><strong><?=wf_e($r['ci_counts']['success'])?></strong><small>Historical successes</small></div><div><strong><?=wf_e($r['ci_counts']['failure'])?></strong><small>Historical failures</small></div><div><strong><?=wf_e($r['ci_counts']['other'])?></strong><small>Other / unknown</small></div></div><p class="muted">No build or deployment is triggered by this page.</p><h3>Queued requests</h3><p><?=wf_e($r['requests']['pending'])?> pending · <?=wf_e($r['requests']['observed'])?> observed · <?=wf_e($r['requests']['held'])?> held</p></section></div>
<section class="panel"><h2>Cloud &amp; devices</h2><p class="muted">Cached connector observations only, not standalone OAuth, live service health, or two-way sync.</p><div class="table"><table><thead><tr><th>Provider</th><th>Recorded state</th><th>Freshness</th></tr></thead><tbody><?php foreach($r['cloud'] as $k=>$c):?><tr><td><?=wf_e(ucfirst($k))?></td><td><?=wf_e($c['state'])?></td><td><?=wf_e(wf_fresh($c['observed_at'],$clock,86400))?></td></tr><?php endforeach;?></tbody></table></div></section>
<?php else: ?><section class="panel empty"><h2>No daily aggregate imported yet</h2><p>The source remains on your laptop. Import a redacted owner-approved report to view a real snapshot. Unknown is not zero.</p></section><?php endif;?>
<section class="panel import"><div><p class="eyebrow">OWNER REVIEW</p><h2>Import a daily aggregate</h2><p>Only the local redacted JSON summary, maximum 16 KiB. Do not upload the full workflow file. Signed automatic transport is not enabled.</p></div><form action="workspace.php?view=daily" method="post" enctype="multipart/form-data"><input type="hidden" name="csrf" value="<?=wf_e($csrf)?>"><label for="summary">Redacted workflow JSON</label><input type="file" name="summary" id="summary" accept=".json,application/json" required><button type="submit">Import reviewed aggregate</button></form></section>
<p class="footer">Private · manual import only · no paid service, release or task execution.</p></main></body></html>
