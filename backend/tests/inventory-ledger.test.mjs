import test from "node:test";
import assert from "node:assert/strict";
import { calculateInventoryMovement } from "../inventory-ledger.mjs";

test("stock-in increases on-hand and records a positive ledger delta", () => {
  assert.deepEqual(calculateInventoryMovement(10, 4, "stock_in"), { nextQuantity: 14, quantityDelta: 4 });
});

test("stock-out decreases on-hand and records a negative ledger delta", () => {
  assert.deepEqual(calculateInventoryMovement(10, 4, "stock_out"), { nextQuantity: 6, quantityDelta: -4 });
});

test("adjustment records the signed difference from previous on-hand", () => {
  assert.deepEqual(calculateInventoryMovement(10, 7, "adjustment"), { nextQuantity: 7, quantityDelta: -3 });
  assert.deepEqual(calculateInventoryMovement(10, 13, "adjustment"), { nextQuantity: 13, quantityDelta: 3 });
});

test("stock-out cannot produce negative inventory", () => {
  assert.throws(() => calculateInventoryMovement(2, 3, "stock_out"), /Insufficient stock/);
});

test("invalid quantity and movement type are rejected", () => {
  assert.throws(() => calculateInventoryMovement(2, 0, "stock_in"), /greater than zero/);
  assert.throws(() => calculateInventoryMovement(2, 1, "unknown"), /Unsupported inventory movement type/);
});

import express from "express";
import { createBusinessRouter } from "../business-router.mjs";

const itemId = "11111111-1111-4111-8111-111111111111";
const actorId = "22222222-2222-4222-8222-222222222222";

function setupRouter({ failAt = null, quantity = 10 } = {}) {
  const calls = [];
  let released = false;
  const client = {
    async query(sql, params = []) {
      const normalized = String(sql).replace(/\\s+/g, " ").trim();
      calls.push({ sql: normalized, params });
      if (normalized.startsWith("select id,quantity,unit from inventory_items"))
        return { rowCount: 1, rows: [{ id: itemId, quantity, unit: "kg" }] };
      if (failAt && normalized.startsWith(failAt)) throw new Error("simulated database failure");
      return { rowCount: 1, rows: [] };
    },
    release() { released = true; }
  };
  const app = express();
  app.use(express.json());
  app.use(createBusinessRouter({
    pool: { connect: async () => client },
    authenticate: (_req, _res, next) => next(),
    requireAdmin: (req, _res, next) => { req.auth = { userId: actorId, role: "admin" }; next(); },
    requireOwner: (_req, _res, next) => next()
  }));
  app.use((error, _req, res, _next) => res.status(500).json({ error: error.message }));
  return { app, calls, released: () => released };
}

async function postMovement(app, body) {
  const server = app.listen(0);
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/admin/inventory/${itemId}/movements`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
    });
    return { status: response.status, body: await response.json() };
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

const movementPayload = { quantity: 3, movementType: "stock_in", reason: "Received supplier delivery" };

test("inventory route commits quantity, ledger and audit in one transaction", async () => {
  const s = setupRouter(), r = await postMovement(s.app, movementPayload);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true, quantity: 13 });
  assert.equal(s.calls.filter(x => x.sql === "begin").length, 1);
  assert.equal(s.calls.filter(x => x.sql === "commit").length, 1);
  assert.equal(s.calls.filter(x => x.sql === "rollback").length, 0);
  assert.ok(s.calls.some(x => x.sql.startsWith("update inventory_items")));
  assert.ok(s.calls.some(x => x.sql.startsWith("insert into inventory_movements")));
  assert.ok(s.calls.some(x => x.sql.startsWith("insert into activity_logs")));
  assert.equal(s.released(), true);
});

test("insufficient stock rolls back before updating inventory", async () => {
  const s = setupRouter({ quantity: 2 });
  const r = await postMovement(s.app, { ...movementPayload, movementType: "stock_out" });
  assert.equal(r.status, 409);
  assert.equal(s.calls.filter(x => x.sql === "rollback").length, 1);
  assert.equal(s.calls.filter(x => x.sql === "commit").length, 0);
  assert.equal(s.calls.some(x => x.sql.startsWith("update inventory_items")), false);
  assert.equal(s.released(), true);
});

test("ledger failure rolls back the inventory update", async () => {
  const s = setupRouter({ failAt: "insert into inventory_movements" });
  const r = await postMovement(s.app, movementPayload);
  assert.equal(r.status, 500);
  assert.equal(s.calls.filter(x => x.sql === "rollback").length, 1);
  assert.equal(s.calls.filter(x => x.sql === "commit").length, 0);
  assert.equal(s.released(), true);
});

test("audit failure rolls back inventory and ledger writes", async () => {
  const s = setupRouter({ failAt: "insert into activity_logs" });
  const r = await postMovement(s.app, movementPayload);
  assert.equal(r.status, 500);
  assert.equal(s.calls.filter(x => x.sql === "rollback").length, 1);
  assert.equal(s.calls.filter(x => x.sql === "commit").length, 0);
  assert.ok(s.calls.some(x => x.sql.startsWith("update inventory_items")));
  assert.ok(s.calls.some(x => x.sql.startsWith("insert into inventory_movements")));
  assert.equal(s.released(), true);
});


const menuItemId = "33333333-3333-4333-8333-333333333333";
const saleId = "44444444-4444-4444-8444-444444444444";

function setupPosRouter({ failAt = null } = {}) {
  const calls = [];
  let released = false;
  const client = {
    async query(sql, params = []) {
      const normalized = String(sql).replace(/\s+/g, " ").trim();
      calls.push({ sql: normalized, params });
      if (normalized.startsWith("select id,transaction_no,cashier_staff_id")) return { rowCount: 0, rows: [] };
      if (normalized.startsWith("select id,name,selling_price from menu_items"))
        return { rowCount: 1, rows: [{ id: menuItemId, name: "Pancit", selling_price: "50.00" }] };
      if (normalized.startsWith("insert into sales("))
        return { rowCount: 1, rows: [{ id: saleId, transaction_no: "POS-TEST", status: "confirmed", total: "100.00", cash_received: "100.00", change_due: "0.00", created_at: "2026-12-30T00:00:00Z" }] };
      if (failAt && normalized.startsWith(failAt)) throw new Error("simulated database failure");
      return { rowCount: 1, rows: [] };
    },
    release() { released = true; }
  };
  const pool = {
    connect: async () => client,
    async query(sql) {
      if (String(sql).startsWith("select s.id,s.registered_name from staff_auth_sessions"))
        return { rowCount: 1, rows: [{ id: actorId, registered_name: "Test Staff" }] };
      throw new Error("Unexpected pool query: " + sql);
    }
  };
  const app = express();
  app.use(express.json());
  app.use(createBusinessRouter({
    pool,
    authenticate: (_req, _res, next) => next(),
    requireAdmin: (_req, _res, next) => next(),
    requireOwner: (_req, _res, next) => next()
  }));
  app.use((error, _req, res, _next) => res.status(500).json({ error: error.message }));
  return { app, calls, released: () => released };
}

async function postPosSale(app) {
  const server = app.listen(0);
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/staff/pos/sales`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer test-session-token",
        "idempotency-key": "test-pos-sale-key-0001"
      },
      body: JSON.stringify({ cashReceived: 100, items: [{ menuItemId, quantity: 2 }] })
    });
    return { status: response.status, body: await response.json() };
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

test("POS sale commits sale, sale items and security audit atomically", async () => {
  const s = setupPosRouter(), r = await postPosSale(s.app);
  assert.equal(r.status, 201);
  assert.equal(s.calls.filter(x => x.sql === "begin").length, 1);
  assert.equal(s.calls.filter(x => x.sql === "commit").length, 1);
  assert.equal(s.calls.filter(x => x.sql === "rollback").length, 0);
  assert.ok(s.calls.some(x => x.sql.startsWith("insert into sales(")));
  assert.ok(s.calls.some(x => x.sql.startsWith("insert into sale_items(")));
  assert.ok(s.calls.some(x => x.sql.startsWith("insert into staff_security_events(")));
  assert.equal(s.released(), true);
});

test("POS sale-item insert failure rolls back the sale", async () => {
  const s = setupPosRouter({ failAt: "insert into sale_items(" }), r = await postPosSale(s.app);
  assert.equal(r.status, 500);
  assert.equal(s.calls.filter(x => x.sql === "rollback").length, 1);
  assert.equal(s.calls.filter(x => x.sql === "commit").length, 0);
  assert.ok(s.calls.some(x => x.sql.startsWith("insert into sales(")));
  assert.equal(s.released(), true);
});

test("POS audit insert failure rolls back sale and sale items", async () => {
  const s = setupPosRouter({ failAt: "insert into staff_security_events(" }), r = await postPosSale(s.app);
  assert.equal(r.status, 500);
  assert.equal(s.calls.filter(x => x.sql === "rollback").length, 1);
  assert.equal(s.calls.filter(x => x.sql === "commit").length, 0);
  assert.ok(s.calls.some(x => x.sql.startsWith("insert into sales(")));
  assert.ok(s.calls.some(x => x.sql.startsWith("insert into sale_items(")));
  assert.equal(s.released(), true);
});


const stockRequestId = "55555555-5555-4555-8555-555555555555";

function setupStockRequestRouter({ mode = "submit", failAt = null, onHand = 12, status = "pending", acceptedQuantity = 4 } = {}) {
  const calls = [];
  let released = false;
  const client = {
    async query(sql, params = []) {
      const normalized = String(sql).replace(/\\s+/g, " ").trim();
      calls.push({ sql: normalized, params });
      if (failAt && normalized.startsWith(failAt)) throw new Error("simulated database failure");
      if (normalized.startsWith("select id,name,unit from inventory_items"))
        return { rowCount: 1, rows: [{ id: itemId, name: "Rice", unit: "kg" }] };
      if (normalized.startsWith("insert into stock_requests("))
        return { rowCount: 1, rows: [{ id: stockRequestId, request_no: 12, status: "pending", created_at: "2026-12-30T00:00:00Z" }] };
      if (normalized.startsWith("select id,status from stock_requests"))
        return { rowCount: 1, rows: [{ id: stockRequestId, status, staff_account_id: actorId }] };
      if (normalized.startsWith("select id,status,staff_account_id from stock_requests"))
        return { rowCount: 1, rows: [{ id: stockRequestId, status, staff_account_id: actorId }] };
      if (normalized.startsWith("select id,quantity from stock_request_items"))
        return { rowCount: 1, rows: [{ id: stockRequestItemId, quantity: "5" }] };
      if (normalized.startsWith("select ri.id request_item_id"))
        return { rowCount: 1, rows: [{ request_item_id: stockRequestItemId, inventory_item_id: itemId, item_name_snapshot: "Rice", unit: "kg", accepted_quantity: String(acceptedQuantity), on_hand: String(onHand), current_unit: "kg", transferred: false }] };
      return { rowCount: 1, rows: [] };
    },
    release() { released = true; }
  };
  const pool = {
    connect: async () => client,
    async query(sql) {
      if (String(sql).startsWith("select s.id,s.registered_name from staff_auth_sessions"))
        return { rowCount: 1, rows: [{ id: actorId, registered_name: "Test Staff" }] };
      throw new Error("Unexpected pool query: " + sql);
    }
  };
  const app = express();
  app.use(express.json());
  app.use(createBusinessRouter({
    pool,
    authenticate: (_req, _res, next) => next(),
    requireAdmin: (req, _res, next) => { req.auth = { userId: actorId, role: "admin" }; next(); },
    requireOwner: (_req, _res, next) => next()
  }));
  app.use((error, _req, res, _next) => res.status(500).json({ error: error.message }));
  return { app, calls, released: () => released };
}

async function postStockRequest(app) {
  const server = app.listen(0);
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/staff/stock-requests`, {
      method: "POST", headers: { "content-type": "application/json", authorization: "Bearer test-session-token" },
      body: JSON.stringify({ clientRequestId: "33333333-3333-4333-8333-333333333333", notes: "Need rice", items: [{ inventoryItemId: itemId, quantity: 5 }] })
    });
    return { status: response.status, body: await response.json() };
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

async function reviewStockRequest(app, decision = "review") {
  const server = app.listen(0);
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/admin/stock-requests/${stockRequestId}/review`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision, items: [{ requestItemId: stockRequestItemId, acceptedQuantity: decision === "reject" ? 0 : 4, reason: "Reviewed quantity" }] })
    });
    return { status: response.status, body: await response.json() };
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}
async function transferStockRequest(app) {
  const server=app.listen(0);
  try {
    const response=await fetch(`http://127.0.0.1:${server.address().port}/admin/stock-requests/${stockRequestId}/transfer`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({reason:"Issue to staff"})});
    return {status:response.status,body:await response.json()};
  } finally { await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve())); }
}
const stockRequestItemId="77777777-7777-4777-8777-777777777777";

test("Staff stock request commits request and items without changing inventory", async () => {
  const s=setupStockRequestRouter(),r=await postStockRequest(s.app);
  assert.equal(r.status,201);
  assert.equal(s.calls.filter(x=>x.sql==="begin").length,1);
  assert.equal(s.calls.filter(x=>x.sql==="commit").length,1);
  assert.ok(s.calls.some(x=>x.sql.startsWith("insert into stock_requests(")));
  assert.match(s.calls.find(x=>x.sql.startsWith("insert into stock_requests(")).sql,/client_request_id/);
  assert.ok(s.calls.some(x=>x.sql.startsWith("insert into stock_request_items(")));
  assert.equal(s.calls.some(x=>x.sql.startsWith("update inventory_items")),false);
  assert.equal(s.released(),true);
});


test("Staff stock request sync requires a stable client request ID",async()=>{
  const s=setupStockRequestRouter(),server=s.app.listen(0);
  try{
    const response=await fetch(`http://127.0.0.1:${server.address().port}/staff/stock-requests`,{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer test-session-token"},body:JSON.stringify({notes:"Need rice",items:[{inventoryItemId:itemId,quantity:5}]})});
    assert.equal(response.status,400);
    assert.equal(s.calls.length,0);
    assert.equal(s.released(),false);
  }finally{await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
});
test("Admin item review records accepted quantity without changing Main Inventory",async()=>{
  const s=setupStockRequestRouter({mode:"review"}),r=await reviewStockRequest(s.app);
  assert.equal(r.status,200);
  assert.deepEqual(r.body,{ok:true,status:"approved",inventoryChanged:false,message:"Review saved. Main Inventory has not been changed."});
  assert.ok(s.calls.some(x=>x.sql.startsWith("insert into stock_request_reviews(")));
  assert.equal(s.calls.some(x=>x.sql.startsWith("update inventory_items")),false);
  assert.equal(s.calls.some(x=>x.sql.startsWith("insert into inventory_movements")),false);
  assert.equal(s.calls.filter(x=>x.sql==="commit").length,1);
  assert.equal(s.released(),true);
});

test("Admin rejection records item review without changing inventory",async()=>{
  const s=setupStockRequestRouter({mode:"review"}),r=await reviewStockRequest(s.app,"reject");
  assert.equal(r.status,200);
  assert.equal(r.body.status,"rejected");
  assert.equal(r.body.inventoryChanged,false);
  assert.equal(s.calls.some(x=>x.sql.startsWith("update inventory_items")),false);
  assert.equal(s.calls.some(x=>x.sql.startsWith("insert into inventory_movements")),false);
  assert.equal(s.released(),true);
});

test("Admin review rejects accepted quantities above original request",async()=>{
  const s=setupStockRequestRouter({mode:"review"});
  const server=s.app.listen(0);
  try{
    const response=await fetch(`http://127.0.0.1:${server.address().port}/admin/stock-requests/${stockRequestId}/review`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({decision:"review",items:[{requestItemId:stockRequestItemId,acceptedQuantity:6}]})});
    assert.equal(response.status,400);
    assert.equal(s.calls.some(x=>x.sql.startsWith("insert into stock_request_reviews(")),false);
  }finally{await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
});

test("Explicit Admin transfer deducts only reviewed quantity and writes ledger and audit",async()=>{
  const s=setupStockRequestRouter({mode:"transfer",status:"approved"}),r=await transferStockRequest(s.app);
  assert.equal(r.status,200);
  assert.equal(r.body.status,"issued");
  assert.equal(r.body.itemsTransferred,1);
  assert.ok(s.calls.some(x=>x.sql.startsWith("update inventory_items")));
  assert.ok(s.calls.some(x=>x.sql.startsWith("insert into stock_request_transfers(")));
  assert.ok(s.calls.some(x=>x.sql.startsWith("insert into inventory_movements(")));
  assert.ok(s.calls.some(x=>x.sql.startsWith("insert into activity_logs(")));
  assert.equal(s.calls.filter(x=>x.sql==="commit").length,1);
  assert.equal(s.released(),true);
});

test("Admin cannot transfer an approved request with zero accepted quantity",async()=>{
  const s=setupStockRequestRouter({mode:"transfer",status:"approved",acceptedQuantity:0}),r=await transferStockRequest(s.app);
  assert.equal(r.status,409);
  assert.equal(s.calls.some(x=>x.sql.startsWith("update inventory_items")),false);
  assert.equal(s.calls.filter(x=>x.sql==="rollback").length,1);
  assert.equal(s.released(),true);
});

test("Insufficient stock during explicit transfer rolls back without inventory changes",async()=>{
  const s=setupStockRequestRouter({mode:"transfer",status:"approved",onHand:3}),r=await transferStockRequest(s.app);
  assert.equal(r.status,409);
  assert.equal(s.calls.some(x=>x.sql.startsWith("update inventory_items")),false);
  assert.equal(s.calls.filter(x=>x.sql==="rollback").length,1);
  assert.equal(s.released(),true);
});

test("Transfer ledger failure rolls back inventory changes",async()=>{
  const s=setupStockRequestRouter({mode:"transfer",status:"approved",failAt:"insert into inventory_movements("}),r=await transferStockRequest(s.app);
  assert.equal(r.status,500);
  assert.ok(s.calls.some(x=>x.sql.startsWith("update inventory_items")));
  assert.equal(s.calls.filter(x=>x.sql==="commit").length,0);
  assert.equal(s.calls.filter(x=>x.sql==="rollback").length,1);
  assert.equal(s.released(),true);
});

test("Admin cannot review an already-reviewed stock request twice",async()=>{
  const s=setupStockRequestRouter({mode:"review",status:"approved"}),r=await reviewStockRequest(s.app);
  assert.equal(r.status,409);
  assert.equal(s.calls.some(x=>x.sql.startsWith("insert into stock_request_reviews(")),false);
  assert.equal(s.released(),true);
});

test("Staff stock request item insert failure rolls back the request header", async () => {
  const s=setupStockRequestRouter({failAt:"insert into stock_request_items("}),r=await postStockRequest(s.app);
  assert.equal(r.status,500);
  assert.equal(s.calls.filter(x=>x.sql==="rollback").length,1);
  assert.equal(s.calls.filter(x=>x.sql==="commit").length,0);
  assert.ok(s.calls.some(x=>x.sql.startsWith("insert into stock_requests(")));
  assert.equal(s.released(),true);
});



const customerOrderId = "66666666-6666-4666-8666-666666666666";

function setupOrderAdminRouter({ failAt = null, paymentRowCount = 1, statusRowCount = 1 } = {}) {
  const calls = [];
  let released = false;
  const client = {
    async query(sql, params = []) {
      const normalized = String(sql).replace(/\\s+/g, " ").trim();
      calls.push({ sql: normalized, params });
      if (failAt && normalized.startsWith(failAt)) throw new Error("simulated database failure");
      if (normalized.startsWith("update customer_orders set status="))
        return { rowCount: statusRowCount, rows: statusRowCount ? [{ id: customerOrderId, order_no: "ORD-CI-001", status: "accepted", payment_status: "unpaid" }] : [] };
      if (normalized.startsWith("update customer_orders set payment_status="))
        return { rowCount: paymentRowCount, rows: paymentRowCount ? [{ id: customerOrderId, order_no: "ORD-CI-001", payment_status: "verified_paid" }] : [] };
      return { rowCount: 1, rows: [] };
    },
    release() { released = true; }
  };
  const app = express();
  app.use(express.json());
  app.use(createBusinessRouter({
    pool: { connect: async () => client },
    authenticate: (_req, _res, next) => next(),
    requireAdmin: (req, _res, next) => { req.auth = { userId: actorId, role: "admin" }; next(); },
    requireOwner: (_req, _res, next) => next()
  }));
  app.use((error, _req, res, _next) => res.status(500).json({ error: error.message }));
  return { app, calls, released: () => released };
}

async function patchOrderStatus(app) {
  const server = app.listen(0);
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/admin/orders/${customerOrderId}/status`, {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status: "accepted" })
    });
    return { status: response.status, body: await response.json() };
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

async function verifyOrderPayment(app) {
  const server = app.listen(0);
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/admin/orders/${customerOrderId}/verify-payment`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ verificationReference: "BANK-REF-12345" })
    });
    return { status: response.status, body: await response.json() };
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

test("Admin order status and audit log commit in one transaction", async () => {
  const s = setupOrderAdminRouter(), r = await patchOrderStatus(s.app);
  assert.equal(r.status, 200);
  assert.equal(s.calls.filter(x => x.sql === "begin").length, 1);
  assert.equal(s.calls.filter(x => x.sql === "commit").length, 1);
  assert.ok(s.calls.some(x => x.sql.startsWith("update customer_orders set status=")));
  assert.ok(s.calls.some(x => x.sql.startsWith("insert into activity_logs(")));
  assert.equal(s.released(), true);
});

test("Order status audit failure rolls back status update", async () => {
  const s = setupOrderAdminRouter({ failAt: "insert into activity_logs(" }), r = await patchOrderStatus(s.app);
  assert.equal(r.status, 500);
  assert.equal(s.calls.filter(x => x.sql === "rollback").length, 1);
  assert.equal(s.calls.filter(x => x.sql === "commit").length, 0);
  assert.equal(s.released(), true);
});

test("Admin payment verification and audit log commit in one transaction", async () => {
  const s = setupOrderAdminRouter(), r = await verifyOrderPayment(s.app);
  assert.equal(r.status, 200);
  assert.equal(s.calls.filter(x => x.sql === "begin").length, 1);
  assert.equal(s.calls.filter(x => x.sql === "commit").length, 1);
  assert.ok(s.calls.some(x => x.sql.startsWith("update customer_orders set payment_status=")));
  assert.ok(s.calls.some(x => x.sql.startsWith("insert into activity_logs(")));
  assert.equal(s.released(), true);
});

test("Payment verification audit failure rolls back verified status", async () => {
  const s = setupOrderAdminRouter({ failAt: "insert into activity_logs(" }), r = await verifyOrderPayment(s.app);
  assert.equal(r.status, 500);
  assert.equal(s.calls.filter(x => x.sql === "rollback").length, 1);
  assert.equal(s.calls.filter(x => x.sql === "commit").length, 0);
  assert.equal(s.released(), true);
});

test("Payment cannot be verified twice or when no unpaid order is returned", async () => {
  const s = setupOrderAdminRouter({ paymentRowCount: 0 }), r = await verifyOrderPayment(s.app);
  assert.equal(r.status, 409);
  assert.equal(s.calls.filter(x => x.sql === "rollback").length, 1);
  assert.equal(s.calls.some(x => x.sql.startsWith("insert into activity_logs(")), false);
  assert.equal(s.released(), true);
});


const publicMenuItemId = "77777777-7777-4777-8777-777777777777";
const publicOrderId = "88888888-8888-4888-8888-888888888888";

function setupPublicCheckout({ failAt = null, existingOrder = false, menuCount = 1, conflictInsert = false } = {}) {
  const calls = [];
  let released = false;
  let idempotencyLookups = 0;
  const client = {
    async query(sql, params = []) {
      const normalized = String(sql).replace(/\\s+/g, " ").trim();
      calls.push({ sql: normalized, params });
      if (failAt && normalized.startsWith(failAt)) throw new Error("simulated database failure");
      if (normalized.startsWith("select id,order_no,status,payment_status,total,customer_name,cellphone,fulfilment_note from customer_orders where idempotency_key=")) {
        if (existingOrder) return { rowCount: 1, rows: [{ id: publicOrderId, order_no: "ORD-EXISTING", status: "pending", payment_status: "unpaid", total: "100.00", customer_name: "Test Customer", cellphone: "09171234567", fulfilment_note: "Pick up at store" }] };
        idempotencyLookups += 1;
        return conflictInsert && idempotencyLookups > 1 ? { rowCount: 1, rows: [{ id: publicOrderId, order_no: "ORD-EXISTING", status: "pending", payment_status: "unpaid", total: "100.00", customer_name: "Test Customer", cellphone: "09171234567", fulfilment_note: "Pick up at store" }] } : { rowCount: 0, rows: [] };
      }
      if (normalized.startsWith("select id,order_no,status,payment_status,total from customer_orders where idempotency_key="))
        return conflictInsert ? { rowCount: 1, rows: [{ id: publicOrderId, order_no: "ORD-EXISTING", status: "pending", payment_status: "unpaid", total: "100.00" }] } : { rowCount: 0, rows: [] };
      if (normalized.startsWith("select menu_item_id,quantity from customer_order_items"))
        return { rowCount: 1, rows: [{ menu_item_id: publicMenuItemId, quantity: 2 }] };
      if (normalized.startsWith("select id,name,selling_price from menu_items"))
        return { rowCount: menuCount, rows: menuCount ? [{ id: publicMenuItemId, name: "Pancit", selling_price: "50.00" }] : [] };
      if (normalized.startsWith("insert into customer_orders("))
        return conflictInsert ? { rowCount: 0, rows: [] } : { rowCount: 1, rows: [{ id: publicOrderId, order_no: "ORD-CHECKOUT-001", status: "pending", payment_status: "unpaid", total: "100.00", created_at: "2026-12-30T00:00:00Z" }] };
      return { rowCount: 1, rows: [] };
    },
    release() { released = true; }
  };
  const app = express();
  app.use(express.json());
  app.use(createBusinessRouter({
    pool: { connect: async () => client },
    authenticate: (_req, _res, next) => next(),
    requireAdmin: (_req, _res, next) => next(),
    requireOwner: (_req, _res, next) => next()
  }));
  app.use((error, _req, res, _next) => res.status(500).json({ error: error.message }));
  return { app, calls, released: () => released };
}

async function submitPublicOrder(app, body = {}) {
  const server = app.listen(0);
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/public/orders`, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": "checkout-idempotency-001" },
      body: JSON.stringify({
        customerName: "Test Customer", cellphone: "09171234567", fulfilmentNote: "Pick up at store",
        items: [{ menuItemId: publicMenuItemId, quantity: 2, unitPrice: 0, total: 0 }],
        ...body
      })
    });
    return { status: response.status, body: await response.json() };
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

test("Public checkout uses database prices and creates an unpaid order", async () => {
  const s = setupPublicCheckout(), r = await submitPublicOrder(s.app);
  assert.equal(r.status, 201);
  assert.equal(r.body.order.total, "100.00");
  assert.equal(r.body.order.payment_status, "unpaid");
  const insert = s.calls.find(x => x.sql.startsWith("insert into customer_orders("));
  assert.equal(insert.params[4], "100.00");
  const line = s.calls.find(x => x.sql.startsWith("insert into customer_order_items("));
  assert.equal(line.params[4], "50.00");
  assert.equal(line.params[5], "100.00");
  assert.equal(s.calls.filter(x => x.sql === "commit").length, 1);
  assert.equal(s.released(), true);
});

test("Public checkout returns existing order for a repeated idempotency key", async () => {
  const s = setupPublicCheckout({ existingOrder: true }), r = await submitPublicOrder(s.app);
  assert.equal(r.status, 200);
  assert.equal(r.body.duplicate, true);
  assert.equal(r.body.order.payment_status, "unpaid");
  assert.equal(s.calls.some(x => x.sql.startsWith("insert into customer_orders(")), false);
  assert.equal(s.calls.filter(x => x.sql === "commit").length, 1);
  assert.equal(s.released(), true);
});

test("Public checkout rejects reuse of a key for a different customer", async () => {
  const s = setupPublicCheckout({ existingOrder: true }), r = await submitPublicOrder(s.app, { customerName: "Different Customer" });
  assert.equal(r.status, 409);
  assert.equal(s.calls.filter(x => x.sql === "rollback").length, 1);
  assert.equal(s.calls.some(x => x.sql.startsWith("insert into customer_orders(")), false);
  assert.equal(s.released(), true);
});
test("Public checkout rejects unavailable menu items without creating an order", async () => {
  const s = setupPublicCheckout({ menuCount: 0 }), r = await submitPublicOrder(s.app);
  assert.equal(r.status, 409);
  assert.equal(s.calls.filter(x => x.sql === "rollback").length, 1);
  assert.equal(s.calls.some(x => x.sql.startsWith("insert into customer_orders(")), false);
  assert.equal(s.released(), true);
});

test("Public checkout item insert failure rolls back the order header", async () => {
  const s = setupPublicCheckout({ failAt: "insert into customer_order_items(" }), r = await submitPublicOrder(s.app);
  assert.equal(r.status, 500);
  assert.equal(s.calls.filter(x => x.sql === "rollback").length, 1);
  assert.equal(s.calls.filter(x => x.sql === "commit").length, 0);
  assert.ok(s.calls.some(x => x.sql.startsWith("insert into customer_orders(")));
  assert.equal(s.released(), true);
});


test("Public checkout resolves an idempotency insert conflict without duplicate items", async () => {
  const s = setupPublicCheckout({ conflictInsert: true }), r = await submitPublicOrder(s.app);
  assert.equal(r.status, 200);
  assert.equal(r.body.duplicate, true);
  assert.equal(r.body.order.order_no, "ORD-EXISTING");
  assert.equal(s.calls.filter(x => x.sql.startsWith("insert into customer_orders(")).length, 1);
  assert.equal(s.calls.some(x => x.sql.startsWith("insert into customer_order_items(")), false);
  assert.equal(s.calls.filter(x => x.sql === "commit").length, 1);
  assert.equal(s.released(), true);
});

test("Public checkout rejects combined duplicate-item quantity above 99 before database access", async () => {
  const s = setupPublicCheckout(), r = await submitPublicOrder(s.app, { items: [
    { menuItemId: publicMenuItemId, quantity: 60 },
    { menuItemId: publicMenuItemId, quantity: 40 }
  ] });
  assert.equal(r.status, 400);
  assert.equal(s.calls.length, 0);
  assert.equal(s.released(), false);
});

test("Public checkout ignores client payment overrides and does not expose customer contact details", async () => {
  const s = setupPublicCheckout(), r = await submitPublicOrder(s.app, {
    status: "completed", payment_status: "verified_paid", paid: true
  });
  assert.equal(r.status, 201);
  assert.equal(r.body.order.payment_status, "unpaid");
  assert.equal(r.body.order.status, "pending");
  assert.equal(Object.hasOwn(r.body.order, "customer_name"), false);
  assert.equal(Object.hasOwn(r.body.order, "cellphone"), false);
  assert.equal(Object.hasOwn(r.body.order, "fulfilment_note"), false);
  const insert = s.calls.find(x => x.sql.startsWith("insert into customer_orders("));
  assert.equal(insert.params.includes("completed"), false);
  assert.equal(insert.params.includes("verified_paid"), false);
  assert.equal(insert.params.includes(true), false);
});

test("Public checkout rejects malformed customer details before database access", async () => {
  const s = setupPublicCheckout(), r = await submitPublicOrder(s.app, { cellphone: "bad-number" });
  assert.equal(r.status, 400);
  assert.equal(s.calls.length, 0);
  assert.equal(s.released(), false);
});
