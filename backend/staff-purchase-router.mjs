import express from "express";
import { requireStaffSession } from "./staff-auth-router.mjs";

const clean = value => String(value ?? "").trim();
const positive = value => Number.isFinite(Number(value)) && Number(value) > 0;
const nonNegative = value => Number.isFinite(Number(value)) && Number(value) >= 0;
const round3 = value => Math.round(Number(value) * 1000) / 1000;
const round2 = value => Math.round(Number(value) * 100) / 100;

export function createStaffPurchaseRouter({ pool, requireAdmin }) {
  if (!pool || typeof requireAdmin !== "function") {
    throw new Error("Trusted pool and requireAdmin middleware are required.");
  }
  const router = express.Router();
  const requireStaff = requireStaffSession(pool);

  async function audit(client, actorId, action, entityType, entityId, beforeData, afterData, reason = null) {
    await client.query(
      "insert into public.purchase_workflow_audit(actor_id,action,entity_type,entity_id,before_data,after_data,reason) values($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7)",
      [String(actorId), action, entityType, entityId, beforeData == null ? null : JSON.stringify(beforeData), afterData == null ? null : JSON.stringify(afterData), reason]
    );
  }

  router.get("/staff/master-items", requireStaff, async (req, res, next) => {
    try {
      const q = await pool.query(
        "select id,name,variant_label,unit from public.inventory_items order by name asc"
      );
      res.json({ items: q.rows });
    } catch (error) { next(error); }
  });

  router.post("/staff/purchase-orders", requireStaff, async (req, res, next) => {
    const key = clean(req.body?.idempotencyKey);
    const remarks = clean(req.body?.remarks).slice(0, 2000);
    const input = Array.isArray(req.body?.items) ? req.body.items : [];
    if (key.length < 12 || key.length > 160 || input.length < 1 || input.length > 200) {
      return res.status(400).json({ error: "Valid idempotencyKey and 1–200 order lines are required." });
    }
    const merged = new Map();
    for (const row of input) {
      const quantity = Number(row?.quantity);
      if (!positive(quantity) || quantity > 1000000) return res.status(400).json({ error: "Every quantity must be greater than zero." });
      if (row?.masterItemId) {
        const k = "master:" + clean(row.masterItemId);
        const old = merged.get(k);
        if (old) old.quantity = round3(old.quantity + quantity);
        else merged.set(k, { type: "master", masterItemId: clean(row.masterItemId), quantity: round3(quantity) });
      } else {
        const name = clean(row?.name).replace(/\s+/g, " ");
        const unit = clean(row?.unit);
        if (name.length < 1 || name.length > 160 || unit.length < 1 || unit.length > 40) {
          return res.status(400).json({ error: "New item requests require item name and unit." });
        }
        const k = "new:" + name.toLocaleLowerCase() + ":" + unit.toLocaleLowerCase();
        const old = merged.get(k);
        if (old) old.quantity = round3(old.quantity + quantity);
        else merged.set(k, { type: "new", name, unit, quantity: round3(quantity) });
      }
    }

    const client = await pool.connect();
    try {
      await client.query("begin");
      const inserted = await client.query(
        "insert into public.staff_purchase_orders(staff_id,status,remarks,idempotency_key,submitted_at) values($1,'pending_admin',$2,$3,now()) on conflict(staff_id,idempotency_key) do nothing returning id,order_no,status,created_at",
        [req.staff.id, remarks, key]
      );
      if (!inserted.rowCount) {
        const existing = await client.query(
          "select id,order_no,status,created_at from public.staff_purchase_orders where staff_id=$1 and idempotency_key=$2",
          [req.staff.id, key]
        );
        await client.query("commit");
        return res.status(200).json({ order: existing.rows[0], duplicateSubmission: true });
      }
      const order = inserted.rows[0];
      for (const row of merged.values()) {
        if (row.type === "master") {
          const item = await client.query(
            "select id,name,variant_label,unit,cost_price from public.inventory_items where id=$1 for share",
            [row.masterItemId]
          );
          if (!item.rowCount) throw Object.assign(new Error("A selected Master List item no longer exists."), { status: 400 });
          const s = item.rows[0];
          await client.query(
            "insert into public.staff_purchase_order_items(order_id,master_item_id,item_name_snapshot,variant_snapshot,unit_snapshot,requested_quantity,master_price_snapshot,is_new_item_request) values($1,$2,$3,$4,$5,$6,$7,false)",
            [order.id, s.id, s.name, s.variant_label || "Standard", s.unit || "pcs", row.quantity, s.cost_price]
          );
        } else {
          await client.query(
            "insert into public.staff_purchase_order_items(order_id,item_name_snapshot,variant_snapshot,unit_snapshot,requested_quantity,is_new_item_request) values($1,$2,'Standard',$3,$4,true)",
            [order.id, row.name, row.unit, row.quantity]
          );
        }
      }
      await audit(client, req.staff.id, "submit_order", "staff_purchase_order", order.id, null, { orderNo: order.order_no, lineCount: merged.size });
      await client.query("commit");
      res.status(201).json({ order });
    } catch (error) {
      await client.query("rollback");
      if (error.status) return res.status(error.status).json({ error: error.message });
      next(error);
    } finally { client.release(); }
  });

  router.get("/staff/purchase-orders", requireStaff, async (req, res, next) => {
    try {
      const q = await pool.query(
        "select o.id,o.order_no,o.status,o.remarks,o.submitted_at,o.created_at,o.rejection_reason, coalesce(jsonb_agg(jsonb_build_object('id',i.id,'name',i.item_name_snapshot,'variant',i.variant_snapshot,'unit',i.unit_snapshot,'quantity',i.requested_quantity,'isNewItemRequest',i.is_new_item_request,'masterPriceSnapshot',i.master_price_snapshot) order by i.created_at) filter(where i.id is not null),'[]'::jsonb) as items from public.staff_purchase_orders o left join public.staff_purchase_order_items i on i.order_id=o.id where o.staff_id=$1 group by o.id order by o.created_at desc",
        [req.staff.id]
      );
      res.json({ orders: q.rows });
    } catch (error) { next(error); }
  });

  router.get("/admin/purchase-orders", requireAdmin, async (req, res, next) => {
    try {
      const status = clean(req.query.status).toLowerCase();
      const allowed = ["pending_admin","accepted","rejected","purchase_draft","partially_received","received"];
      if (status && !allowed.includes(status)) return res.status(400).json({ error: "Invalid status filter." });
      const q = await pool.query(
        "select o.id,o.order_no,o.status,o.branch_id,o.remarks,o.submitted_at,o.reviewed_at,o.reviewed_by,o.rejection_reason,o.created_at,s.registered_name as staff_name,coalesce(jsonb_agg(jsonb_build_object('id',i.id,'masterItemId',i.master_item_id,'name',i.item_name_snapshot,'variant',i.variant_snapshot,'unit',i.unit_snapshot,'requestedQuantity',i.requested_quantity,'approvedQuantity',i.approved_quantity,'masterPriceSnapshot',i.master_price_snapshot,'isNewItemRequest',i.is_new_item_request) order by i.created_at) filter(where i.id is not null),'[]'::jsonb) as items from public.staff_purchase_orders o join public.staff_accounts s on s.id=o.staff_id left join public.staff_purchase_order_items i on i.order_id=o.id where ($1='' or o.status=$1) group by o.id,s.registered_name order by o.created_at desc limit 300",
        [status]
      );
      res.json({ orders: q.rows });
    } catch (error) { next(error); }
  });

  router.get("/admin/purchase-orders/:orderId", requireAdmin, async (req, res, next) => {
    try {
      const q = await pool.query(
        "select o.*,s.registered_name as staff_name,coalesce(jsonb_agg(jsonb_build_object('id',i.id,'masterItemId',i.master_item_id,'name',i.item_name_snapshot,'variant',i.variant_snapshot,'unit',i.unit_snapshot,'requestedQuantity',i.requested_quantity,'approvedQuantity',i.approved_quantity,'masterPriceSnapshot',i.master_price_snapshot,'isNewItemRequest',i.is_new_item_request) order by i.created_at) filter(where i.id is not null),'[]'::jsonb) as items from public.staff_purchase_orders o join public.staff_accounts s on s.id=o.staff_id left join public.staff_purchase_order_items i on i.order_id=o.id where o.id=$1 group by o.id,s.registered_name",
        [req.params.orderId]
      );
      if (!q.rowCount) return res.status(404).json({ error: "Purchase order not found." });
      res.json({ order: q.rows[0] });
    } catch (error) { next(error); }
  });

  async function reviewOrder(req, res, next, status) {
    const reason = clean(req.body?.reason).slice(0, 1000);
    if (status === "rejected" && !reason) return res.status(400).json({ error: "A rejection reason is required." });
    const client = await pool.connect();
    try {
      await client.query("begin");
      const q = await client.query("select id,status from public.staff_purchase_orders where id=$1 for update", [req.params.orderId]);
      if (!q.rowCount) { await client.query("rollback"); return res.status(404).json({ error: "Purchase order not found." }); }
      if (q.rows[0].status !== "pending_admin") { await client.query("rollback"); return res.status(409).json({ error: "Only pending orders can be reviewed." }); }
      const before = q.rows[0];
      const updated = await client.query(
        "update public.staff_purchase_orders set status=$2,reviewed_by=$3,reviewed_at=now(),rejection_reason=$4,updated_at=now() where id=$1 returning id,order_no,status,reviewed_at,rejection_reason",
        [before.id, status, String(req.auth.userId), status === "rejected" ? reason : null]
      );
      await audit(client, req.auth.userId, status === "accepted" ? "accept_order" : "reject_order", "staff_purchase_order", before.id, before, updated.rows[0], reason || null);
      await client.query("commit");
      res.json({ order: updated.rows[0] });
    } catch (error) { await client.query("rollback"); next(error); } finally { client.release(); }
  }
  router.post("/admin/purchase-orders/:orderId/accept", requireAdmin, (req, res, next) => reviewOrder(req, res, next, "accepted"));
  router.post("/admin/purchase-orders/:orderId/reject", requireAdmin, (req, res, next) => reviewOrder(req, res, next, "rejected"));

  router.post("/admin/purchase-orders/:orderId/purchase", requireAdmin, async (req, res, next) => {
    const client = await pool.connect();
    try {
      await client.query("begin");
      const q = await client.query("select id,status from public.staff_purchase_orders where id=$1 for update", [req.params.orderId]);
      if (!q.rowCount) { await client.query("rollback"); return res.status(404).json({ error: "Purchase order not found." }); }
      if (!["accepted","purchase_draft","partially_received"].includes(q.rows[0].status)) {
        await client.query("rollback"); return res.status(409).json({ error: "Only accepted orders can enter purchase recording." });
      }
      const p = await client.query(
        "insert into public.staff_purchases(order_id,status,recorded_by,supplier_name,receipt_reference,notes) values($1,'draft',$2,$3,$4,$5) on conflict(order_id) do update set updated_at=now(),supplier_name=coalesce(excluded.supplier_name,public.staff_purchases.supplier_name),receipt_reference=coalesce(excluded.receipt_reference,public.staff_purchases.receipt_reference),notes=coalesce(excluded.notes,public.staff_purchases.notes) returning id,order_id,status",
        [q.rows[0].id, String(req.auth.userId), clean(req.body?.supplierName).slice(0,160)||null, clean(req.body?.receiptReference).slice(0,160)||null, clean(req.body?.notes).slice(0,2000)||null]
      );
      const items = await client.query("select * from public.staff_purchase_order_items where order_id=$1 order by created_at", [q.rows[0].id]);
      for (const item of items.rows) {
        await client.query(
          "insert into public.staff_purchase_items(purchase_id,order_item_id,item_name_snapshot,variant_snapshot,unit_snapshot,actual_received_quantity,actual_unit_price,inventory_action,target_inventory_item_id) values($1,$2,$3,$4,$5,0,0,'purchase_only',null) on conflict(purchase_id,order_item_id) do nothing",
          [p.rows[0].id, item.id, item.item_name_snapshot, item.variant_snapshot, item.unit_snapshot]
        );
      }
      if (q.rows[0].status === "accepted") await client.query("update public.staff_purchase_orders set status='purchase_draft',updated_at=now() where id=$1", [q.rows[0].id]);
      await audit(client, req.auth.userId, "create_purchase_draft", "staff_purchase_order", q.rows[0].id, null, { purchaseId: p.rows[0].id });
      await client.query("commit");
      res.status(201).json({ purchase: p.rows[0], items: items.rows });
    } catch (error) { await client.query("rollback"); next(error); } finally { client.release(); }
  });

  router.post("/admin/purchases/:purchaseId/receive", requireAdmin, async (req, res, next) => {
    const input = Array.isArray(req.body?.lines) ? req.body.lines : [];
    const idempotencyKey = clean(req.body?.idempotencyKey);
    if (idempotencyKey.length < 12 || idempotencyKey.length > 160) return res.status(400).json({ error: "A valid receipt idempotencyKey is required." });
    if (!input.length || input.length > 200) return res.status(400).json({ error: "1–200 receipt lines are required." });
    const client = await pool.connect();
    try {
      await client.query("begin");
      const purchaseQ = await client.query(
        "select p.*,o.status as order_status,o.id as parent_order_id from public.staff_purchases p join public.staff_purchase_orders o on o.id=p.order_id where p.id=$1 for update of p,o",
        [req.params.purchaseId]
      );
      if (!purchaseQ.rowCount) { await client.query("rollback"); return res.status(404).json({ error: "Purchase record not found." }); }
      const purchase = purchaseQ.rows[0];
      const batch = await client.query(
        "insert into public.purchase_receipt_batches(purchase_id,idempotency_key,created_by) values($1,$2,$3) on conflict(purchase_id,idempotency_key) do nothing returning id",
        [purchase.id, idempotencyKey, String(req.auth.userId)]
      );
      if (!batch.rowCount) {
        await client.query("commit");
        return res.status(200).json({ ok: true, duplicateSubmission: true, purchaseId: purchase.id, status: purchase.status });
      }
      if (!["accepted","purchase_draft","partially_received"].includes(purchase.order_status)) {
        await client.query("rollback"); return res.status(409).json({ error: "Order is not eligible for receiving." });
      }
      const seen = new Set();
      let receiptTotal = 0;
      for (const line of input) {
        const orderItemId = clean(line?.orderItemId);
        const received = Number(line?.receivedQuantity);
        const price = Number(line?.unitPrice);
        const action = clean(line?.inventoryAction);
        if (!orderItemId || seen.has(orderItemId) || !nonNegative(received) || !nonNegative(price) || !["purchase_only","add_existing","create_new"].includes(action)) {
          throw Object.assign(new Error("Invalid or duplicate receipt line."), { status: 400 });
        }
        seen.add(orderItemId);
        const oi = await client.query(
          "select i.*,pi.actual_received_quantity,pi.inventory_action as previous_action,pi.target_inventory_item_id as previous_target from public.staff_purchase_order_items i join public.staff_purchase_items pi on pi.order_item_id=i.id and pi.purchase_id=$2 where i.id=$1 and i.order_id=$3 for update of i,pi",
          [orderItemId, purchase.id, purchase.order_id]
        );
        if (!oi.rowCount) throw Object.assign(new Error("Receipt line does not belong to this purchase."), { status: 400 });
        const item = oi.rows[0];
        const allowedQuantity = Number(item.approved_quantity ?? item.requested_quantity);
        const remainingQuantity = Math.max(0, allowedQuantity - Number(item.actual_received_quantity || 0));
        if (received > remainingQuantity + 0.0005) {
          throw Object.assign(new Error("Received quantity exceeds the remaining approved/requested quantity."), { status: 400 });
        }
        if (received === 0) continue;
        let targetId = null;
        let storedAction = action;
        if (action === "add_existing") {
          targetId = clean(line?.targetInventoryItemId) || item.master_item_id || item.previous_target;
          if (!targetId) throw Object.assign(new Error("Choose an existing Master List item."), { status: 400 });
          const stock = await client.query("select id,quantity,unit from public.inventory_items where id=$1 for update", [targetId]);
          if (!stock.rowCount) throw Object.assign(new Error("Selected Master List item was not found."), { status: 400 });
          await client.query(
            "update public.inventory_items set quantity=coalesce(quantity,0)+$2,cost_price=$3,updated_at=now() where id=$1",
            [targetId, round3(received), round2(price)]
          );
          await client.query(
            "insert into public.inventory_movements(inventory_item_id,movement_type,quantity_delta,unit_snapshot,source_type,source_id,actor_id,reason) values($1,'purchase_received',$2,$3,'staff_purchase',$4,$5,'Confirmed staff purchase receipt')",
            [targetId, round3(received), item.unit_snapshot, purchase.id, String(req.auth.userId)]
          );
        } else if (action === "create_new") {
          if (!item.is_new_item_request) throw Object.assign(new Error("Only a new-item request can create a new Master List item."), { status: 400 });
          if (item.previous_target) {
            targetId = item.previous_target;
            const existingNew = await client.query("select id from public.inventory_items where id=$1 for update", [targetId]);
            if (!existingNew.rowCount) throw Object.assign(new Error("Previously created Master List item was not found."), { status: 409 });
            await client.query(
              "update public.inventory_items set quantity=coalesce(quantity,0)+$2,cost_price=$3,updated_at=now() where id=$1",
              [targetId, round3(received), round2(price)]
            );
            storedAction = "add_existing";
          } else {
            const created = await client.query(
              "insert into public.inventory_items(name,variant_label,unit,quantity,cost_price) values($1,$2,$3,$4,$5) returning id",
              [item.item_name_snapshot, item.variant_snapshot || "Standard", item.unit_snapshot, round3(received), round2(price)]
            );
            targetId = created.rows[0].id;
            storedAction = "add_existing";
          }
          await client.query(
            "insert into public.inventory_movements(inventory_item_id,movement_type,quantity_delta,unit_snapshot,source_type,source_id,actor_id,reason) values($1,'purchase_received',$2,$3,'staff_purchase',$4,$5,'New Master List item receipt')",
            [targetId, round3(received), item.unit_snapshot, purchase.id, String(req.auth.userId)]
          );
        } else {
          storedAction = "purchase_only";
        }
        const cumulative = round3(Number(item.actual_received_quantity || 0) + received);
        await client.query(
          "update public.staff_purchase_items set actual_received_quantity=$3,actual_unit_price=$4,inventory_action=$5,target_inventory_item_id=$6,received_at=now(),updated_at=now() where purchase_id=$1 and order_item_id=$2",
          [purchase.id, orderItemId, cumulative, round2(price), storedAction, targetId]
        );
        receiptTotal += received * price;
        await audit(client, req.auth.userId, "receive_purchase_line", "staff_purchase_order_item", orderItemId, { previousReceived: item.actual_received_quantity }, { receiptQuantity: received, cumulativeReceived: cumulative, unitPrice: price, inventoryAction: action, targetInventoryItemId: targetId });
      }
      const completion = await client.query(
        "select count(*)::int as total,count(*) filter(where pi.actual_received_quantity >= coalesce(i.approved_quantity,i.requested_quantity))::int as completed from public.staff_purchase_order_items i join public.staff_purchase_items pi on pi.order_item_id=i.id and pi.purchase_id=$1 where i.order_id=$2",
        [purchase.id, purchase.order_id]
      );
      const complete = completion.rows[0].total > 0 && completion.rows[0].total === completion.rows[0].completed;
      const newStatus = complete ? "received" : "partially_received";
      await client.query("update public.staff_purchases set status=$2,received_at=now(),updated_at=now() where id=$1", [purchase.id, newStatus]);
      await client.query("update public.staff_purchase_orders set status=$2,updated_at=now() where id=$1", [purchase.order_id, newStatus]);
      await audit(client, req.auth.userId, "confirm_receipt", "staff_purchase", purchase.id, { orderStatus: purchase.order_status }, { status: newStatus, receiptTotal: round2(receiptTotal) });
      await client.query("commit");
      res.json({ ok: true, purchaseId: purchase.id, status: newStatus, receiptTotal: round2(receiptTotal), complete });
    } catch (error) {
      await client.query("rollback");
      if (error.status) return res.status(error.status).json({ error: error.message });
      next(error);
    } finally { client.release(); }
  });

  router.get("/admin/purchases/:purchaseId/audit", requireAdmin, async (req, res, next) => {
    try {
      const q = await pool.query(
        "select * from public.purchase_workflow_audit where (entity_type='staff_purchase' and entity_id=$1) or (entity_type='staff_purchase_order' and entity_id=(select order_id from public.staff_purchases where id=$1)) order by created_at asc",
        [req.params.purchaseId]
      );
      res.json({ events: q.rows });
    } catch (error) { next(error); }
  });

  return router;
}
