# Stelleros

Stelleros is a farm-management application built with React, TypeScript, Vite, a Rust
API (axum, Socket.IO via socketioxide, sqlx) and MariaDB/MySQL.

The application provides:

- field maps and crop data from Google My Maps/KML;
- OpenWeather and Sencrop weather data;
- GPS position ingestion and machine position history;
- plant-protection product stock and application tracking;
- work-hours timesheet per user, exported as an Excel sheet;
- Better Auth username/password authentication.

## Project structure

```text
client/                 React/Vite frontend (TypeScript)
server/                 Rust API and Socket.IO server
server/src/auth.rs      Better Auth compatible authentication endpoints
server/src/routes/      API routes (phyto, timesheet, GPS, config, forecast, SPA)
server/src/socket.rs    Socket.IO events (web clients and GPS devices)
server/src/track.rs     GPS history: daily compaction and track simplification
server/migrations/      Versioned SQL migrations (applied at startup)
Dockerfile              Production image definition
```

## Requirements

- Rust 1.94 or newer (`rustup`);
- Node.js 20 or newer for the client;
- MariaDB/MySQL;
- Docker for container deployment;
- API credentials for Google Maps, OpenWeather and Sencrop when those features
  are enabled.

## Configuration

Create the server environment file from the template:

```bash
cp server/.env.example server/.env
```

PowerShell:

```powershell
Copy-Item server/.env.example server/.env
```

Set the values in `server/.env`:

| Variable | Purpose |
| --- | --- |
| `NODE_ENV` | Runtime environment, normally `development` or `production` |
| `PORT`, `IP` | API listening port and address |
| `CORS_ORIGINS` | Comma-separated allowed frontend origins |
| `CORS_ALLOWED_SUFFIX` | Optional host suffix also allowed by CORS, starting with a dot (e.g. `.example.net`); none by default |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_DATABASE` | MariaDB/MySQL connection |
| `BETTER_AUTH_SECRET` | Long random secret signing session cookies (required in production) |
| `BETTER_AUTH_URL` | Public URL of the application |
| `BETTER_AUTH_TRUSTED_ORIGINS` | Optional extra trusted origins, comma-separated |
| `MAP_PLAN_URLS` | Comma-separated farm map URLs, one per year since 2022 |
| `CLIENT_DIST` | Optional path to the React build (default `../client/dist`) |
| `GPS_INGEST_KEY` | Shared key for GPS devices |
| `GPS_ALLOWED_IDS` | Comma-separated authorized GPS device IDs |
| `TIMESHEET_USERS` | Optional: usernames with a work-hours timesheet, comma-separated (unset: every account) |
| `GPS_RETENTION_DAYS` | Optional: GPS history kept for this many days (unset or `0` = forever) |
| `GPS_SENDER_DIR` | Optional: directory of the published gps-sender APK (default `gps-sender`, mounted from the project's `gps-sender/`) |
| `GOOGLE_MAPS_API_KEY` | Google Maps JavaScript API key |
| `OPENWEATHER_API_KEY` | OpenWeather API key |
| `FORECAST_LATITUDE`, `FORECAST_LONGITUDE`, `FORECAST_CITY` | Forecast location |
| `SENCROP_*` | Sencrop credentials and device configuration |

Generate a Better Auth secret with:

```bash
openssl rand -base64 32
```

Never commit `server/.env` or expose any database password or authentication
secret.

## Development

Install both applications:

```bash
npm run install:all
```

Start the API in one terminal:

```bash
npm run dev:server
```

Start the Vite client in another:

```bash
npm run dev:client
```

The client runs on <http://localhost:5173> and proxies `/api` and `/socket.io`
to the API, which listens on port `4200` by default.

The individual commands are also available:

```bash
cd server && cargo run
cd client && npm install && npm run dev
```

Run the server checks with:

```bash
cd server && cargo test && cargo clippy --all-targets
```

`cargo test` alone skips the integration tests in `server/src/db_tests/`
(phyto stock, GPS ingestion, history and compaction, authentication,
migrations). They need a MariaDB server whose account may create databases:
each test gets a fresh database with every migration applied. With Docker:

```bash
docker run -d --rm --name stelleros-test-db -p 33306:3306 \
  -e MARIADB_ROOT_PASSWORD=test -e MARIADB_DATABASE=farm mariadb:11
cd server
DATABASE_URL=mysql://root:test@127.0.0.1:33306/farm cargo test -- --include-ignored
```

The CI runs them on every pull request.

Run the client checks with:

```bash
cd client
npm run lint:installer   # once, then after a change to lint/package-lock.json
npm run lint && npm test && npm run typecheck
```

ESLint lives in `client/lint/`, with its own `package.json`: typescript-eslint
does not support TypeScript 7 yet, so that folder installs TypeScript 6.0 for
ESLint only. Type checking still uses TypeScript 7 (`tsc -b`).

## Authentication and database migration

The Rust API implements the Better Auth endpoints used by the client
(`get-session`, `sign-in/username`, `sign-out`) with the same signed
`better-auth.session_token` cookie, the same session lifetime (2 hours,
refreshed every 5 minutes, 24 hours without "remember me") and the same
database tables. Sessions created by the former Node server remain valid.

The whole database schema is created by the versioned migrations in
`server/migrations/`, applied automatically when the server starts:

- authentication: `auth_user`, `auth_session`, `auth_account`,
  `auth_verification`;
- plant protection: `phyto_products`, `phyto_applications`,
  `phyto_application_products`;
- GPS: `gps_track`, `gps_latest`, `gps_days`, `gps_compaction`;
- timesheet: `timesheet_entries`.

Every migration uses `IF NOT EXISTS`, so it is safe on an existing database:
tables already present are left untouched. Applied migrations are recorded in
the `_sqlx_migrations` table.

Public sign-up is disabled. Existing users from the legacy `user` table must
be copied to Better Auth after the schema migration. Back up the database and
inspect the generated columns first:

```sql
DESCRIBE auth_user;
DESCRIBE auth_account;
```

Then, if the columns match the current Better Auth schema:

```sql
INSERT INTO auth_user
  (id, name, email, emailVerified, username, displayUsername, createdAt, updatedAt)
SELECT
  UUID(),
  u.name,
  CONCAT(LOWER(u.name), '@stelleros.local'),
  0,
  LOWER(u.name),
  u.name,
  NOW(),
  NOW()
FROM `user` u
WHERE NOT EXISTS (
  SELECT 1 FROM auth_user a WHERE a.displayUsername = u.name
);

INSERT INTO auth_account
  (id, accountId, providerId, userId, password, createdAt, updatedAt)
SELECT
  UUID(),
  a.id,
  'credential',
  a.id,
  u.password,
  NOW(),
  NOW()
FROM auth_user a
JOIN `user` u ON u.name = a.displayUsername
WHERE NOT EXISTS (
  SELECT 1
  FROM auth_account acc
  WHERE acc.userId = a.id
    AND acc.providerId = 'credential'
);
```

Existing passwords must be bcrypt hashes (`$2...`). Keep the legacy `user`
table until login, logout, session expiration and all protected routes have
been validated.

## Database modules

The API expects the business tables used by the server, including:

- `vehicles`;
- `maintenance`;
- `phyto_products`;
- `phyto_applications`;
- `phyto_application_products`.

The Phyto API uses the following relationships:

- an application stores its `date` and `notes`;
- `phyto_application_products` links applications to products;
- `quantity_used` is used to update product stock.

Create or maintain these tables using the database schema for the deployment
environment. Do not use the obsolete schema in which
`phyto_applications` contains a single `product_id` column.

## Timesheet

The **Pointage** page (`/pointage`) records working hours: one day per user
and date, split into a morning and an afternoon (start, end, work done). Only
the accounts listed in `TIMESHEET_USERS` (every account when unset) have a
timesheet. Every signed-in user can view, export, create, edit and delete
the days of those timesheets.

```text
GET    /api/timesheet/users                       → { me, canEdit, users: [{ id, name }] }
GET    /api/timesheet/entries?user=&from=&to=     → days of a user (default: me)
POST   /api/timesheet/entries                     → new day of `user_id` (default: me; 409 if the date exists)
PUT    /api/timesheet/entries/{id}                → any timesheet day (403 for an account without timesheet)
DELETE /api/timesheet/entries/{id}
GET    /api/timesheet/export?user=&from=&to=      → .xlsx
```

Dates are `YYYY-MM-DD`, times `HH:MM`; a half-day has both times or none, its
end after its start, and the morning must end before the afternoon starts.
The afternoon may run past midnight (harvest, night ploughing): an end time
earlier than the start, up to 06:00, falls on the next day. Each half-day has
an « x2 » box (`morning_double`, `afternoon_double`): its hours count double in
every total (the times themselves are unchanged); the export multiplies that
half-day total by 2.

The Excel export keeps the usual sheet layout (Date, Matin début/fin, Total
Matin, Travaux effectués, Après-midi début/fin, Total apm, Travaux effectués,
Nbre h/jour) with a two-row merged header and a final total row. Totals are
Excel formulas in `[h]:mm`, so correcting a time in Excel updates them.

## Maps and weather configuration

Field map URLs are configured with `MAP_PLAN_URLS`, one comma-separated entry
per supported year starting with 2022. When the variable is empty, the server
reads the `table` array of the untracked `server/modules/mapModule.js` file if
it exists.

The Google Maps API key is supplied through `GOOGLE_MAPS_API_KEY`. OpenWeather
and Sencrop settings are supplied through the corresponding environment
variables.

## Security

- Better Auth provides authentication sessions and authentication rate
  limiting.
- Protected API routes use the Better Auth session middleware.
- Unsafe API methods require a same-origin request.
- Phyto routes have an additional IP-based rate limiter.
- GPS HTTP ingestion uses `GPS_INGEST_KEY` and `GPS_ALLOWED_IDS`.
- Web Socket.IO clients require a Better Auth session.
- GPS Socket.IO clients use their device ID and ingestion key.

## Production Docker image

The image expects `client/dist` to exist before the image is built:

```bash
cd client
npm ci
npm run build
cd ..
docker build -t stelleros .
```

The image compiles the Rust server in a build stage and copies
`server/modules/mapModule.js` when it is present. Run it on port `3000`:

```bash
docker run --rm --name stelleros \
  --env-file server/.env \
  -e NODE_ENV=production \
  -e PORT=3000 \
  -p 3000:3000 \
  stelleros
```

Open <http://localhost:3000>. Rebuild the client and Docker image after
frontend changes.

The production stack (app, MariaDB, phpMyAdmin) is described in
`deploy/docker-compose.yml`. On the server it is used through a symlink
`~/stacks/site/docker-compose.yml -> app/deploy/docker-compose.yml`, so that `~/stacks/site`
stays the Compose project directory (see the comments in the file). Run
Compose commands from `~/stacks/site`, never from `deploy/`. The pre-production
stack (`~/stacks/site-preprod`, https://sellier-test.duckdns.org) uses the same layout.

Deployments go through `deploy/deploie.sh`, never `docker compose up --build`:

- the image (server and client) is tagged `stelleros:<git tree>`; when
  pre-production already built that tree (squash-merged PR), production reuses
  the exact same image instead of rebuilding it;
- it is then tagged `stelleros:$APP_TAG` (`prod` or `preprod`, from the
  project's `.env`) and logged in `deploiements.log`;
- `deploy/retour-arriere.sh` puts the previous image back in service without
  rebuilding (`--liste` shows deployments and available images). Migrations
  must stay compatible with the previous code, as they are not rolled back;
- it waits for the container's healthcheck (`GET /api/health`: server up and
  database reachable) to report `healthy`, and fails otherwise.

The pre-production banner comes from `ENV_LABEL` in its `server/.env`
(`GET /api/env`), not from the build.

Pre-production is stopped (containers kept, database preserved) one hour after
its last deployment by `deploy/arret-preprod.sh`, run every minute from the
`server` user's crontab. Redeploying (re-running the PR's CI job, or
`deploy/deploie.sh` in `~/stacks/site-preprod/app`) starts it again for an
hour; `deploy/copie-base-prod.sh` counts as a deployment.

Production is watched by `deploy/surveille.sh`, run every 5 minutes from the
same crontab: it mails `ALERTE_MAIL` once when the site stops answering
`/api/health` (through the local Caddy), and once again when it recovers. `deploy/surveille.sh --test` sends a test mail.

`site-app` logs to the systemd journal (`journald` logging driver), so they
survive deployments and rollbacks, which replace the container. `docker logs
site-site-app-1` shows the running container only; older lines are read with
`journalctl CONTAINER_NAME=site-site-app-1 --since -2d` (user in the `adm` or
`systemd-journal` group; `site-preprod-site-app-1` for pre-production).

## GPS sender

GPS positions can be sent by the
[gps-sender](https://github.com/Sellierm/gps-sender) project through:

```text
POST /api/location
```

The sender and this API must share the configured GPS ingestion key and
authorized device IDs.

### Automatic updates of the tablets

The app (≥ 2.3.0) checks every 6 hours, and on demand from its main screen,
for a newer version published on this server:

```text
GET /api/gps-sender/version   → { versionCode, versionName, sha256, size }
GET /api/gps-sender/apk       → the APK
```

Both require `X-Device-Id` (one of `GPS_ALLOWED_IDS`) and
`Authorization: Bearer <GPS_INGEST_KEY>`. Downloads are logged
(`docker logs site-site-app-1 2>&1 | grep 'GPS Sender'`).

A version is published by the project's `gps-sender/` directory (mounted
read-only in `site-app`), written by:

```bash
deploy/publie-gps-sender.sh 2.3.0              # signed APK of the GitHub release 2.3.0
deploy/publie-gps-sender.sh ~/app-release.apk  # or an APK built in Android Studio
deploy/publie-gps-sender.sh --etat             # currently published version
```

The script checks the package name, the signature, that the `versionCode` is
higher than the published one and that the signing certificate is unchanged
(`--force` skips the last two checks). Publishing takes effect immediately; the
script from `~/stacks/site-preprod/app` publishes to pre-production.

### GPS history

- Database migrations in `server/migrations/` run automatically at startup
  (`sqlx migrate`).
- Every day at 05:00 (Europe/Paris), previous days not yet processed (up to 7
  days back) are compacted: stationary points and points on straight lines are
  removed, but every removed point stays within its own measured accuracy
  (clamped to 2 cm–2 m) of the kept track. Arrival and departure of each stop
  are kept. Results are logged in the `gps_compaction` table.
- Older days can be compacted manually:

  ```bash
  docker exec site-site-app-1 ./farm-server compact-gps 2026-09-07 2026-10-21
  ```

- The history API applies the same simplification on the fly (current day).
