# Docker Integration

## Service map

| Service | Image | Port (internal) | Port (host) | Role |
|---------|-------|-----------------|-------------|------|
| `frontend` | Built from `packages/frontend/Dockerfile` | 80 | — (none; `frontend:80` on `proxy-net`) | Serves React SPA, proxies `/api/*` to backend |
| `backend` | Built from `packages/backend/Dockerfile` | 3001 | — (none; `backend:3001` on `proxy-net`) | Express API + SQLite |

Auth is not a separate Docker service. By default (`AUTH_MODE=local`) the backend owns accounts,
sessions and MFA; nothing else is needed. The optional `AUTH_MODE=proxy` path uses Authentik's
embedded outpost inside your existing Authentik stack, integrated via NPM forward auth; only then
must `INTERNAL_PROXY_SECRET` be set in `.env`.

## Network layout

Both services attach to the external `proxy-net` Docker network and publish **no host ports**. NPM must be attached to the same `proxy-net` network; it reaches the frontend as `frontend:80` and the backend as `backend:3001` by Docker service name. Nothing on the host, the LAN, or the internet can connect to either container port directly.

```
Internet
  └── NPM (TLS; attached to proxy-net)
        ├── frontend:80 (nginx)
        │     └── /api/* → backend:3001 (Express; session cookie by default)
        └── api.* host (TLS only) → backend:3001 (Bearer token check)

Docker network (proxy-net):
  frontend:80 (nginx)
      └── /api/* → backend:3001 (Express)
```

With `AUTH_MODE=proxy` (or `hybrid`), NPM additionally runs Authentik forward auth for the main
host and forwards `X-authentik-email`; the trust rules are unchanged. The default local mode is a
plain TLS reverse proxy to `frontend:80`.

> **Security (C-1): do not add a `ports:` mapping for either service.** The frontend nginx blindly forwards `X-authentik-email` to the backend and stamps `X-Internal-Token` onto whatever request arrives. If `:80` were published, anyone who can connect to it could authenticate as any email they choose. Nginx must never be the only hop in front of the backend. As defence in depth, the backend also rejects the header path unless the TCP peer is loopback/private or in `TRUSTED_PROXY_CIDRS`.

## Volumes

| Volume | Mount | Contents |
|--------|-------|----------|
| `db-data` | `/data` in `backend` | SQLite database file (`time-keeper.db`) |

**Backup**: do not copy the `.db` file while the backend is running — WAL mode keeps recent commits in `time-keeper.db-wal`, so a plain copy can silently miss the newest entries (finding M-5). Use the WAL-safe snapshot in [docs/operations/runbooks.md](../operations/runbooks.md#rb-006-wal-safe-backup) (online, `sqlite3 .backup`-equivalent via the bundled `better-sqlite3`) or stop the backend before copying. The image does not ship the `sqlite3` CLI.

```bash
# Online, consistent snapshot (no downtime)
docker compose exec -T backend node - <<'NODE'
const Database = require('better-sqlite3');
const db = new Database('/data/time-keeper.db');
db.backup('/data/backup.db')
  .then(() => { db.close(); console.log('WAL-safe snapshot written to /data/backup.db'); })
  .catch((error) => { console.error(error); process.exit(1); });
NODE
docker compose cp backend:/data/backup.db ./time-keeper-$(date +%Y%m%d).db
docker compose exec backend rm /data/backup.db
```

## Build contexts

Both Dockerfiles use the **repo root** as the build context (`.`). This is required because both need `packages/shared/` — the shared TypeScript types and utilities package. The build process compiles `shared` first, then the target package.

## Environment variables

| Variable | Set by | Purpose |
|----------|--------|---------|
| `APP_VERSION` | Build arg (`--build-arg APP_VERSION=...`) | Optional explicit version override; served by `GET /api/info` and shown in Settings → About. Falls back to the latest git tag in the clone, then `packages/backend/package.json`. |
| `AUTH_MODE` | `.env` | `local` (default), `proxy` or `hybrid`. Selects the browser auth path. |
| `SESSION_SECRET` | `.env` / deployment secret | **Required in production** (≥32 chars). Rotating it signs everyone out. |
| `MFA_ENCRYPTION_KEY` | `.env` / deployment secret | **Required in production** (32 bytes, base64 or hex). Encrypts TOTP secrets at rest. **Changing it invalidates every enrolled secret.** |
| `ADMIN_EMAIL` | `.env` | **Required.** The account promoted to `role='admin'`. On a migrated DB it must match an existing email; on an empty DB it is created with a one-time reset code printed to the logs. |
| `INTERNAL_PROXY_SECRET` | `.env` / deployment secret | Required only when `AUTH_MODE=proxy`/`hybrid`. Shared secret between frontend nginx and backend so `X-authentik-email` is trusted only with a matching `X-Internal-Token`. |
| `TRUSTED_PROXY_CIDRS` | `.env` (optional, proxy mode) | Comma-separated CIDRs that **extend** the backend's built-in loopback/RFC 1918 allowlist for the `X-authentik-email` peer check. Leave unset for the default topology, where nginx and the backend share `proxy-net`. |
| `DEV_ADMIN_PASSWORD` | Shell env / dev overlay (dev only) | Password for the seeded `admin@localhost` development administrator. If unset, a random one is printed once at creation. |
| `DEV_USER_ID` | Shell env (dev only) | Email identity for `AUTH_MODE=proxy` development only. Ignored in local mode. |

Pass `APP_VERSION` at build time:
```bash
APP_VERSION=$(git describe --tags --abbrev=0) docker compose up -d --build
```

## Compose files

| File | Purpose |
|------|---------|
| `docker-compose.yml` | Production |
| `docker-compose.dev.yml` | Development overlay (hot reload; local login with the seeded dev admin) |

To run in development:
```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up
```

## API endpoints (internal reference)

The auth surface (`/api/auth/*`, `/api/admin/*`) is listed in
[docs/memory/INDEX.md](../memory/INDEX.md#api-routes). This table covers the data API.

| Endpoint | Auth | Purpose |
|----------|------|---------|
| `GET /api/health` | No | Docker healthcheck; returns `{"status":"ok","version":"<current>"}` |
| `GET /api/info` | Yes | Returns `{ version, repoUrl, user }` — shown in Settings → About |
| `GET /api/settings` | Yes | Returns `{ weeklyGoalHours, roundingIncrementMinutes, timezone }` — weekly target, rounding granularity, and the IANA zone used for local-day bucketing |
| `PUT /api/settings` | Yes | Update `{ weeklyGoalHours, roundingIncrementMinutes, timezone? }`; `weeklyGoalHours` (integer, 0–40) and `roundingIncrementMinutes` (30 or 60) are required, `timezone` (IANA zone, e.g. `Europe/Amsterdam`) is optional and defaults to the stored value |
| `GET /api/categories` | Yes | List categories ordered by `sort_order ASC` |
| `POST /api/categories` | Yes | Create category (auto-assigns `sort_order`) |
| `PUT /api/categories/:id` | Yes | Update a category |
| `DELETE /api/categories/:id` | Yes | Delete a category |
| `PATCH /api/categories/reorder` | Yes | Bulk-set `sort_order`; body: `[{id, sortOrder}]` |
| `GET /api/timer` | Yes | Active timer status |
| `POST /api/timer/start` | Yes | Start timer with `{ categoryId }` |
| `POST /api/timer/stop` | Yes | Stop active timer |
| `GET /api/entries` | Yes | Time entries by `?date=YYYY-MM-DD` or `?week=YYYY-WNN` |
| `POST /api/entries` | Yes | Create a completed manual/backfilled time entry (`categoryId`, `startTime`, `endTime` required) |
| `PATCH /api/entries/:id` | Yes | Update a time entry |
| `DELETE /api/entries/:id` | Yes | Delete a time entry |
| `GET /api/summary/weekly` | Yes | Weekly summary (optionally `?week=YYYY-WNN`); `goalMinutes` reflects user setting |
| `POST /api/summary/round` | Yes | Apply end-of-day rounding with `{ date }`; cap = user's weekly goal |
| `POST /api/summary/round-week` | Yes | Apply rounding to all days of an ISO week `{ week: 'YYYY-WNN' }`; idempotent |
| `PATCH /api/summary/adjust-cell` | Yes | Set total minutes for a (date, categoryId) cell; creates/adjusts/deletes underlying time entries |

Manual verification (nothing is published to the host, so run these inside the Docker network):

```bash
# Health (no auth needed; run inside the backend container)
docker compose exec backend wget -qO- http://localhost:3001/api/health

# Local mode: the public status probe reports whether a session exists and the mode.
docker compose exec frontend wget -qO- http://localhost/api/auth/status

# Proxy mode only: the Authentik-header path through nginx. The frontend
# container is already on proxy-net, and nginx stamps X-Internal-Token itself.
docker compose exec frontend sh -c \
  'wget -qO- --header="X-authentik-email: you@example.com" http://localhost/api/info'

# Proxy mode only: get weekly goal setting through the header path
docker compose exec frontend sh -c \
  'wget -qO- --header="X-authentik-email: you@example.com" http://localhost/api/settings'

# Proxy mode only: test category reorder from a container attached to proxy-net
docker run --rm --network proxy-net curlimages/curl -s -X PATCH \
  http://frontend/api/categories/reorder \
  -H "Content-Type: application/json" \
  -H "X-authentik-email: you@example.com" \
  -d '[{"id":1,"sortOrder":0},{"id":2,"sortOrder":1}]'
```
