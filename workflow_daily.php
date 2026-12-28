<?php
declare(strict_types=1);
// Strict owner-only aggregate import. No credentials, app names, paths, commands or remote transport.
function wf_owner(?array $user, mixed $configured): bool {
    return is_string($configured) && preg_match('/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/D',$configured) === 1
        && is_array($user) && is_string($user['id'] ?? null) && hash_equals($configured,$user['id']);
}
function wf_csrf(mixed $stored,mixed $provided): bool {
    return is_string($stored) && strlen($stored)>=32 && is_string($provided) && hash_equals($stored,$provided);
}
function wf_require(bool $ok,string $reason='Invalid aggregate.'): void {
    if (!$ok) throw new InvalidArgumentException($reason);
}
function wf_keys(mixed $v,array $keys): array {
    wf_require(is_array($v) && !array_is_list($v));
    $have=array_keys($v);sort($have);sort($keys);wf_require($have===$keys,'Unexpected aggregate fields.');
    return $v;
}
function wf_time(mixed $v): DateTimeImmutable {
    wf_require(is_string($v) && preg_match('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/D',$v)===1,'Use exact UTC timestamp.');
    $t=DateTimeImmutable::createFromFormat('!Y-m-d\TH:i:s\Z',$v,new DateTimeZone('UTC'));
    wf_require($t!==false && $t->format('Y-m-d\TH:i:s\Z')===$v,'Invalid timestamp.');
    return $t;
}
function wf_counts(mixed $v,array $keys,int $cap): array {
    $v=wf_keys($v,array_merge($keys,['total']));$out=[];$sum=0;
    foreach($keys as $k){wf_require(is_int($v[$k]) && $v[$k]>=0 && $v[$k]<=$cap);$out[$k]=$v[$k];$sum+=$v[$k];}
    wf_require(is_int($v['total']) && $v['total']===$sum && $sum<=$cap,'Counters do not reconcile.');
    $out['total']=$sum;return $out;
}
function wf_map(mixed $v,array $keys,array $states): array {
    $v=wf_keys($v,$keys);$out=[];
    foreach($keys as $k){wf_require(is_string($v[$k]) && in_array($v[$k],$states,true),'Unsupported observation state.');$out[$k]=$v[$k];}
    return $out;
}
function wf_validate(string $raw,DateTimeImmutable $clock): array {
    wf_require(strlen($raw)>0 && strlen($raw)<=16384,'Aggregate exceeds 16 KiB.');
    $v=wf_keys(json_decode($raw,true,16,JSON_THROW_ON_ERROR),['schema','day','generated_at','oldest_app_observed_at','app_counts','sites','services','ci_counts','cloud','requests']);
    wf_require($v['schema']===1 && is_string($v['day']),'Unsupported schema.');
    $generated=wf_time($v['generated_at']);
    wf_require($generated->getTimestamp() <= $clock->getTimestamp()+300 && $generated->getTimestamp() >= $clock->getTimestamp()-30*86400,'Report timestamp outside import window.');
    wf_require($generated->setTimezone(new DateTimeZone('Asia/Kolkata'))->format('Y-m-d')===$v['day'],'Report day does not match IST capture day.');
    $oldest=$v['oldest_app_observed_at'];
    if($oldest!==null){$obs=wf_time($oldest);wf_require($obs<=$generated,'Observation cannot be newer than report.');}
    $states=['responded','unreachable','registry-only','unknown'];
    $apps=wf_counts($v['app_counts'],['responded','unreachable','registry_only','other'],100);
    wf_require($apps['total']===0 ? $oldest===null : $oldest!==null,'Missing observation time.');
    $cloud=wf_keys($v['cloud'],['render','replit','google','microsoft','samsung']);$cloudOut=[];
    foreach(['render','replit','google','microsoft','samsung'] as $p){
        $c=wf_keys($cloud[$p],['state','observed_at']);
        wf_require(in_array($c['state'],['cached-deploy','connected-read','empty','unavailable','unknown'],true));
        if($c['observed_at']!==null){$time=wf_time($c['observed_at']);wf_require($time<=$generated,'Cloud observation is newer than report.');}else{wf_require($c['state']==='unknown','Missing connector observation timestamp.');}
        $cloudOut[$p]=['state'=>$c['state'],'observed_at'=>$c['observed_at']];
    }
    return ['schema'=>1,'day'=>$v['day'],'generated_at'=>$v['generated_at'],'oldest_app_observed_at'=>$oldest,'app_counts'=>$apps,
        'sites'=>wf_map($v['sites'],['build','try','buy'],$states),'services'=>wf_map($v['services'],['prometheus','grafana','loki','jenkins'],['responded','unreachable','auth-required','unknown']),
        'ci_counts'=>wf_counts($v['ci_counts'],['success','failure','other'],100),'cloud'=>$cloudOut,'requests'=>wf_counts($v['requests'],['pending','observed','held','other'],500)];
}
function wf_canonical(array $report): string {return json_encode($report,JSON_THROW_ON_ERROR|JSON_UNESCAPED_SLASHES);}
function wf_store(PDO $pdo,string $owner,array $report,DateTimeImmutable $clock): array {
    wf_require(preg_match('/^[a-f0-9-]{36}$/D',$owner)===1);
    $body=wf_canonical($report);$digest=hash('sha256',$body);$capture=wf_time($report['generated_at'])->getTimestamp();$receipt=$clock->getTimestamp();
    $sqlite=$pdo->getAttribute(PDO::ATTR_DRIVER_NAME)==='sqlite';
    wf_require($sqlite || $pdo->getAttribute(PDO::ATTR_DRIVER_NAME)==='mysql','Unsupported database.');
    $pdo->beginTransaction();
    try {
        $insert=$pdo->prepare(($sqlite?'INSERT OR IGNORE':'INSERT').' INTO workflow_daily_reports(owner_id,report_day,captured_epoch,digest,payload,received_epoch) VALUES(?,?,?,?,?,?)'.($sqlite?'':' ON DUPLICATE KEY UPDATE owner_id=owner_id'));
        $insert->execute([$owner,$report['day'],$capture,$digest,$body,$receipt]);$inserted=$insert->rowCount()===1;
        $q=$pdo->prepare('SELECT captured_epoch,digest,received_epoch FROM workflow_daily_reports WHERE owner_id=? AND report_day=?'.($sqlite?'':' FOR UPDATE'));
        $q->execute([$owner,$report['day']]);$old=$q->fetch(PDO::FETCH_ASSOC);if(!$old)throw new RuntimeException('Report store unavailable.');
        $prev=(int)$old['captured_epoch'];
        if($capture<$prev || ($capture===$prev && !hash_equals($old['digest'],$digest))) {
            $pdo->rollBack();return ['state'=>'conflict','received_epoch'=>(int)$old['received_epoch']];
        }
        if($capture===$prev){
            $pdo->commit();return ['state'=>$inserted?'accepted':'duplicate','received_epoch'=>(int)$old['received_epoch']];
        }
        $q=$pdo->prepare('UPDATE workflow_daily_reports SET captured_epoch=?,digest=?,payload=?,received_epoch=? WHERE owner_id=? AND report_day=? AND captured_epoch=?');
        $q->execute([$capture,$digest,$body,$receipt,$owner,$report['day'],$prev]);if($q->rowCount()!==1)throw new RuntimeException('Report conflict.');
        $pdo->commit();return ['state'=>'accepted','received_epoch'=>$receipt];
    } catch(Throwable $e){if($pdo->inTransaction())$pdo->rollBack();throw $e;}
}
function wf_latest(PDO $pdo,string $owner): ?array {
    $q=$pdo->prepare('SELECT payload,digest,received_epoch FROM workflow_daily_reports WHERE owner_id=? ORDER BY report_day DESC LIMIT 1');$q->execute([$owner]);$r=$q->fetch(PDO::FETCH_ASSOC);
    if(!$r)return null;
    if(!is_string($r['payload'])||strlen($r['payload'])>16384||!hash_equals($r['digest'],hash('sha256',$r['payload'])))throw new RuntimeException('Report integrity failure.');
    // Historic cache may be older than 30d. Validate structure using original capture timestamp, then display age separately.
    $v=json_decode($r['payload'],true,16,JSON_THROW_ON_ERROR);$validated=wf_validate($r['payload'],wf_time($v['generated_at']??null));
    return ['report'=>$validated,'received_epoch'=>(int)$r['received_epoch']];
}
function wf_fresh(?string $observed,DateTimeImmutable $clock,int $seconds): string{
    if($observed===null)return 'Unknown';
    $age=$clock->getTimestamp()-wf_time($observed)->getTimestamp();
    return $age>=-300 && $age<=$seconds?'Recent observation':'Stale observation';
}
