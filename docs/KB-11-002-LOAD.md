# KB-11-002 WebSocket 50-Client Load Verification

Run the 50-client harness from the server directory:

```bash
npm run test:load:ws50
```

The harness starts an isolated loopback HTTP/WebSocket gateway, opens at least 50
connections, subscribes all clients to `load-match`, dispatches deterministic
committed delivery frames, reconnects one client, and prints machine-readable JSON.

The default run is 50 clients for 10 seconds at 2 events/second. It records:

- connections opened and active connections
- connection, receive, disconnect and reconnect counts
- duplicate and sequence-gap counts
- event count and event rate
- CPU, RSS delta and heap usage

Retain the JSON stdout as release evidence. The current harness validates the
gateway fan-out and replay-independent connection behavior. A real deployment run
must additionally record host CPU/RAM, PostgreSQL location, network path,
server `/api/health/live` metrics and server logs.

For a real 50-client acceptance run, the PostgreSQL latency harness opens the
same 50-client minimum and persists real deliveries through PostgreSQL:

```bash
cd server
npm run test:load:latency:postgres
```
