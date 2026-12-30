import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { readFileSync } from "node:fs";
import { createStaffAuthRouter } from "../staff-auth-router.mjs";
import { createStaffPurchaseRouter } from "../staff-purchase-router.mjs";

async function withServer(run) {
  const pool = {
    async query() { return { rows: [], rowCount: 0 }; },
    async connect() { throw new Error("Database connection should not be reached in this contract test."); }
  };
  const requireAdmin = (req, res, next) => {
    const token = (req.get("authorization") || "").replace(/^Bearer /i, "");
    if (token !== "test-admin-token") return res.status(401).json({ error: "Admin authorization required." });
    req.auth = { userId: "00000000-0000-0000-0000-000000000001", role: "admin" };
    next();
  };
  const app = express();
  app.use(express.json());
  app.use(createStaffAuthRouter({ pool, requireAdmin }));
  app.use(createStaffPurchaseRouter({ pool, requireAdmin }));
  const server = await new Promise(resolve => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  try {
    const address = server.address();
    await run("http://127.0.0.1:" + address.port);
  } finally {
    await new Promise((resolve, reject) => server.close(e => e ? reject(e) : resolve()));
  }
}

test("Staff protected master-item route rejects missing session", async () => {
  await withServer(async base => {
    const response = await fetch(base + "/staff/master-items");
    assert.equal(response.status, 401);
  });
});

test("Staff purchase submission rejects missing Staff session before database access", async () => {
  await withServer(async base => {
    const response = await fetch(base + "/staff/purchase-orders", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ idempotencyKey: "contract-test-key-123", items: [{ name: "Rice", unit: "kg", quantity: 1 }] })
    });
    assert.equal(response.status, 401);
  });
});

test("Admin purchase-order list rejects non-Admin request", async () => {
  await withServer(async base => {
    const response = await fetch(base + "/admin/purchase-orders");
    assert.equal(response.status, 401);
  });
});

test("Staff activation rejects weak credentials and malformed PIN", async () => {
  await withServer(async base => {
    const response = await fetch(base + "/staff/activate", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "staff", setupCode: "not-a-valid-long-token", password: "short", pin: "123" })
    });
    assert.equal(response.status, 400);
  });
});

test("Staff purchase history response does not select master cost snapshot", async () => {
  const statements = [];
  const pool = {
    async query(sql, params) {
      statements.push(String(sql));
      if (String(sql).includes("staff_auth_sessions")) {
        return { rows: [{ id: "staff-1", registered_name: "Test Staff" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    async connect() { throw new Error("Unexpected database transaction."); }
  };
  const app = express();
  app.use(express.json());
  app.use(createStaffPurchaseRouter({ pool, requireAdmin: (_req,res) => res.status(401).end() }));
  const server = await new Promise(resolve => { const s=app.listen(0,"127.0.0.1",()=>resolve(s)); });
  try {
    const response = await fetch("http://127.0.0.1:"+server.address().port+"/staff/purchase-orders", {
      headers: { authorization: "Bearer test-session" }
    });
    assert.equal(response.status, 200);
    const query = statements.find(x => x.includes("staff_purchase_orders"));
    assert.ok(query);
    assert.equal(query.includes("master_price_snapshot"), false);
  } finally {
    await new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()));
  }
});

test("Admin approval of a legacy stock request does not increase on-hand inventory", () => {
  const html = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
  const start = html.indexOf("function decideOrder(");
  const end = html.indexOf("let shopCategory", start);
  assert.ok(start >= 0 && end > start, "legacy stock-request handler must exist");
  const handler = html.slice(start, end);
  assert.match(handler, /o\.status=status/);
  assert.doesNotMatch(handler, /s\.qty\s*=|qty\s*\+\s*Number\(o\.qty/);
});
