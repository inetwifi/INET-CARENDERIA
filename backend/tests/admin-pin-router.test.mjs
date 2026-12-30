import test from "node:test";
import assert from "node:assert/strict";
import { hashAdminPin, verifyAdminPin, verifyAdminPinSession, createAdminPinRouter } from "../admin-pin-router.mjs";
import express from "express";

test("Admin PIN hash verifies the correct six-digit PIN", async () => {
  const encoded = await hashAdminPin("482916");
  assert.match(encoded, /^scrypt:[0-9a-f]{32}:[0-9a-f]{128}$/);
  assert.equal(await verifyAdminPin("482916", encoded), true);
  assert.equal(await verifyAdminPin("482915", encoded), false);
});

test("PIN hashes use independent salts", async () => {
  const first = await hashAdminPin("482916");
  const second = await hashAdminPin("482916");
  assert.notEqual(first, second);
  assert.equal(await verifyAdminPin("482916", first), true);
  assert.equal(await verifyAdminPin("482916", second), true);
});

test("malformed or unsupported PIN hashes fail closed", async () => {
  assert.equal(await verifyAdminPin("482916", ""), false);
  assert.equal(await verifyAdminPin("482916", "plain:482916"), false);
  assert.equal(await verifyAdminPin("482916", "scrypt:bad:00"), false);
});

test("PIN session verification requires an active, unexpired database row", async () => {
  let captured;
  const pool = { query: async (sql, values) => {
    captured = { sql, values };
    return { rowCount: 1 };
  }};
  const ok = await verifyAdminPinSession(pool, "user-1", "session-token");
  assert.equal(ok, true);
  assert.match(captured.sql, /revoked_at is null and expires_at>now\(\)/);
  assert.equal(captured.values[0], "user-1");
  assert.match(captured.values[1], /^[0-9a-f]{64}$/);
});

test("missing PIN session is rejected without querying the database", async () => {
  const pool = { query: async () => { throw new Error("must not query"); } };
  assert.equal(await verifyAdminPinSession(pool, "user-1", ""), false);
});


async function callRevokeRoute({ userRowCount = 1, revokedCount = 2 } = {}) {
  const statements = [];
  const client = {
    async query(sql, values) {
      statements.push({ sql, values });
      if (sql.startsWith("select id from app_users")) return { rowCount: userRowCount, rows: userRowCount ? [{ id: "user-1" }] : [] };
      if (sql.startsWith("update admin_pin_sessions")) return { rowCount: revokedCount, rows: [] };
      return { rowCount: 1, rows: [] };
    },
    release() { statements.push({ sql: "release" }); }
  };
  const pool = { connect: async () => client };
  const app = express();
  app.use(express.json());
  app.use(createAdminPinRouter({
    pool,
    authenticate: (req, _res, next) => { req.auth = { userId: "user-1", role: "owner" }; next(); }
  }));
  const server = app.listen(0);
  try {
    const address = server.address();
    const response = await fetch("http://127.0.0.1:" + address.port + "/auth/admin-pin/revoke-sessions", { method: "POST" });
    return { status: response.status, body: await response.json(), statements };
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

test("PIN session revocation is atomic and writes an audit event", async () => {
  const result = await callRevokeRoute();
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { ok: true, revokedSessions: 2 });
  const sql = result.statements.map(x => x.sql);
  assert.equal(sql[0], "begin");
  assert.match(sql[1], /role in \\('owner','admin'\\) and active=true for update/);
  assert.match(sql[2], /update admin_pin_sessions set revoked_at=now\(\)/);
  assert.match(sql[3], /insert into admin_pin_security_events/);
  assert.equal(sql[4], "commit");
  assert.equal(sql[5], "release");
});

test("PIN session revocation rejects a non-Owner/Admin and rolls back", async () => {
  const result = await callRevokeRoute({ userRowCount: 0 });
  assert.equal(result.status, 403);
  assert.equal(result.body.error, "Owner/Admin access required.");
  const sql = result.statements.map(x => x.sql);
  assert.deepEqual(sql, ["begin", "select id from app_users where id=$1 and role in ('owner','admin') and active=true for update", "rollback", "release"]);
});
