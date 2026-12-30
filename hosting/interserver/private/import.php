<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli'){http_response_code(404);exit;}
require __DIR__.'/bootstrap.php';
require __DIR__.'/hospitals.php';

// Run only against a new, dedicated database. The source is never written.
function checkImport(bool $ok,string $reason):void{
    if(!$ok)throw new UnexpectedValueException($reason);
}
function archiveRows(string $file,?string $sha=null):array{
    $compressed=file_get_contents($file);
    checkImport($compressed!==false,'Cannot read input.');
    $raw=gzdecode($compressed,64*1024*1024);
    checkImport($raw!==false&&($sha===null||hash_equals($sha,hash('sha256',$raw))),'Archive integrity check failed.');
    return json_decode($raw,true,40,JSON_THROW_ON_ERROR);
}
function insertRows(PDO $db,string $table,array $columns,iterable $rows):int{
    // Only the literal table and column names below are used to build queries.
    $insert='INSERT INTO '.$table.' ('.implode(',',$columns).') VALUES ';
    $row='('.implode(',',array_fill(0,count($columns),'?')).')';
    $params=[];$n=0;$total=0;
    $flush=static function()use($db,$insert,$row,&$params,&$n){
        if(!$n)return;
        $stmt=sql($db,$insert.implode(',',array_fill(0,$n,$row)),$params);
        checkImport($stmt->rowCount()===$n,'Unexpected insert count.');
        $params=[];$n=0;
    };
    foreach($rows as $values){
        checkImport(count($values)===count($columns),'Mismatched columns.');
        array_push($params,...$values);
        ++$total;
        if(++$n>=200)$flush();
    }
    $flush();
    return $total;
}
function asDate(mixed $value):?string{
    if($value===null)return null;
    checkImport(is_string($value)&&preg_match('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/D',$value)===1,'Invalid account date.');
    return (new DateTimeImmutable($value))->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d H:i:s.v');
}
function mongoId(mixed $id):string{
    checkImport(is_string($id)&&preg_match('/^[a-f0-9]{24}$/D',$id)===1,'Invalid legacy identifier.');
    return $id;
}
function userRows(array $users):Generator {
    foreach($users as $u){
        checkImport(is_string($u['email']??null)&&is_string($u['firstName']??null)&&is_string($u['lastName']??null)
            &&preg_match('/^[a-f0-9]{128}$/D',$u['hash']??'')===1&&preg_match('/^[a-f0-9]{32}$/D',$u['salt']??'')===1,
            'Unsupported account record. No accounts imported.');
        foreach(['admin','disabled','verificationRequired'] as $key)
            checkImport(is_bool($u[$key]??false),'Unexpected account flag.');
        checkImport(!isset($u['verificationHash'])||preg_match('/^[a-f0-9]{64}$/D',$u['verificationHash'])===1,'Invalid verification digest.');
        yield [mongoId($u['_id']??null),strtolower(trim($u['email'])),$u['firstName'],$u['lastName'],$u['hash'],$u['salt'],
            (int)($u['admin']??false),(int)($u['disabled']??false),(int)($u['verificationRequired']??false),$u['accountVersion']??0,
            asDate($u['createdAt']??null),asDate($u['lastLoginAt']??null),asDate($u['emailVerifiedAt']??null),
            $u['verificationHash']??null,asDate($u['verificationExpiresAt']??null),asDate($u['verificationSentAt']??null)];
    }
}
function facilityRows(array $hospitals,array $source,bool $preview):Generator{
    foreach($hospitals as $r){
        $id=$r['provider_id']??'';
        checkImport(preg_match('/^[A-Z0-9]{6}$/D',$id)===1,'Invalid provider identifier.');
        $row=[$id,$preview?null:mongoId($r['_id']??null)];
        foreach(CF_HOSPITAL_FIELDS as $field){
            checkImport(is_string($r[$field]??null),'Invalid facility field.');
            $row[]=$r[$field];
        }
        $flag=$r['emergency_services']??null;
        checkImport(is_bool($flag)||$flag===null,'Invalid status.');
        $facts=array_intersect_key($r,array_flip(['cms_listed','reported_beds','certified_beds','overall_rating','birthing_friendly']));
        if(!$preview)checkImport(is_bool($r['edited']??null)&&is_bool($r['deleted']??null)
            &&is_int($r['revision']??null)&&$r['revision']>0&&isset($r['source_hash'],$r['source_date']),'Missing release fields.');
        yield [...$row,$flag===null?null:(int)$flag,$r['location']['latitude']??null,$r['location']['longitude']??null,
            $r['location_source']??null,json_encode($facts,JSON_THROW_ON_ERROR),$r['source_date']??$source['modified'],
            $r['source_hash']??$source['directory_sha256'],(int)($r['edited']??false),(int)($r['deleted']??false),$r['revision']??1];
    }
}
function zipRows(array $zips):Generator{
    foreach($zips as $zip=>$p){
        checkImport(preg_match('/^[0-9]{5}$/D',(string)$zip)===1&&count($p)===2,'Invalid ZIP point.');
        yield [(string)$zip,$p[1],$p[0]];
    }
}

// Compare every field, including legacy identifiers and credentials. Never log row values.
function verifyRows(PDO $db,string $table,array $columns,iterable $rows):void {
    $actual=[];
    $stmt=$db->query('SELECT '.implode(',',$columns).' FROM '.$table);
    while($row=$stmt->fetch(PDO::FETCH_NUM)) $actual[$row[0]]=$row;
    foreach($rows as $row){
        $found=$actual[$row[0]]??null;
        checkImport($found!==null,"Missing record in $table.");
        foreach($row as $i=>$expected){
            $value=$found[$i];
            if(in_array($columns[$i],['latitude','longitude'],true)&&$expected!==null){
                $ok=is_numeric($value)&&abs((float)$value-(float)$expected)<1e-10;
            }else{
                $ok=$value===$expected||($expected!==null&&$value!==null&&(string)$value===(string)$expected);
            }
            checkImport($ok,"Field mismatch in $table.".$columns[$i]);
        }
        unset($actual[$row[0]]);
    }
    checkImport(!$actual,"Unexpected records in $table.");
}
try {
    $verify=$argc===3&&$argv[1]==='--verify';
    checkImport($verify||($argc===2&&$argv[1]!=='--verify'),'Usage: php private/import.php [--verify] (--preview | /absolute/private/snapshot.json.gz)');
    if($verify)array_shift($argv);
    $preview=$argv[1]==='--preview';
    $data=__DIR__.'/data/';
    $source=json_decode(file_get_contents($data.'source.json'),true,32,JSON_THROW_ON_ERROR);
    $zips=archiveRows($data.'zip-areas.json.gz',$source['zip_sha256']);
    checkImport(count($zips)===$source['zip_areas'],'Incomplete ZIP directory.');
    $directory=archiveRows($data.'hospitals.json.gz',$source['directory_sha256']);
    checkImport(count($directory)===$source['records'],'Incomplete hospital directory.');
    if($preview){
        checkImport(cfg()['read_only']===true,'Preview requires a read-only configuration.');
        $hospitals=$directory;$users=[];
    }else{
        $file=realpath($argv[1]);
        checkImport($file!==false&&is_file($file)&&!str_contains($file,'/public_html/')&&(fileperms($file)&0077)===0,
            'Snapshot must be a private file (mode 0600) outside public_html.');
        $snapshot=archiveRows($file);
        $hospitals=$snapshot['hospitals'];$users=$snapshot['users'];
        checkImport(($snapshot['format']??null)===1&&array_is_list($hospitals)&&array_is_list($users)
            &&$snapshot['counts']['hospitals']===count($hospitals)&&$snapshot['counts']['users']===count($users),
            'Snapshot counts are inconsistent.');
        foreach(['directory_sha256','zip_sha256','records','modified','zip_areas'] as $key)
            checkImport($snapshot['source'][$key]===$source[$key],'Snapshot is from a different directory release.');
        $source=$snapshot['source'];
        checkImport(!array_diff(array_column($directory,'provider_id'),array_column($hospitals,'provider_id')),
            'Snapshot is missing one or more providers.');
        if($users)checkImport(function_exists('sodium_crypto_pwhash_scryptsalsa208sha256'),'Legacy password support is required.');
    }
    unset($directory,$snapshot);
    $db=database();
    $lock='carefinder:'.substr(hash('sha256',(string)$db->query('SELECT DATABASE()')->fetchColumn()),0,32);
    checkImport((int)sql($db,'SELECT GET_LOCK(?,0)',[$lock])->fetchColumn()===1,'An import is already in progress.');
    $tables=['cf_hospitals','cf_users','cf_sessions','cf_auth_attempts','cf_source','cf_zip_areas'];
    $existing=$db->query('SHOW TABLES')->fetchAll(PDO::FETCH_COLUMN);
    checkImport(!array_diff($existing,$tables),'Use a separate Care Finder database.');
    $zipColumns=['zip_code','latitude','longitude'];
    $hospitalColumns=['provider_id','legacy_id',...CF_HOSPITAL_FIELDS,'emergency_services',
        'latitude','longitude','location_source','facts','source_date','source_hash','edited','deleted','revision'];
    $userColumns=['id','email','first_name','last_name','password_hash','legacy_salt','admin','disabled',
        'verification_required','account_version','created_at','last_login_at','email_verified_at','verification_hash',
        'verification_expires_at','verification_sent_at'];
    if($verify){
        $db->exec('SET TRANSACTION READ ONLY');
        $db->beginTransaction();
    }else{
        foreach($existing as $table){
            checkImport(!$db->query("SELECT 1 FROM $table LIMIT 1")->fetchColumn(),'Target contains data. No records were replaced.');
        }
        foreach(['directory.sql','users.sql'] as $file){
            foreach(explode(';',file_get_contents(__DIR__.'/'.$file)) as $ddl)
                if(trim($ddl)!=='')$db->exec($ddl);
        }
        $db->beginTransaction();
        insertRows($db,'cf_zip_areas',$zipColumns,zipRows($zips));
        insertRows($db,'cf_hospitals',$hospitalColumns,facilityRows($hospitals,$source,$preview));
        insertRows($db,'cf_users',$userColumns,userRows($users));
        sql($db,'INSERT INTO cf_source (id,manifest,loaded_at) VALUES (1,?,UTC_TIMESTAMP(3))',[json_encode($source,JSON_THROW_ON_ERROR)]);
    }
    verifyRows($db,'cf_zip_areas',$zipColumns,zipRows($zips));
    verifyRows($db,'cf_hospitals',$hospitalColumns,facilityRows($hospitals,$source,$preview));
    verifyRows($db,'cf_users',$userColumns,userRows($users));
    verifyRows($db,'cf_source',['id','manifest'],[[1,json_encode($source,JSON_THROW_ON_ERROR)]]);
    foreach(['cf_sessions','cf_auth_attempts'] as $table)
        checkImport(!$db->query("SELECT 1 FROM $table LIMIT 1")->fetchColumn(),'Expected an unused target.');
    $hospitalCount=count($hospitals);$zipCount=count($zips);$userCount=count($users);
    $mapped=(int)$db->query('SELECT COUNT(*) FROM cf_hospitals WHERE latitude IS NOT NULL')->fetchColumn();
    checkImport($mapped===count(array_filter($hospitals,fn($h)=>isset($h['location']['latitude']))),'Map point count mismatch.');
    $db->commit();
    echo ($verify?'Verified':'Imported and verified')." $hospitalCount facilities, $mapped mapped, $zipCount ZIP areas, $userCount accounts. No sessions transferred.\n";
}catch(Throwable $e){
    if(isset($db)&&$db->inTransaction())$db->rollBack();
    $error=$e instanceof UnexpectedValueException?$e->getMessage():'Check input, database permissions, schema and PHP extensions.';
    fwrite(STDERR,'Import stopped. '.$error."\n");
    exit(1);
}
