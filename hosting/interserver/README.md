# Care Finder on InterServer

This target serves the existing Vue build and a same-origin PHP API. MariaDB holds the hospital directory, ZIP coordinates, accounts, verification state and new sessions. InterServer is the live site. Keep Render and MongoDB for recovery with legacy registration and editing paused. The initial transfer steps below are for an empty destination only.

## Build and placement

Use the tested **carefinder-interserver** artifact from GitHub Actions, or run `npm ci` and `bash scripts/package-interserver.sh` on Node 24.12 or later in a clean checkout. The archive contains public reference data only. It has no production account export, active credentials or CI test accounts.

1. In the existing hosting package, provision a dedicated website for `carefinder.aiello.io` with its own root. Place only the contents of `public_html/` under the document root. Its sibling `private/` must be outside **every** served root. A subdirectory under the parent site's public webroot is unsafe.
2. Select PHP 8.2 or newer with PDO MySQL, Sodium, JSON and zlib. Use HTTPS and Apache-compatible rewrites. Keep directory listing off. Confirm the selected host preserves the requester IP for rate limiting.
3. Create an empty MariaDB database and a dedicated database user. Grant schema creation rights only for the import. Copy `private/config.example.php` to `private/config.php`, mode 0600, and enter the hosting database settings there. Do not commit settings or a data export. Use a separate runtime user with SELECT, INSERT, UPDATE and DELETE only.
4. For an optional read-only rehearsal, run `php private/import.php --preview` in a separate empty preview database. This imports only public data. Never point production at that database. Tests already exercise this path and a synthetic account import.

## Initial transfer or disaster recovery

Keep a restorable backup. Pause writes on the legacy app for the final snapshot. Keep reads available and prevent the old Render address from taking new account changes after cutover.

1. From an authorized, private POSIX machine with Node and the repository dependencies, supply the read-only Care Finder MongoDB URI through a secret manager as `MONGODB_URI`. Run `node scripts/export-interserver.mjs /absolute/private/carefinder.json.gz`. The path must be new and outside the checkout. A failed point-in-time read stops the export. Do not use chat, GitHub, or a public upload directory for this file. It includes account data and password verifiers.
2. Transfer that file over an authenticated encrypted channel to a private directory on the host, mode 0600. From the release root run `php private/import.php /absolute/private/carefinder.json.gz`. Use an empty dedicated database. The importer refuses existing data and rolls back its data transaction on failure. Sessions are omitted so returning users must sign in again. User IDs, roles, password compatibility, existing suspensions, revisions and deleted records are preserved.
3. Check counts against the snapshot, including active and deleted providers, mapped providers, ZIP areas and user roles. Set the intended HTTPS origin. Enable PHP mail only after verifying the sender is supported. Keep the legacy app writable only if the move is cancelled. Disable SQL read-only mode only on the validated target. Remove the temporary transfer file after reconciliation.
4. Test the new virtual host and certificate before routing public traffic. Check `/api/health`, `/api/source`, `/api/hospitals/city/Kenosha`, ZIP search, the map and denial of unauthenticated account management. Confirm private files cannot be served. Use an authorized test account for mail, sign-in and sign-out. For a new hostname, publish a safe holding page first, configure its Cloudflare DNS, obtain the certificate in DirectAdmin, then verify these paths over public HTTPS before opening writes. Update public links once the move is confirmed.

Keep the previous deployment and database available for rollback. Before any new writes, rollback can restore the earlier DNS settings and resume the old application. After new writes, freeze them first and reconcile the changes before switching traffic back. Do not delete either database as part of a switch.

## Verify a restore before accepting writes

Restore a private, transactionally consistent dump into a second empty schema. Use a private copy of the release configured for that schema, then run `php private/import.php --verify /absolute/private/snapshot.json.gz` before opening it for writes. The verifier uses a read-only transaction. It compares all imported columns, including IDs, roles, account verifiers, revisions, retirement flags, and the manifest, and checks that no sessions or rate limits were seeded. Coordinates allow a rounding difference below 1e-10 degrees. Verification stops on divergence and reports the field without printing values. For a directory-only rehearsal use `--verify --preview`.

After pausing legacy registrations and edits, repeat verification against the final snapshot. A failed comparison means the earlier restore is stale. Keep the target closed and use another empty database for a fresh import. Do not rerun the importer on a populated schema. The verifier is designed for a new database, before any user has logged in or made changes.
