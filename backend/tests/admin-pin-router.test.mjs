import test from "node:test";
import assert from "node:assert/strict";
import { hashAdminPin, verifyAdminPin, verifyAdminPinSession } from "../admin-pin-router.mjs";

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
