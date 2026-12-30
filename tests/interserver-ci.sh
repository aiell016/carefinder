#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
test "${GITHUB_ACTIONS:-}" = true
for p in hosting/interserver/{private,public_html}/*.php; do php -l "$p"; done
node --check scripts/export-interserver.mjs
export CAREFINDER_TEST_OUTBOX
tmp=$(mktemp -d)
CAREFINDER_TEST_OUTBOX="$tmp/verification"
export CAREFINDER_TEST_DATABASE=carefinder_test
export MYSQL_PWD=local_ci_only
db() { mysql -h127.0.0.1 -u root -sN "$CAREFINDER_TEST_DATABASE" "$@"; }
for i in {1..35}; do if db -e 'SELECT 1' >/dev/null 2>&1; then break; fi; sleep 1; done
db -e 'SELECT VERSION()'
cp -R carefinder-release "$tmp/site"
cat > "$tmp/site/private/config.php" <<'PHP'
<?php
return [
  'dsn'=>'mysql:host=127.0.0.1;dbname='.getenv('CAREFINDER_TEST_DATABASE').';charset=utf8mb4',
  'username'=>'root','password'=>getenv('MYSQL_PWD'),
  'secure'=>false,'origin'=>'http://127.0.0.1:8081','read_only'=>getenv('CF_PREVIEW')==='1','mail_mode'=>'test'
];
PHP
db -e 'CREATE DATABASE carefinder_preview'
CAREFINDER_TEST_DATABASE=carefinder_preview CF_PREVIEW=1 php "$tmp/site/private/import.php" --preview
node tests/interserver-fixture.mjs "$tmp/snapshot.gz"
php "$tmp/site/private/import.php" "$tmp/snapshot.gz"
php "$tmp/site/private/import.php" --verify "$tmp/snapshot.gz"
db -e 'UPDATE cf_hospitals SET revision=revision+1 WHERE provider_id="010001"'
if php "$tmp/site/private/import.php" --verify "$tmp/snapshot.gz"; then echo 'Missed revision mismatch'; exit 1; fi
db -e 'UPDATE cf_hospitals SET revision=revision-1 WHERE provider_id="010001"'
php "$tmp/site/private/import.php" --verify "$tmp/snapshot.gz"
if php "$tmp/site/private/import.php" "$tmp/snapshot.gz"; then echo 'Unsafe repeat import'; exit 1; fi
test "$(db -e 'SELECT COUNT(*) FROM cf_hospitals WHERE revision=2')" = 5435
test "$(db -e 'SELECT COUNT(*) FROM cf_hospitals WHERE latitude IS NOT NULL')" = 6164
test "$(db -e 'SELECT COUNT(*) FROM cf_zip_areas')" = 33791
cat > "$tmp/site/router.php" <<'PHP'
<?php
if(preg_match('~^/(api|users|hospitals)(/|$)~',parse_url($_SERVER['REQUEST_URI'],PHP_URL_PATH)))require __DIR__.'/public_html/api.php';
return false;
PHP
php -S 127.0.0.1:8081 -t "$tmp/site/public_html" "$tmp/site/router.php" >"$tmp/server.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
curl --retry 5 --retry-delay 1 --retry-connrefused -fsS http://127.0.0.1:8081/api/health
python3 tests/interserver.py || { grep -E 'Care Finder request failed|Fatal error' "$tmp/server.log" | tail -6 || true; exit 1; }
test "$(db -e 'SELECT COUNT(*) FROM cf_users WHERE legacy_salt IS NOT NULL')" = 0
CHROME_BIN="$(command -v google-chrome)" node tests/interserver-browser.mjs
test ! -e carefinder-release/private/config.php
