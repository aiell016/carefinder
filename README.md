# Care Finder

[Care Finder](https://carefinder.aiello.io/) serves the Vue directory and its PHP API on InterServer. MariaDB stores the directory, ZIP points, accounts, verification state and sessions. Searches are public. Only administrators can change hospital listings.

## Production

Follow the [InterServer release guide](hosting/interserver/README.md). Use the tested InterServer artifact and keep the site's private configuration and database intact during upgrades. Never reimport the original snapshot into production. GitHub builds the package without publishing credentials or user data.

The legacy Render site allows searches with registrations and hospital changes paused. Pushes do not deploy to Render. The manual Care Finder workflow on master can redeploy the paused release or the last writable fallback. **Before restoring a writable fallback**, stop SQL writes, capture a fresh backup, reconcile all newer SQL changes and password formats with the fallback, verify compatibility in isolation and obtain a deliberate rollback decision. Redeploying an old commit alone cannot restore current accounts. Leave the pause in place if those checks fail.

## Legacy Node development

Install Node.js 24.12 or later and MongoDB 8, or use MongoDB Atlas. For a local MongoDB with Docker, run `docker compose up -d`. The compose service binds MongoDB to loopback and keeps data in a named volume.

1. Run `npm ci`.
2. Copy `.env.example` to `.env` if you want to change the local settings. For Atlas, put a driver connection string with the application database name in `MONGODB_URI`. For example, use the path `/carefinder` before the query string. An explicit `MONGODB_DB` overrides the name from the URI.
3. Run `npm run dev`, open **http://127.0.0.1:3000**, and choose **Search hospitals**. The first startup creates indexes and imports the hospital directory. Subsequent starts reuse MongoDB.
4. To grant administrator access, register an account under **Sign in** and run `npm run admin -- registered-email` with the same database configuration. Refresh the signed-in browser. The server checks the role for each write. New registrations are ordinary readers.

For a production build, run `npm run build` followed by `npm start`. Use HTTPS and `NODE_ENV=production` at the hosting provider. The browser session uses a secure HttpOnly cookie in production. Visitors can search, view facility details and call facility numbers without an account. Administrators can also inspect the JSON, edit a facility, and confirm its removal. Concurrent changes return a conflict and require reopening the record.

## Data and updates

The bundled directory combines CMS Hospital General Information with the HRSA Hospitals map layer. The December 2026 snapshot contains 6,213 distinct provider IDs, including 778 additional hospital records. The importer keeps the CMS listing when the two sources share an ID. Additional listings must identify a hospital subtype. Transplant program IDs are excluded from additions because they can duplicate their host hospital. Missing services and bed counts remain unreported.

Nearby search uses matched HRSA map points or a labeled Census ZIP-area estimate. ZIP searches use 2026 Gazetteer reference points. Records with no usable point remain available in the text and state searches. A visitor can grant location access or supply a five-digit ZIP. Device coordinates are sent in the search request body and are not saved to an account or the database.

[CMS Hospital General Information](https://data.cms.gov/provider-data/dataset/xubh-q36u) · [HRSA Hospitals](https://gisportal.hrsa.gov/server/rest/services/HealthCareFacilities/HealthCareFacilities/MapServer/1) · [2026 Census Gazetteer](https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.2026.html)

Run `python scripts/prepare-cms.py` to regenerate both compressed archives and the provenance manifest in `server/data`. Commit all three together. The legacy Node importer preserves local edits by provider ID. SQL refreshes require a separate reviewed reconciliation of live edits and removals. The manifest records source URLs, data versions, counts, and checksums.

## API

The canonical prefix is `/api`. The original bare `/users/…` and `/hospitals/…` paths also work. Send JSON for writes. Registration returns a verification prompt. Successful sign-in sets a secure session cookie and returns `{ email, firstName, lastName, auth, admin, token }`. Existing API clients can send `x-access-token: <token>`. Tokens expire after 24 hours and logout revokes the supplied session.

| Method | Path after /api | Access and behavior |
| --- | --- | --- |
| GET | /health, /source | Service status and public CMS provenance |
| POST | /users/register | firstName, lastName, email, password |
| POST | /users/login, /users/logout | Sign in with email/password or revoke the active session |
| GET | /users/me | Signed-in account and current role |
| GET | /hospitals/city/:city, /hospitals/county/:county, /hospitals/state/:state | Case-insensitive exact match |
| POST | /hospitals/nearby | Public. JSON body with either `zip` or numeric `latitude` and `longitude`. Optional `radius` in miles (1–250), `limit` and `offset`. Returns nearest first with `distance_miles` and `X-Total-Count`. |
| GET | /hospitals/zip/:zip | Exact ZIP code search, including records without coordinates. |
| GET | /hospitals/city_state/:city/:state | Combined location filter |
| GET | /hospitals/name/:text, /hospitals/type/:text | Literal substring match |
| GET | /hospitals/id/:provider_id, /hospitals/emergency/:trueOrFalse | Facility ID or reported emergency services |
| PUT | /hospitals/id/:provider_id | Admin. Send editable directory fields and the current revision. The facility ID and CMS ratings are read-only. |
| DELETE | /hospitals/id/:provider_id | Admin. Send the current revision to remove the listing. |

Hospital searches and facility lookups are public. They return an array, including an empty array for no matches. Without paging parameters the response contains all matches. For paging, pass `?limit=25&offset=0` (maximum 100 per page) and read `X-Total-Count`. Provider IDs are six-character strings and may contain letters or leading zeros.

## Verification

For the production stack, use the InterServer workflow with MariaDB 10.11. It packages the Vue build, verifies imports and recovery, and tests PHP endpoints and desktop and mobile browser flows in disposable databases.

With a local MongoDB running, use `npm test` for HTTP integration tests, including session revocation, all eight searches, roles, write conflicts, persistence, and CMS import behavior. For the browser flow, run `npm run build`, `npx playwright install chromium`, and `npm run test:browser`. Both suites create and clean up uniquely named test databases. Use a disposable local MongoDB or CI service with permission to create those databases. These Node tests apply only to the development backend.

## User management and verification

Administrators can open **Users** from the main menu. Search registered accounts, view creation and last sign-in dates when available, suspend or reactivate readers, and permanently delete a reader after confirming the email address. Suspension and deletion revoke sessions. Administrator accounts are protected, and credentials/session tokens are never returned by the administration endpoints.

New production registrations require email verification. Existing accounts continue to work and can request a verification link voluntarily. On InterServer, set the HTTPS origin and the approved sender in the private config, and set `mail_mode` to `mail` for delivery through the host. Keep test outboxes isolated from public releases. Do not put secrets in GitHub or logs. If delivery is not configured, new production registrations are temporarily unavailable; public hospital search and existing sign-ins still work. Verification links expire in 24 hours and require an explicit confirmation. Users may request a new link with their email and password.

| Method | Path after /api | Behavior |
| --- | --- | --- |
| POST | /users/resend-verification | Use email and password to request another confirmation link |
| POST | /users/verify-email | Confirm a single-use verification token |
| GET | /users/admin/accounts | Admins can search, status filter, paging |
| PATCH | /users/admin/accounts/:id | Admins can suspend/reactivate an ordinary user |
| DELETE | /users/admin/accounts/:id | Admins can permanently delete ordinary user, with `confirmEmail` |
