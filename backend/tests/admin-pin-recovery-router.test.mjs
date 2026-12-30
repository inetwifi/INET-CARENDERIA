import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createAdminPinRecoveryRouter } from "../admin-pin-recovery-router.mjs";

async function callRoute(path, body, { verifyOtp = async () => true, queryHandler } = {}) {
  const statements = [];
  const client = {
    async query(sql, values) {
      statements.push({ sql, values });
      return queryHandler ? queryHandler(sql, values) : { rowCount: 1, rows: [{ id: "owner-1", user_id: "owner-1" }] };
    },
    release() { statements.push({ sql: "release" }); }
  };
  const pool = { connect: async () => client };
  const app = express();
  app.use(express.json());
  app.use(createAdminPinRecoveryRouter({
    pool, verifyOtp, ownerEmail: "owner@example.com", pepper: "test-pepper-that-is-at-least-32-bytes-long"
  }));
  const server = app.listen(0);
  try {
    const response = await fetch("http://127.0.0.1:" + server.address().port + path, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
    });
    return { status: response.status, body: await response.json(), statements };
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

test("PIN recovery rejects invalid OTP without opening a database transaction", async () => {
  let calls = 0;
  const result = await callRoute("/auth/admin-pin/recovery/verify", { otp: "123456" }, {
    verifyOtp: async () => { calls++; return false; }
  });
  assert.equal(calls, 1);
  assert.equal(result.status, 401);
  assert.equal(result.statements.length, 0);
});

test("PIN recovery verification locks the verified Owner and stores only digests", async () => {
  const result = await callRoute("/auth/admin-pin/recovery/verify", { otp: "123456" }, {
    queryHandler: async (sql) => {
      if (sql === "begin" || sql === "commit" || sql === "rollback") return { rowCount: 0, rows: [] };
      if (sql.includes('join neon_auth."user"')) return { rowCount: 1, rows: [{ id: "owner-1" }] };
      if (sql.startsWith("select 1 from admin_pin_credentials")) return { rowCount: 1, rows: [{}] };
      if (sql.startsWith("select 1 from admin_pin_recovery_tokens")) return { rowCount: 0, rows: [] };
      if (sql.startsWith("update admin_pin_recovery_tokens")) return { rowCount: 0, rows: [] };
      if (sql.startsWith("insert into admin_pin_recovery_tokens")) return { rowCount: 1, rows: [] };
      return { rowCount: 1, rows: [] };
    }
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.ok, true);
  assert.match(result.body.recoveryToken, /^[A-Za-z0-9_-]{43}$/);
  const insert = result.statements.find(x => x.sql.startsWith("insert into admin_pin_recovery_tokens"));
  assert.match(insert.values[1], /^[0-9a-f]{64}$/);
  assert.match(insert.values[2], /^[0-9a-f]{64}$/);
  assert.equal(insert.values.includes("123456"), false);
});

test("PIN recovery reset consumes the token and revokes sessions in one transaction", async () => {
  const result = await callRoute("/auth/admin-pin/recovery/reset", {
    recoveryToken: "token-value", pin: "654321"
  }, {
    queryHandler: async (sql) => {
      if (sql === "begin" || sql === "commit" || sql === "rollback") return { rowCount: 0, rows: [] };
      if (sql.startsWith("select r.id")) return { rowCount: 1, rows: [{ id: "recovery-1", user_id: "owner-1" }] };
      if (sql.startsWith("update admin_pin_credentials")) return { rowCount: 1, rows: [{ user_id: "owner-1" }] };
      if (sql.startsWith("update admin_pin_sessions")) return { rowCount: 3, rows: [] };
      return { rowCount: 1, rows: [] };
    }
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.ok, true);
  const sql = result.statements.map(x => x.sql);
  assert.equal(sql[0], "begin");
  assert.match(sql[1], /for update of r,a/);
  assert.match(sql[2], /update admin_pin_credentials/);
  assert.match(sql[3], /update admin_pin_sessions/);
  assert.match(sql[4], /update admin_pin_recovery_tokens set consumed_at/);
  assert.match(sql[5], /insert into admin_pin_security_events/);
  assert.equal(sql[6], "commit");
  assert.equal(sql[7], "release");
  assert.ok(sql.every(statement => !/delete from|truncate|drop table/i.test(statement)));
});
