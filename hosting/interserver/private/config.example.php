<?php
// Copy to private/config.php outside the document root. Use only a dedicated Care Finder database.
return [
    'dsn'=>'mysql:host=localhost;dbname=REPLACE_DB;charset=utf8mb4',
    'username'=>'REPLACE_USER',
    'password'=>'REPLACE_PASSWORD',
    'origin'=>'https://carefinder.aiello.io',
    'sender'=>'support@stillmatter3d.com',
    'secure'=>true,
    'mail_mode'=>'disabled', // Set to mail after confirming the hosting account can send from this address.
    'read_only'=>true, // Disable only when the final data import and mail setup are verified.
];
