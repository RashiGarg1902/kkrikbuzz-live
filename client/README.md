# React + Vite

## Match development

Run the backend on port 5000 and start the client with `npm run dev`. The Vite
development server proxies both `/api` and `/ws` to the backend. Production
deployments must route both paths to the backend on the same origin.

Netlify installs development dependencies for the Vite build even when
`NODE_ENV` is set to `production`; this is configured in `netlify.toml`.

The match screen initializes from a server snapshot, uses one shared WebSocket
for live updates and replays, and reloads authoritative data on a sequence gap.
Delivery history supports `beforeSeq` for loading older records; the existing
`afterSeq` endpoint behavior remains available to other clients.
Run the frontend regression tests with `npm test`.

The prediction response distinguishes the upcoming over's `prediction` from
the preceding over's `previousPrediction`, so an evaluated result does not
prevent a new selection. The leaderboard refreshes every ten seconds as well
as after delivery events.

Chat submissions are sent by the backend to OpenAI for moderation before they
are saved or broadcast. Configure `OPENAI_API_KEY` in the server environment
(never in the Vite client); without it, or if moderation is unavailable, chat
submissions return HTTP 503. `MODERATION_TIMEOUT_MS` defaults to 5000 and
accepts values from 1 to 60000 milliseconds. Restart the backend after changes.
Chat moderation is release-configured to fail closed: provider failures,
timeouts and malformed responses are not stored or published.

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and [`typescript-eslint`](https://typescript-eslint.io) in your project.
