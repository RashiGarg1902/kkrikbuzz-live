# Krikbuzz Live

A live cricket web app. A server-side simulator plays a T20 match ball by ball and streams it to the browser over WebSocket, with scorecard, commentary, chat, over predictions and a leaderboard.

**Live demo:** <https://krikbuzz-live181.netlify.app/#/match/demo>

The demo server runs on a free plan and sleeps when idle. If the page cannot connect, wait about a minute and click **Try again**.

## Tech stack

| Part | Technology | Hosted on |
| --- | --- | --- |
| Client | React, Vite, TanStack Query | Netlify |
| Server | Node.js, Express, `ws`, Prisma | Render |
| Database | PostgreSQL | Neon |

## Project layout

```
client/   React app
server/   API, WebSocket gateway, simulator, Prisma schema and tests
docs/     Design and deployment notes
content/  Requirements and user stories
```

## Run locally

You need Node.js 22 and PostgreSQL 16, with an empty database created for the app.

### 1. Server (first terminal)

```bash
cd server
cp .env.example .env
```

On Windows PowerShell use `Copy-Item .env.example .env`. In `server/.env`, set at least:

- `DATABASE_URL`: your PostgreSQL connection string
- `JWT_SECRET`: a random value of at least 32 characters
- `SIMULATOR_ENABLED=true`: without this the match does not move

Then:

```bash
npm install
npm run db:migrate
npm run db:seed-teams
npm run db:demo-match
npm run dev
```

The server listens on port 5000. The two `db:` seed commands are safe to run again.

### 2. Client (second terminal)

```bash
cd client
npm install
npm run dev
```

Open <http://localhost:5173/#/match/demo>. Vite forwards `/api` and `/ws` to the server, so the client needs no environment variables locally.

## Environment variables

All options and defaults are listed in [server/.env.example](server/.env.example). Never commit `.env` files or real keys.

| Variable | Where | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Server | PostgreSQL connection (required) |
| `JWT_SECRET` | Server | Signs login tokens (required, 32+ characters) |
| `CORS_ALLOWED_ORIGINS` | Server | Allowed site addresses, no trailing slash (required in production) |
| `SIMULATOR_ENABLED` | Server | `true` to play the match |
| `OPENAI_API_KEY` | Server | Needed for chat and AI commentary. Without it chat messages are rejected and no commentary appears |
| `VITE_WS_URL` | Client build | WebSocket address, only needed when the client and server are on different hosts |

## Tests

```bash
cd server
npm run test:unit        # no database needed
npm run test:contract
npm run test:release     # everything, needs TEST_DATABASE_URL

cd ../client
npm test
npm run lint
```

See [server/TESTING.md](server/TESTING.md) for test database rules. GitHub Actions runs the checks in [.github/workflows/ci.yml](.github/workflows/ci.yml).

## Deployment

Netlify and Render redeploy when `main` is updated.

**Database (Neon):** create a project and copy its connection string. A new database needs the teams and demo match: run `npm run db:migrate`, `npm run db:seed-teams` and `npm run db:demo-match` from `server/` with `DATABASE_URL` pointing to Neon. Use the same region for Neon and Render, otherwise the simulator becomes slow.

**Server (Render web service):**

- Root directory: `server`
- Build command: `npm install --include=dev` (the Prisma CLI is a development dependency)
- Start command: `npm start` (applies pending migrations first)
- Environment: `NODE_ENV=production`, `DATABASE_URL`, `JWT_SECRET`, `CORS_ALLOWED_ORIGINS` (the Netlify address), `SIMULATOR_ENABLED=true`, `OPENAI_API_KEY`

**Client (Netlify):**

- Base directory: `client`
- Build command: `npm run build`
- Publish directory: `dist`
- Environment: `VITE_WS_URL=wss://<your-server>/ws`

If the server address changes, update both the `/api/*` redirect in [client/netlify.toml](client/netlify.toml) and `VITE_WS_URL`, then redeploy the client.

**Health checks:** `/api/health/ready`, `/api/health/simulator`, `/api/health/workers`.

For Docker Compose, rollback and recovery, see [docs/KB-11-005-DEPLOYMENT.md](docs/KB-11-005-DEPLOYMENT.md).
