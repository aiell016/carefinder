<?php
declare(strict_types=1);

// Keep account projections explicit. Session and credential fields never go to the directory.
function cfIdentity(array $row): array {
    return ['email'=>$row['email'], 'firstName'=>$row['first_name'], 'lastName'=>$row['last_name'],
        'admin'=>(bool)$row['admin'], 'auth'=>true];
}

function cfSessionHash(): ?string {
    $token=($_SERVER['HTTP_X_ACCESS_TOKEN']??'') ?: ($_COOKIE['cf_session']??null);
    return is_string($token) && preg_match('/^[a-f0-9]{64}$/D',$token) ? hash('sha256',$token) : null;
}

function cfCookie(string $token): void {
    setcookie('cf_session',$token,['path'=>'/', 'secure'=>cfg()['secure'], 'httponly'=>true,
        'samesite'=>'Strict', 'expires'=>$token==='' ? 1 : time()+86400]);
}

function cfAccount(PDO $db): array {
    $hash=cfSessionHash();
    $row=$hash ? sql($db,'SELECT u.email,u.first_name,u.last_name,u.admin
        FROM cf_sessions s JOIN cf_users u ON u.id=s.user_id AND u.account_version=s.account_version
        WHERE s.token_hash=? AND s.expires_at>UTC_TIMESTAMP(3) AND u.disabled=0
          AND (u.verification_required=0 OR u.email_verified_at IS NOT NULL)',[$hash])->fetch(PDO::FETCH_ASSOC) : false;
    if (!$row) problem(401,'Sign in to continue.');
    return cfIdentity($row);
}

function requireAdmin(PDO $db): array {
    $account=cfAccount($db);
    if (!$account['admin']) problem(403,'Administrator access required.');
    return $account;
}

// One shared 15-minute budget across all four authentication actions.
// Use the web server's resolved peer only. Never trust a forwarded address from the client.
function cfLimit(PDO $db): void {
    $address=inet_pton($_SERVER['REMOTE_ADDR']??'127.0.0.1') ?: 'unknown';
    $key=hash('sha256',strlen($address)===16 ? substr($address,0,7) : $address);
    $db->beginTransaction();
    try {
        sql($db,'INSERT INTO cf_auth_attempts(client_hash,attempts,reset_at)
            VALUES(?,1,UTC_TIMESTAMP(3)+INTERVAL 15 MINUTE)
            ON DUPLICATE KEY UPDATE attempts=IF(reset_at<=UTC_TIMESTAMP(3),1,LEAST(31,attempts+1)),
            reset_at=IF(reset_at<=UTC_TIMESTAMP(3),VALUES(reset_at),reset_at)',[$key]);
        [$count,$retry]=sql($db,'SELECT attempts,GREATEST(1,TIMESTAMPDIFF(SECOND,UTC_TIMESTAMP(3),reset_at)+1)
            FROM cf_auth_attempts WHERE client_hash=?',[$key])->fetch(PDO::FETCH_NUM);
        $db->commit();
    } catch (Throwable $e) {
        if ($db->inTransaction()) $db->rollBack();
        throw $e;
    }
    header('RateLimit-Policy: "30-in-15min";q=30;w=900');
    header('RateLimit: "30-in-15min";r='.max(0,30-(int)$count).';t='.(int)$retry);
    if ($count>30) {
        header('Retry-After: '.(int)$retry);
        problem(429,'Too many attempts. Please try again later.');
    }
    if ((int)$count===1) {
        sql($db,'DELETE FROM cf_auth_attempts WHERE reset_at<=UTC_TIMESTAMP(3) LIMIT 100');
        sql($db,'DELETE FROM cf_sessions WHERE expires_at<=UTC_TIMESTAMP(3) LIMIT 100');
    }
}

function cfHashPassword(#[SensitiveParameter] string $password): string {
    if (defined('PASSWORD_ARGON2ID')) return password_hash($password,PASSWORD_ARGON2ID);
    if (function_exists('sodium_crypto_pwhash_str')) {
        return sodium_crypto_pwhash_str($password,SODIUM_CRYPTO_PWHASH_OPSLIMIT_INTERACTIVE,
            SODIUM_CRYPTO_PWHASH_MEMLIMIT_INTERACTIVE);
    }
    // Never silently truncate a long password on a bcrypt-only host.
    if (strlen($password)>72 || str_contains($password,"\0")) problem(503,'Password service unavailable. Contact support.');
    return password_hash($password,PASSWORD_BCRYPT,['cost'=>12]);
}

function cfMatches(#[SensitiveParameter] string $password, #[SensitiveParameter] array $user): bool {
    $hash=$user['password_hash'];
    if ($user['legacy_salt']!==null) {
        // Node scrypt(password, salt, 64) used the 32 ASCII hex characters as supplied.
        if (!function_exists('sodium_crypto_pwhash_scryptsalsa208sha256')) {
            problem(503,'Legacy sign-in requires PHP Sodium. Contact support.');
        }
        if (!preg_match('/^[a-f0-9]{32}$/D',$user['legacy_salt']) || !preg_match('/^[a-f0-9]{128}$/D',$hash)) return false;
        $key=sodium_crypto_pwhash_scryptsalsa208sha256(64,$password,$user['legacy_salt'],
            SODIUM_CRYPTO_PWHASH_SCRYPTSALSA208SHA256_OPSLIMIT_INTERACTIVE,
            SODIUM_CRYPTO_PWHASH_SCRYPTSALSA208SHA256_MEMLIMIT_INTERACTIVE);
        return hash_equals($hash,bin2hex($key));
    }
    if (str_starts_with($hash,'$argon2id$') && !defined('PASSWORD_ARGON2ID')) {
        if (!function_exists('sodium_crypto_pwhash_str_verify')) problem(503,'Password service unavailable. Contact support.');
        return sodium_crypto_pwhash_str_verify($hash,$password);
    }
    if (str_starts_with($hash,'$2') && (strlen($password)>72 || str_contains($password,"\0"))) return false;
    return password_verify($password,$hash);
}

// Tests run on the PHP development server with a private, runner-created directory.
// Never expose test codes in JSON, mail, logs or the served document tree.
function cfTestOutbox(): ?string {
    $path=getenv('CAREFINDER_TEST_OUTBOX');
    if (PHP_SAPI!=='cli-server' || cfg()['mail_mode']!=='test' || !$path || !str_starts_with($path,'/')) return null;
    $dir=realpath(dirname($path));
    $root=realpath($_SERVER['DOCUMENT_ROOT']??'');
    if (!$dir || !$root || str_starts_with($dir.'/',rtrim($root,'/').'/') || is_link($path)
        || !is_dir($dir) || ($permissions=fileperms($dir))===false || ($permissions&0077)!==0
        || !is_writable($dir) || (file_exists($path) && !is_file($path))) return null;
    return $dir.'/'.basename($path);
}

function cfTestDelivery(string $email, #[SensitiveParameter] string $token): bool {
    $path=cfTestOutbox();
    if (!$path || !str_ends_with($email,'.test')) return false;
    $mask=umask(0077);
    try {
        $file=tempnam(dirname($path),'cf-');
        if (!$file || dirname($file)!==dirname($path)) return false;
        return chmod($file,0600) && file_put_contents($file,$token,LOCK_EX)===64 && rename($file,$path);
    } finally {
        umask($mask);
        if (!empty($file) && file_exists($file)) unlink($file);
    }
}

function cfCanMail(string $email): bool {
    $config=cfg();
    if ($config['mail_mode']==='test') return str_ends_with($email,'.test') && cfTestOutbox()!==null;
    if ($config['mail_mode']!=='mail' || !function_exists('mail')) return false;
    $origin=rtrim($config['origin'],'/');
    $sender=$config['sender'];
    if (!filter_var($origin,FILTER_VALIDATE_URL) || !preg_match('~^https://[a-zA-Z0-9.-]+(?::[0-9]+)?$~D',$origin)
        || preg_match('/[\r\n\x00]/',$sender)) return false;
    if (preg_match('/^[^<>]*<([^<>]+)>$/D',$sender,$matches)) $sender=$matches[1];
    return (bool)filter_var($sender,FILTER_VALIDATE_EMAIL);
}

function cfVerification(PDO $db, string $id, string $email, int $status=202): never {
    if (!cfCanMail($email) || !filter_var($email,FILTER_VALIDATE_EMAIL))
        problem(503,'Email verification is temporarily unavailable. Please try again later.');
    $token=bin2hex(random_bytes(32));
    $issued=sql($db,'UPDATE cf_users SET verification_hash=?,verification_sent_at=UTC_TIMESTAMP(3),
        verification_expires_at=UTC_TIMESTAMP(3)+INTERVAL 1 DAY
        WHERE id=? AND email=? AND disabled=0 AND email_verified_at IS NULL
          AND (verification_sent_at IS NULL OR verification_sent_at<=UTC_TIMESTAMP(3)-INTERVAL 1 MINUTE)',
        [hash('sha256',$token),$id,$email]);
    if (!$issued->rowCount()) {
        header('Retry-After: 60');
        problem(429,'Please wait one minute before requesting another link.');
    }
    if (cfg()['mail_mode']==='test') {
        if (!cfTestDelivery($email,$token)) problem(503,'Test delivery is unavailable.');
    } else {
        $link=rtrim(cfg()['origin'],'/').'/#/verify-email?token='.$token;
        $message="Confirm your Care Finder account by opening this link and selecting\r\n".
            "Verify email. The link expires in 24 hours. If you did not request an\r\n".
            "account, ignore this email.\r\n\r\n".$link;
        $sent=@mail($email,'Verify your Care Finder email address',$message,
            ['From'=>cfg()['sender'],'Content-Type'=>'text/plain; charset=UTF-8']);
        if (!$sent) problem(503,'Verification email could not be sent. Use Resend verification after one minute.');
    }
    answer($status,['verificationRequired'=>true,'message'=>'Check your inbox for a verification link before signing in.']);
}

function cfRegister(PDO $db, #[SensitiveParameter] array $body): never {
    $email=is_string($body['email']??null) ? strtolower(trim($body['email'])) : '';
    $first=is_string($body['firstName']??null) ? trim($body['firstName']) : '';
    $last=is_string($body['lastName']??null) ? trim($body['lastName']) : '';
    $password=$body['password']??null;
    if (strlen($email)>254 || !filter_var($email,FILTER_VALIDATE_EMAIL)
        || !preg_match('/^.{1,100}$/usD',$first) || !preg_match('/^.{1,100}$/usD',$last)
        || !is_string($password) || !preg_match('/^.{12,128}$/usD',$password)) {
        problem(400,'Enter your name, a valid email, and a password of 12–128 characters.');
    }
    if (!cfCanMail($email)) problem(503,'Registration is temporarily unavailable while email verification is being configured.');
    $id=bin2hex(random_bytes(12));
    try {
        sql($db,'INSERT INTO cf_users(id,email,first_name,last_name,password_hash,verification_required,created_at)
            VALUES(?,?,?,?,?,1,UTC_TIMESTAMP(3))',[$id,$email,$first,$last,cfHashPassword($password)]);
    } catch (PDOException $e) {
        if (($e->errorInfo[1]??0)===1062) problem(409,'An account already uses that email.');
        throw $e;
    }
    cfVerification($db,$id,$email,201);
}

function cfLogin(PDO $db, #[SensitiveParameter] array $body, bool $resend): never {
    $email=$body['email']??null;
    $password=$body['password']??null;
    if (!is_string($email) || strlen($email)>254 || !is_string($password) || !preg_match('/^.{0,128}$/usD',$password)) {
        problem(400,$resend?'Enter your email and password.':'Enter an email and password.');
    }
    $user=sql($db,'SELECT id,email,first_name,last_name,admin,disabled,account_version,
        verification_required,email_verified_at,password_hash,legacy_salt FROM cf_users WHERE email=?',
        [strtolower(trim($email))])->fetch(PDO::FETCH_ASSOC);
    if (!$user || $password==='') {
        // Do a password operation even when the address isn't registered.
        cfHashPassword('no-account');
        problem(401,'Incorrect email or password.');
    }
    if (!cfMatches($password,$user) || $user['disabled']) problem(401,'Incorrect email or password.');
    if ($resend) {
        if ($user['email_verified_at']) answer(200,['message'=>'Your email is already verified. Sign in to continue.']);
        cfVerification($db,$user['id'],$user['email']);
    }
    if ($user['verification_required'] && !$user['email_verified_at'])
        problem(403,'Verify your email before signing in. You can request another verification link below.');

    $upgrade=$user['legacy_salt']!==null ? cfHashPassword($password) : null;
    $token=bin2hex(random_bytes(32));
    $db->beginTransaction();
    try {
        // Check for suspension, password replacement or deletion during password verification.
        $current=sql($db,'SELECT id,email,first_name,last_name,admin FROM cf_users
            WHERE id=? AND disabled=0 AND account_version=? AND password_hash=?
              AND (verification_required=0 OR email_verified_at IS NOT NULL) FOR UPDATE',
            [$user['id'],$user['account_version'],$user['password_hash']])->fetch(PDO::FETCH_ASSOC);
        if (!$current) {
            $db->rollBack();
            problem(401,'Incorrect email or password.');
        }
        sql($db,'UPDATE cf_users SET password_hash=COALESCE(?,password_hash),legacy_salt=NULL,last_login_at=UTC_TIMESTAMP(3)
            WHERE id=?',[$upgrade,$user['id']]);
        sql($db,'INSERT INTO cf_sessions(token_hash,user_id,account_version,expires_at) VALUES(?,?,?,UTC_TIMESTAMP(3)+INTERVAL 1 DAY)',
            [hash('sha256',$token),$user['id'],$user['account_version']]);
        $db->commit();
    } catch (Throwable $e) {
        if ($db->inTransaction()) $db->rollBack();
        throw $e;
    }
    cfCookie($token);
    answer(200,cfIdentity($current)+['token'=>$token]);
}

const CF_SUMMARY='id,email,first_name,last_name,admin,disabled,created_at,last_login_at,email_verified_at';

function cfSummary(array $row): array {
    $iso=static fn(?string $date): ?string=>$date===null ? null : str_replace(' ','T',$date).'Z';
    return ['id'=>$row['id'],'email'=>$row['email'],'firstName'=>$row['first_name'],'lastName'=>$row['last_name'],
        'admin'=>(bool)$row['admin'],'disabled'=>(bool)$row['disabled'],'createdAt'=>$iso($row['created_at']),
        'lastLoginAt'=>$iso($row['last_login_at']),'emailVerifiedAt'=>$iso($row['email_verified_at'])];
}

function cfDirectory(PDO $db): never {
    $q=$_GET['q']??'';
    $status=$_GET['status']??'all';
    $offset=$_GET['offset']??'0';
    if (!is_string($q) || !preg_match('/^.{0,100}$/usD',$q) || !in_array($status,['all','active','suspended'],true)
        || !is_string($offset) || !preg_match('/^\d+$/D',$offset) || (int)$offset>1000000) {
        problem(400,'Invalid account filters.');
    }
    $where=' WHERE 1=1';
    $params=[];
    if ($status!=='all') {
        $where.=' AND disabled=?';
        $params[]=(int)($status==='suspended');
    }
    if (trim($q)!=='') {
        // LOCATE treats percent, underscore and regex punctuation as literal text.
        $where.=' AND (LOCATE(LOWER(?),email)>0 OR LOCATE(LOWER(?),LOWER(first_name))>0 OR LOCATE(LOWER(?),LOWER(last_name))>0)';
        array_push($params,trim($q),trim($q),trim($q));
    }
    $total=(int)sql($db,'SELECT COUNT(*) FROM cf_users'.$where,$params)->fetchColumn();
    $rows=sql($db,'SELECT '.CF_SUMMARY.' FROM cf_users'.$where.' ORDER BY email,id LIMIT 50 OFFSET '.(int)$offset,
        $params)->fetchAll(PDO::FETCH_ASSOC);
    answer(200,['users'=>array_map('cfSummary',$rows),'total'=>$total]);
}

function cfManage(PDO $db, string $method, string $id, array $body): never {
    $id=strtolower($id);
    $valid=preg_match('/^[a-f0-9]{24}$/D',$id);
    if ($method==='DELETE') {
        if (!$valid || !is_string($body['confirmEmail']??null)) problem(400,'Confirm the account email to delete.');
        // Sessions are revoked atomically by the foreign key cascade.
        $deleted=sql($db,'DELETE FROM cf_users WHERE id=? AND admin=0 AND BINARY email=BINARY ?',[$id,$body['confirmEmail']]);
        if (!$deleted->rowCount()) problem(404,'Account or confirmation does not match; administrator accounts are protected.');
        answer(204,null);
    }
    if (!$valid || !is_bool($body['disabled']??null)) problem(400,'Invalid account or status.');
    $db->beginTransaction();
    try {
        $updated=sql($db,'UPDATE cf_users SET disabled=?,account_version=account_version+1 WHERE id=? AND admin=0',
            [(int)$body['disabled'],$id]);
        if (!$updated->rowCount()) {
            $db->rollBack();
            problem(404,'Ordinary account not found; administrator accounts are protected.');
        }
        sql($db,'DELETE FROM cf_sessions WHERE user_id=?',[$id]);
        $user=sql($db,'SELECT '.CF_SUMMARY.' FROM cf_users WHERE id=?',[$id])->fetch(PDO::FETCH_ASSOC);
        $db->commit();
    } catch (Throwable $e) {
        if ($db->inTransaction()) $db->rollBack();
        throw $e;
    }
    answer(200,cfSummary($user));
}

function userRoutes(PDO $db, string $method, array $parts, #[SensitiveParameter] array $body): never {
    if (($parts[0]??'')==='admin') {
        requireAdmin($db);
        if ($method==='GET' && $parts===['admin','accounts']) cfDirectory($db);
        if (count($parts)===3 && $parts[1]==='accounts' && in_array($method,['PATCH','DELETE'],true))
            cfManage($db,$method,$parts[2],$body);
    }
    if ($method==='GET' && $parts===['me']) answer(200,cfAccount($db));
    if ($method==='POST' && $parts===['logout']) {
        $hash=cfSessionHash();
        if ($hash) sql($db,'DELETE FROM cf_sessions WHERE token_hash=?',[$hash]);
        cfCookie('');
        answer(204,null);
    }
    if ($method!=='POST' || count($parts)!==1 ||
        !in_array($parts[0],['register','login','resend-verification','verify-email'],true)) problem(404,'Unknown API route.');
    cfLimit($db);
    if ($parts[0]==='register') cfRegister($db,$body);
    if ($parts[0]!=='verify-email') cfLogin($db,$body,$parts[0]==='resend-verification');
    $token=$body['token']??null;
    if (!is_string($token) || !preg_match('/^[a-f0-9]{64}$/D',$token)) problem(400,'Invalid or expired verification link.');
    $verified=sql($db,'UPDATE cf_users SET email_verified_at=UTC_TIMESTAMP(3),verification_hash=NULL,
        verification_expires_at=NULL,verification_sent_at=NULL WHERE verification_hash=?
        AND verification_expires_at>UTC_TIMESTAMP(3) AND disabled=0 AND email_verified_at IS NULL',[hash('sha256',$token)]);
    if (!$verified->rowCount()) problem(400,'Invalid or expired verification link. Request a new link from Sign in.');
    answer(200,['message'=>'Email verified. You can now sign in.']);
}
