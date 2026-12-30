import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createBusinessRouter } from "../business-router.mjs";

const itemId = "11111111-1111-4111-8111-111111111111";
const ownerId = "22222222-2222-4222-8222-222222222222";

function makePool({ failOn } = {}) {
  const calls = [];
  let released = false;
  const client = {
    async query(sql, params = []) {
      const normalized = String(sql).trim().toLowerCase();
      calls.push({ sql: normalized, params });
      if (failOn && normalized.startsWith(failOn)) throw new Error("simulated database failure");
      if (normalized.startsWith("select id,quantity,unit from inventory_items")) {
        return { rowCount: 1, rows: [{ id: itemId, quantity: 10, unit: "kg" }] };
      }
      return { rowCount: 1, rows: [] };
    },
    release() { released = true; }
  };
  return {
    calls,
    get released() { return released; },
    async connect() { return client; },
    async query() { throw new Error("route must use the transaction client"); }
  };
}

async function requestMovement(options = {}) {
  const pool = makePool(options);
  const app = express();
  app.use(express.json());
  app.use(createBusinessRouter({
    pool,
    authenticate: (_req, _res, next) => next(),
    requireAdmin: (req, _res, next) => { req.auth = { userId: ownerId, role: "owner" }; next(); },
    requireOwner: (_req, _res, next) => next()
  }));
  app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));
  const server = app.listen(0, "127.0.0.1");
  try {
    await new Promise(resolve => server.once("listening", resolve));
    const address = server.address();
    const response = await fetch(`http://127.0.0.1:${address.port}/admin/inventory/${itemId}/movements`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ quantity: 3, movementType: "stock_in", reason: "Received delivery" })
    });
    return { response, body: await response.json(), pool };
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

test("inventory movement commits quantity, ledger and audit together", async () => {
  const { response, body, pool } = await requestMovement();
  assert.equal(response.status, 200);
  assert.deepEqual(body, { ok: true, quantity: 13 });
  assert.equal(pool.calls.filter(x => x.sql === "begin").length, 1);
  assert.equal(pool.calls.filter(x => x.sql === "commit").length, 1);
  assert.equal(pool.calls.filter(x => x.sql === "rollback").length, 0);
  assert.ok(pool.calls.some(x => x.sql.startsWith("update inventory_items set quantity=$2")));
  assert.ok(pool.calls.some(x => x.sql.startsWith("insert into inventory_movements(")));
  assert.ok(pool.calls.some(x => x.sql.startsWith("insert into activity_logs(")));
  assert.equal(pool.released, true);
});

test("ledger insert failure rolls back and releases the transaction", async () => {
  const { response, body, pool } = await requestMovement({ failOn: "insert into inventory_movements" });
  assert.equal(response.status, 500);
  assert.match(body.error, /simulated database failure/);
  assert.equal(pool.calls.filter(x => x.sql === "commit").length, 0);
  assert.equal(pool.calls.filter(x => x.sql === "rollback").length, 1);
  assert.equal(pool.released, true);
});

test("activity audit failure rolls back the inventory and ledger writes", async () => {
  const { response, body, pool } = await requestMovement({ failOn: "insert into activity_logs" });
  assert.equal(response.status, 500);
  assert.match(body.error, /simulated database failure/);
  assert.equal(pool.calls.filter(x => x.sql === "commit").length, 0);
  assert.equal(pool.calls.filter(x => x.sql === "rollback").length, 1);
  assert.equal(pool.released, true);
});
