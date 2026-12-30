<?php
declare(strict_types=1);
date_default_timezone_set('UTC');
ini_set('display_errors','0');

function cfg():array {
    static $config=null;
    if($config!==null)return $config;
    $file=__DIR__.'/config.php';
    if(!is_file($file))throw new RuntimeException('Missing local settings.');
    $c=require $file;
    if(!is_array($c)||!str_starts_with($c['dsn']??'','mysql:')||
       !preg_match('~[;:]dbname=([a-zA-Z0-9_]+)(?:;|$)~',$c['dsn'],$name)||
       str_contains($name[1],'REPLACE')||empty($c['username'])||empty($c['password']))
        throw new RuntimeException('Missing database settings.');
    $c+=['secure'=>true,'mail_mode'=>'disabled','read_only'=>true];
    if(!in_array(PHP_SAPI,['cli','cli-server'],true) &&
       ($c['secure']!==true||$c['mail_mode']==='test'||!preg_match('~^https://[a-z0-9.-]+$~D',$c['origin']??'')))
        throw new RuntimeException('Unsafe production settings.');
    return $config=$c;
}
function database():PDO {
    $c=cfg();
    $db=new PDO($c['dsn'],$c['username'],$c['password'],[
        PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_EMULATE_PREPARES=>false,
        PDO::ATTR_DEFAULT_FETCH_MODE=>PDO::FETCH_ASSOC,
        PDO::MYSQL_ATTR_MULTI_STATEMENTS=>false
    ]);
    $db->exec("SET SESSION time_zone='+00:00',sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'");
    return $db;
}
function sql(PDO $db,string $statement,array $params=[]):PDOStatement {
    $q=$db->prepare($statement);
    foreach($params as $i=>$v){
        $type=match(true){is_null($v)=>PDO::PARAM_NULL,is_int($v)=>PDO::PARAM_INT,is_bool($v)=>PDO::PARAM_BOOL,default=>PDO::PARAM_STR};
        $q->bindValue($i+1,$v,$type);
    }
    $q->execute();
    return $q;
}
function answer(int $status,mixed $body):never {
    $json=($status===204||($_SERVER['REQUEST_METHOD']??'')==='HEAD')?'':json_encode($body,JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES);
    http_response_code($status);
    echo $json;
    exit;
}
function problem(int $status,string $error):never {
    answer($status,['error'=>$error]);
}
