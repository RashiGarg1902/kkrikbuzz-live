# KB-11-005 Reproducible Deployment

## Supported baseline

- Node.js 22 LTS
- npm 10+
- PostgreSQL 16
- Optional Docker Engine and Compose v2

Use PostgreSQL as the durable source of truth. The initial topology is one Node.js process and PostgreSQL. Deploy behind TLS-capable reverse proxy or platform edge TLS termination.

## Configuration

Copy `server/.env.example` and supply real environment-only values. Do not add `.env` or secrets to Git or images.

Required at startup:

- `DATABASE_URL`
- `JWT_SECRET` (at least 32 characters)
- `CORS_ALLOWED_ORIGINS` in production

Optional values and defaults are documented in `server/.env.example`.

## Local fresh deployment

```bash
cd server
npm ci
npm run db:generate
npm run db:migrate
npm start
```

Seed demo/catalogue data only with the repository's explicit seed scripts:

```bash
npm run db:seed-teams
npm run db:demo-match
```

Repeat migration and seed operations; seed scripts use upserts and are not destructive.

## Docker Compose deployment

Set secrets in the shell or an external environment file:

```bash
export JWT_SECRET="<32-or-more-random-characters>"
export CORS_ALLOWED_ORIGINS="http://localhost:8080"
export POSTGRES_PASSWORD="<database-password>"
docker compose up --build -d
```

The migrate service runs `prisma migrate deploy` before the server starts. The client is exposed on `HTTP_PORT` (default 8080).

Compose has no default PostgreSQL password; `POSTGRES_PASSWORD` is required.

## Startup and health

The server verifies PostgreSQL before listening and only starts workers/simulator after readiness:

- liveness: `/api/health/live`
- readiness: `/api/health/ready`
- simulator: `/api/health/simulator`
- workers/outbox: `/api/health/workers`

## Rollback and recovery

1. Stop accepting traffic by removing the instance from the reverse proxy/load balancer.
2. Back up PostgreSQL before migrations or application upgrades.
3. Restore the application image/build at the previous version.
4. Use `prisma migrate resolve --rolled-back <migration-name>` only after reviewing a failed migration.
5. Restore a PostgreSQL backup outside the failing deployment if a migration cannot be safely reversed.
6. Restart, verify `/api/health/ready`, then run `/api/health/simulator` and `/api/health/workers`.

Do not edit applied migrations or manually mutate schema in production.
