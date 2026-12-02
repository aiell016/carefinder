# Care Finder

Care Finder is Anthony Aiello’s Vue hospital directory with an Express 5 API and MongoDB. The same Node process serves the browser app and `/api`. The application boots from a bundled CMS directory and can search it while the upstream service is offline.

## Run locally

Install Node.js 24.12 or later and MongoDB 8, or use MongoDB Atlas. For a local MongoDB with Docker, run `docker compose up -d`. The compose service binds MongoDB to loopback and keeps data in a named volume.

1. Run `npm ci`.
2. Copy `.env.example` to `.env` if you want to change the local settings. For Atlas, put a driver connection string with the application database name in `MONGODB_URI`. For example, use the path `/carefinder` before the query string. An explicit `MONGODB_DB` overrides the name from the URI.
3. Run `npm run dev`, open **http://127.0.0.1:3000**, and choose **Search hospitals**. The first startup creates indexes and imports the hospital directory. Subsequent starts reuse MongoDB.
4. To grant administrator access, register an account under **Sign in** and run `npm run admin -- registered-email` with the same database configuration. Refresh the signed-in browser. The server checks the role for each write. New registrations are ordinary readers.

For a production build, run `npm run build` followed by `npm start`. Use HTTPS and `NODE_ENV=production` at the hosting provider. The browser session uses a secure HttpOnly cookie in production. Visitors can search, view facility details and call facility numbers without an account. Administrators can also inspect the JSON, edit a facility, and confirm its removal. Concurrent changes return a conflict and require reopening the record.

## Host on a free budget

The simplest setup is one **Render Web Service** for Vue and Express, backed by one **MongoDB Atlas Free (M0)** cluster. Your domain can stay at IONOS.

1. In Atlas, create a free cluster and a database user with read/write access to the `carefinder` database. In **Connect → Drivers**, copy the connection string, set the database path to `/carefinder`, and insert the encoded database credentials.
2. In Render, create a **Web Service** connected to this GitHub repository and select the branch containing the Express server. Select **Node** and the **Free** instance. Use `npm ci --include=dev && npm run build` as the build command and `npm start` as the start command.
3. In the service environment, set `NODE_VERSION=24`, `NODE_ENV=production`, and add `MONGODB_URI` as a secret. Express listens on Render’s assigned `PORT`. In **Connect → Outbound** for the service, copy its outbound IP ranges and add them to Atlas **Network Access**. Redeploy if the first start preceded the access-list update.
4. Visit the Render HTTPS URL and search **City → Kenosha** as a guest. The initial import can take longer on a throttled free cluster. For an administrator account, the promotion command above can run from your computer after temporarily allowing your IP in Atlas.
5. To use an IONOS subdomain, add it as a custom domain in Render, then enter Render’s requested DNS record at IONOS.

Free Render web services sleep after 15 minutes of inactivity. Atlas Free can pause after 30 days with no connections. Render serves the frontend and API from the same origin, so browser sessions work without cross-origin configuration. Keep MongoDB credentials exclusively in the server environment.

[Atlas free cluster setup](https://www.mongodb.com/docs/atlas/tutorial/deploy-free-tier-cluster/) · [Render deployment](https://render.com/docs/your-first-deploy) · [Render to Atlas networking](https://render.com/docs/connect-to-mongodb-atlas)

## Data and updates

The bundled release is **October 26, 2026**, with **5,435 facilities** in the CMS Hospital General Information dataset (`xubh-q36u`). It contains public facility attributes, including addresses, phone numbers, county, ownership, type, reported emergency services, overall star rating, and the Birthing-Friendly designation. An unavailable star rating is `null`. A blank designation is `null` and appears as “Not listed.” Coordinates start as null because this CMS file does not supply them. Existing Heroku accounts or local edits require a separate export from their owner.

[CMS dataset](https://data.cms.gov/provider-data/dataset/xubh-q36u) · [CMS overall rating methodology](https://data.cms.gov/provider-data/topics/hospitals/overall-hospital-quality-star-rating)

Run `python scripts/prepare-cms.py` to regenerate the compressed snapshot and provenance manifest from CMS. Review and commit both files together. On startup, a newer bundled release updates untouched facilities, adds new listings, and retires unedited entries missing from that release. Locally edited entries and local removals are preserved. The original CMS file URL, date, checksum, and row count are recorded in `server/data/source.json`.

## API

The canonical prefix is `/api`. The original bare `/users/…` and `/hospitals/…` paths also work. Send JSON for writes. Registration and login set a session cookie and return `{ email, firstName, lastName, auth, admin, token }`. Existing API clients can send `x-access-token: <token>`. Tokens expire after 24 hours and logout revokes the supplied session.

| Method | Path after /api | Access and behavior |
| --- | --- | --- |
| GET | /health, /source | Service status and public CMS provenance |
| POST | /users/register | firstName, lastName, email, password |
| POST | /users/login, /users/logout | Sign in with email/password or revoke the active session |
| GET | /users/me | Signed-in account and current role |
| GET | /hospitals/city/:city, /hospitals/county/:county, /hospitals/state/:state | Case-insensitive exact match |
| GET | /hospitals/city_state/:city/:state | Combined location filter |
| GET | /hospitals/name/:text, /hospitals/type/:text | Literal substring match |
| GET | /hospitals/id/:provider_id, /hospitals/emergency/:trueOrFalse | Facility ID or reported emergency services |
| PUT | /hospitals/id/:provider_id | Admin. Send editable directory fields and the current revision. The facility ID and CMS ratings are read-only. |
| DELETE | /hospitals/id/:provider_id | Admin. Send the current revision to remove the listing. |

Hospital searches and facility lookups are public. They return an array, including an empty array for no matches. Without paging parameters the response contains all matches. For paging, pass `?limit=25&offset=0` (maximum 100 per page) and read `X-Total-Count`. Provider IDs are six-character strings and may contain letters or leading zeros.

## Verification

With a local MongoDB running, use `npm test` for HTTP integration tests, including session revocation, all eight searches, roles, write conflicts, persistence, and CMS import behavior. For the browser flow, run `npm run build`, `npx playwright install chromium`, and `npm run test:browser`. Both suites create and clean up uniquely named test databases. Use a disposable local MongoDB or CI service with permission to create those databases. GitHub Actions runs the checks with a MongoDB 8 service.
