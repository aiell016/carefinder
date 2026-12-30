#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
out=carefinder-release
if [[ -e "$out" ]]; then echo "Choose a clean checkout with no previous carefinder-release directory." >&2; exit 1; fi
npm run build
mkdir -p "$out"/{public_html,private/data}
cp -R dist/. "$out/public_html/"
cp hosting/interserver/public_html/{.htaccess,api.php} "$out/public_html/"
cp hosting/interserver/private/{bootstrap.php,config.example.php,directory.sql,hospitals.php,import.php,users.php,users.sql} "$out/private/"
cp server/data/{source.json,hospitals.json.gz,zip-areas.json.gz} "$out/private/data/"
cp hosting/interserver/README.md "$out/private/README.md"
test -f "$out/public_html/index.html"
test ! -e "$out/private/config.php"
test -z "$(find "$out/public_html" -type f \( -name '*.gz' -o -name '*.sql' -o -name 'config.php' -o -name '.env*' -o -name '*.map' \) -print -quit)"
