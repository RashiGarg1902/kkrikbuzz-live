# Authentication administration

## Provisioning an administrator

Public signup at `POST /api/auth/signup` always creates a `FAN` account. There
is no public role-change endpoint. To provision an administrator:

1. Have the person register normally and verify the account through the
   organization's approved identity-verification process.
2. An operator with restricted database access connects to the intended
   environment. Do not use application or test credentials for production.
3. In a database transaction, promote only the verified account:

   ```sql
   BEGIN;
   UPDATE "User"
   SET role = 'ADMIN'
   WHERE email = lower(trim(:'target_email'))
   RETURNING id, email, role;
   ```

   Supply `target_email` as a `psql` variable, for example with
   `\set target_email 'verified-admin@example.com'`. Verify that exactly one
   intended row was returned before committing; otherwise roll back.
4. Record the operator, timestamp, change/ticket reference, account id, and
   previous and new roles in the organization's approved access-change audit
   log. Never include passwords, password hashes, JWTs, or database connection
   strings in that record.
5. Verify the account can log in and access `GET /api/admin/access-check`.

To revoke administrator access, use the same restricted, audited process to
set the account's role back to `FAN`. Never promote an account through signup
fields or trust a role supplied by a client.
