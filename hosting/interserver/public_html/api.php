<?php
declare(strict_types=1);
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
require_once dirname(__DIR__).'/private/bootstrap.php';
try {
    $config=cfg();
    $method=$_SERVER['REQUEST_METHOD']??'';
    $path=explode('?',$_SERVER['REQUEST_URI']??'/',2)[0];
    if(!str_starts_with($path,'/')||preg_match('/%(?![a-fA-F0-9]{2})/',$path))problem(400,'Invalid path.');
    $parts=array_map('rawurldecode',explode('/',trim($path,'/')));
    if(($parts[0]??'')==='api')array_shift($parts);
    $resource=array_shift($parts);
    $body=[];
    if(!in_array($method,['GET','HEAD'],true)){
        if(!in_array($method,['POST','PUT','PATCH','DELETE'],true))problem(405,'Unsupported method.');
        if(isset($_SERVER['HTTP_ORIGIN'])&&$_SERVER['HTTP_ORIGIN']!==$config['origin'])problem(403,'Origin mismatch.');
        if(strtolower(trim(explode(';',$_SERVER['CONTENT_TYPE']??'')[0]))!=='application/json')
            problem(415,'Send JSON with Content-Type application/json.');
        if($config['read_only']!==false && !($resource==='hospitals'&&$parts===['nearby']&&$method==='POST'))
            problem(503,'Account changes are paused during the move.');
        $raw=file_get_contents('php://input',false,null,0,16385);
        if($raw===false || strlen($raw)>16384)problem(413,'Request too large.');
        try{$body=json_decode($raw,true,32,JSON_THROW_ON_ERROR);}
        catch(JsonException){problem(400,'Invalid JSON.');}
        if(!is_array($body)||!str_starts_with(ltrim($raw),'{'))problem(400,'Send a JSON object.');
    }
    $db=database();
    if(!$parts&&in_array($method,['GET','HEAD'],true)&&in_array($resource,['health','source'],true)){
        $manifest=sql($db,'SELECT manifest FROM cf_source WHERE id=1')->fetchColumn();
        if(!$manifest)problem(503,'Directory is not ready.');
        answer(200,$resource==='health'?['status'=>'ok']:json_decode($manifest,true,32,JSON_THROW_ON_ERROR));
    }
    require_once dirname(__DIR__).'/private/users.php';
    if($resource==='users')userRoutes($db,$method==='HEAD'?'GET':$method,$parts,$body);
    if($resource==='hospitals'){
        require_once dirname(__DIR__).'/private/hospitals.php';
        hospitalRoutes($db,$method,$parts,$body);
    }
    problem(404,'Unknown API route.');
} catch(Throwable $e){
    if(isset($db)&&$db->inTransaction())$db->rollBack();
    error_log('Care Finder request failed ('.get_class($e).', '.$e->getCode().').');
    problem(503,'Directory service unavailable.');
}
