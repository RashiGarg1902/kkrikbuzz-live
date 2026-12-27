# Server test commands

The server has independent unit and integration test commands:

- `npm run test:unit` - runs existing cricket and pure unit tests without PostgreSQL.
- `npm run test:integration` - runs integration tests against a dedicated test database.
- `npm run test:all` - runs unit tests, then integration tests.
- `npm run test:contract` - runs REST validation, authorization and WebSocket contract tests.
- `npm run test:release` - runs the unit and real-PostgreSQL integration gate used by CI.
- `npm run db:test` - smoke-tests the configured dedicated test database.

Set `TEST_DATABASE_URL` in `.env.test` or the shell for integration tests. The URL must:

- Use the PostgreSQL or PostgreSQL protocol.
- Point to a database whose name contains `test`.
- Be different from `DATABASE_URL`.

Example:

```env
NODE_ENV=test
TEST_DATABASE_URL=postgresql://user:password@localhost:5432/krikbuzz_live_test
```

Never point `TEST_DATABASE_URL` at the development or production database. Integration tests must clean up or isolate their own test data.

## Release workflow

CI must:

1. Use Node.js 22 and npm.
2. Run PostgreSQL 16 on an isolated test database.
3. Run `npx prisma migrate deploy` before integration tests.
4. Run `npm run test:release`.
5. Fail the release on any unit, contract or integration regression.

# API error envelope

All error responses use this JSON shape:

```json
{
  "success": false,
  "error": {
    "code": "STABLE_MACHINE_CODE",
    "message": "Safe public message",
    "details": {}
  },
  "requestId": "request-id"
}
```

`details` is optional and `requestId` is present for requests processed by the application middleware. Internal stacks, SQL text, credentials, and connection strings are never included in API responses.
