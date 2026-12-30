import express from "express";
import crypto from "node:crypto";
import { requireStaffSession } from "./staff-auth-router.mjs";
import { calculateInventoryMovement } from "./inventory-ledger.mjs";

const money = n => Number.isFinite(Number(n)) && Number(n) >= 0;
const qty = n => Number.isFinite(Number(n)) && Number(n) > 0;
const clean = v => String(v ?? "").trim();
const makeNo = prefix => prefix + "-" + new Date().toISOString().replace(/[-:.TZ]/g,"").slice(0,14) + "-" + crypto.randomBytes(3).toString("hex").toUpperCase();

export function createBusinessRouter({ pool, authenticate, requireAdmin, requireOwner }) {
  const r = express.Router();


  // Staff POS: prices are loaded from the server, and each sale is committed atomically.
  r.post("/staff/pos/sales", requireStaffSession(pool), async(req,res,next)=>{
    const lines=Array.isArray(req.body?.items)?req.body.items:[];
    const cash=Number(req.body?.cashReceived);
    const key=clean(req.get("idempotency-key"));
    if(!key||key.length<12||key.length>160||!lines.length||lines.length>80||!money(cash))
      return res.status(400).json({error:"Valid cart, cash received and idempotency key are required."});
    const merged=new Map();
    for(const line of lines){
      const id=clean(line?.menuItemId), n=Number(line?.quantity);
      if(!/^[0-9a-f-]{36}$/i.test(id)||!Number.isInteger(n)||n<1||n>999)
        return res.status(400).json({error:"Invalid POS cart item."});
      merged.set(id,(merged.get(id)||0)+n);
    }
    const db=await pool.connect();
    try{
      await db.query("begin");
      const existing=await db.query("select id,transaction_no,cashier_staff_id,total,cash_received,change_due,status,created_at from sales where idempotency_key=$1 for update",[key]);
      if(existing.rowCount){if(String(existing.rows[0].cashier_staff_id)!==String(req.staff.id)){await db.query("rollback");return res.status(409).json({error:"Idempotency key is already used by another cashier."});}await db.query("commit");return res.json({sale:existing.rows[0],duplicate:true});}
      const ids=[...merged.keys()];
      const menu=await db.query("select id,name,selling_price from menu_items where id=any($1::uuid[]) and available=true for share",[ids]);
      if(menu.rowCount!==ids.length){await db.query("rollback");return res.status(409).json({error:"Menu item unavailable. Refresh POS menu."});}
      const byId=new Map(menu.rows.map(x=>[x.id,x]));
      const items=[...merged].map(([id,n])=>({item:byId.get(id),quantity:n}));
      const total=items.reduce((sum,x)=>sum+Number(x.item.selling_price)*x.quantity,0);
      if(cash+0.00001<total){await db.query("rollback");return res.status(400).json({error:"Cash received is below the sale total.",total});}
      const transactionNo=makeNo("POS");
      const sale=await db.query(`insert into sales(transaction_no,cashier_staff_id,idempotency_key,status,total,cash_received,change_due)
        values($1,$2,$3,'confirmed',$4,$5,$6)
        on conflict (idempotency_key) where idempotency_key is not null do nothing
        returning id,transaction_no,status,total,cash_received,change_due,created_at`,
        [transactionNo,req.staff.id,key,total.toFixed(2),cash.toFixed(2),(cash-total).toFixed(2)]);
      if(!sale.rowCount){
        const duplicate=await db.query("select id,transaction_no,total,cash_received,change_due,status,created_at from sales where idempotency_key=$1",[key]);
        if(!duplicate.rowCount) throw new Error("POS idempotency conflict could not be resolved.");
        await db.query("commit");
        return res.json({sale:duplicate.rows[0],duplicate:true});
      }
      for(const x of items) await db.query(`insert into sale_items(sale_id,menu_item_id,item_name_snapshot,quantity,unit_price,line_total)
        values($1,$2,$3,$4,$5,$6)`,[sale.rows[0].id,x.item.id,x.item.name,x.quantity,x.item.selling_price,(x.quantity*Number(x.item.selling_price)).toFixed(2)]);
      await db.query("insert into staff_security_events(staff_id,event_type,details) values($1,'pos_sale_recorded',$2::jsonb)",
        [req.staff.id,JSON.stringify({saleId:sale.rows[0].id,transactionNo})]);
      await db.query("commit");
      res.status(201).json({sale:sale.rows[0],items:items.map(x=>({name:x.item.name,quantity:x.quantity,unitPrice:x.item.selling_price,lineTotal:(x.quantity*Number(x.item.selling_price)).toFixed(2)}))});
    }catch(e){await db.query("rollback");next(e);}finally{db.release();}
  });

  r.get("/staff/pos/sales", requireStaffSession(pool), async(req,res,next)=>{
    try{
      const q=await pool.query(`select s.id,s.transaction_no,s.total,s.cash_received,s.change_due,s.status,s.created_at,
        coalesce(json_agg(json_build_object('name',i.item_name_snapshot,'quantity',i.quantity,'unitPrice',i.unit_price,'lineTotal',i.line_total)) filter(where i.id is not null),'[]') items
        from sales s left join sale_items i on i.sale_id=s.id where s.cashier_staff_id=$1
        group by s.id order by s.created_at desc limit 200`,[req.staff.id]);
      res.json({sales:q.rows});
    }catch(e){next(e);}
  });

  // Staff stock requests: pending requests never change on-hand inventory.
  r.get("/staff/stock-requests", requireStaffSession(pool), async(req,res,next)=>{
    try{
      const q=await pool.query(`select sr.id,sr.request_no,sr.status,sr.notes,sr.created_at,sr.reviewed_at,
        coalesce(json_agg(json_build_object('id',ri.id,'inventoryItemId',ri.inventory_item_id,'name',ri.item_name_snapshot,'quantity',ri.quantity,'unit',ri.unit,'acceptedQuantity',(select rr.accepted_quantity from stock_request_reviews rr where rr.request_item_id=ri.id order by rr.reviewed_at desc,rr.id desc limit 1),'transferred',exists(select 1 from stock_request_transfers t where t.request_item_id=ri.id))) filter(where ri.id is not null),'[]') items
        from stock_requests sr left join stock_request_items ri on ri.request_id=sr.id
        where sr.staff_account_id=$1 group by sr.id order by sr.created_at desc limit 100`,[req.staff.id]);
      res.json({requests:q.rows});
    }catch(e){next(e);}
  });

  r.post("/staff/stock-requests", requireStaffSession(pool), async(req,res,next)=>{
    const lines=Array.isArray(req.body?.items)?req.body.items:[];
    const notes=clean(req.body?.notes);
    const clientRequestId=clean(req.body?.clientRequestId);
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clientRequestId))
      return res.status(400).json({error:"A valid clientRequestId is required for safe request sync."});
    if(!lines.length||lines.length>80||notes.length>500)return res.status(400).json({error:"Add at least one item and keep notes within 500 characters."});
    const merged=new Map();
    for(const line of lines){
      const id=clean(line?.inventoryItemId),amount=Number(line?.quantity);
      if(!/^[0-9a-f-]{36}$/i.test(id)||!qty(amount)||amount>100000)return res.status(400).json({error:"Invalid stock request item or quantity."});
      merged.set(id,(merged.get(id)||0)+amount);
    }
    const db=await pool.connect();
    try{
      await db.query("begin");
      const request=await db.query(`insert into stock_requests(staff_account_id,client_request_id,status,notes)
        values($1,$2,'pending',$3)
        on conflict (staff_account_id,client_request_id)
        where staff_account_id is not null and client_request_id is not null
        do nothing returning id,request_no,status,created_at`,[req.staff.id,clientRequestId,notes||null]);
      if(!request.rowCount){
        const prior=await db.query("select id,request_no,status,created_at from stock_requests where staff_account_id=$1 and client_request_id=$2",[req.staff.id,clientRequestId]);
        if(!prior.rowCount)throw new Error("Idempotent stock request could not be resolved.");
        await db.query("commit");
        return res.json({request:prior.rows[0],duplicate:true,message:"This stock request was already received. Inventory has not been changed."});
      }
      const ids=[...merged.keys()];
      const items=await db.query("select id,name,unit from inventory_items where id=any($1::uuid[]) order by id for share",[ids]);
      if(items.rowCount!==ids.length){await db.query("rollback");return res.status(409).json({error:"One or more inventory items no longer exist. Refresh and try again."});}
      const byId=new Map(items.rows.map(x=>[x.id,x]));
      for(const [id,amount] of merged){
        const item=byId.get(id);
        await db.query("insert into stock_request_items(request_id,inventory_item_id,item_name_snapshot,quantity,unit) values($1,$2,$3,$4,$5)",[request.rows[0].id,id,item.name,amount,item.unit||"unit"]);
      }
      await db.query("commit");
      res.status(201).json({request:request.rows[0],duplicate:false,message:"Request submitted. Inventory has not been changed."});
    }catch(e){await db.query("rollback");next(e);}finally{db.release();}
  });

  r.get("/admin/stock-requests", requireAdmin, async(_req,res,next)=>{
    try{
      const q=await pool.query(`select sr.id,sr.request_no,sr.status,sr.notes,sr.created_at,sr.reviewed_at,
        sa.registered_name staff_name,
        coalesce(json_agg(json_build_object('id',ri.id,'inventoryItemId',ri.inventory_item_id,'name',ri.item_name_snapshot,'quantity',ri.quantity,'unit',ri.unit)) filter(where ri.id is not null),'[]') items
        from stock_requests sr left join staff_accounts sa on sa.id=sr.staff_account_id
        left join stock_request_items ri on ri.request_id=sr.id
        group by sr.id,sa.registered_name order by sr.created_at desc limit 250`);
      res.json({requests:q.rows});
    }catch(e){next(e);}
  });

  // Admin review records accepted quantities only. It never changes Main Inventory.
  r.post("/admin/stock-requests/:id/review", requireAdmin, async(req,res,next)=>{
    const lines=Array.isArray(req.body?.items)?req.body.items:[];
    const decision=clean(req.body?.decision);
    if(!["review","reject"].includes(decision)||!lines.length||lines.length>80)
      return res.status(400).json({error:"Submit item-by-item review details and choose review or reject."});
    const normalized=[];
    for(const line of lines){
      const itemId=clean(line?.requestItemId),accepted=Number(line?.acceptedQuantity),reason=clean(line?.reason);
      if(!/^[0-9a-f-]{36}$/i.test(itemId)||!Number.isFinite(accepted)||accepted<0||accepted>100000||reason.length>300)
        return res.status(400).json({error:"Each reviewed item needs a valid ID, accepted quantity and reason up to 300 characters."});
      normalized.push({itemId,accepted,reason});
    }
    if(new Set(normalized.map(x=>x.itemId)).size!==normalized.length)
      return res.status(400).json({error:"Duplicate request items are not allowed."});
    const db=await pool.connect();
    try{
      await db.query("begin");
      const request=await db.query("select id,status from stock_requests where id=$1 for update",[req.params.id]);
      if(!request.rowCount){await db.query("rollback");return res.status(404).json({error:"Stock request not found."});}
      if(request.rows[0].status!=="pending"){await db.query("rollback");return res.status(409).json({error:"This request has already been reviewed."});}
      const original=await db.query("select id,quantity from stock_request_items where request_id=$1 order by id for update",[req.params.id]);
      if(original.rowCount!==normalized.length||original.rows.some(x=>!normalized.some(y=>y.itemId===x.id)))
        {await db.query("rollback");return res.status(400).json({error:"Review must include every original request item exactly once."});}
      for(const line of normalized){
        const source=original.rows.find(x=>x.id===line.itemId);
        if(line.accepted>Number(source.quantity)){await db.query("rollback");return res.status(400).json({error:"Accepted quantity cannot exceed the original requested quantity."});}
        await db.query("insert into stock_request_reviews(request_item_id,accepted_quantity,reason,reviewed_by) values($1,$2,$3,$4)",[line.itemId,line.accepted,line.reason||null,req.auth.userId]);
      }
      const status=decision==="reject"?"rejected":"approved";
      await db.query("update stock_requests set status=$2,reviewed_by=$3,reviewed_at=now() where id=$1",[req.params.id,status,req.auth.userId]);
      await db.query("insert into activity_logs(actor_id,action,entity_type,entity_id,after_data,reason) values($1,'staff_stock_request_reviewed','stock_request',$2,$3::jsonb,$4)",
        [req.auth.userId,req.params.id,JSON.stringify({decision,items:normalized}),decision==="reject"?"Request rejected":"Item quantities reviewed; inventory not changed"]);
      await db.query("commit");
      res.json({ok:true,status,inventoryChanged:false,message:"Review saved. Main Inventory has not been changed."});
    }catch(e){await db.query("rollback");next(e);}finally{db.release();}
  });

  // Explicit transfer is a separate Admin action and can run only once per request.
  r.post("/admin/stock-requests/:id/transfer", requireAdmin, async(req,res,next)=>{
    const reason=clean(req.body?.reason);
    if(reason.length>300)return res.status(400).json({error:"Transfer reason must be 300 characters or fewer."});
    const db=await pool.connect();
    try{
      await db.query("begin");
      const request=await db.query("select id,status,staff_account_id from stock_requests where id=$1 for update",[req.params.id]);
      if(!request.rowCount){await db.query("rollback");return res.status(404).json({error:"Stock request not found."});}
      if(request.rows[0].status!=="approved"){await db.query("rollback");return res.status(409).json({error:"Only reviewed and approved requests can be transferred."});}
      const items=await db.query(`select ri.id request_item_id,ri.inventory_item_id,ri.item_name_snapshot,ri.unit,
          latest.accepted_quantity,ii.quantity on_hand,ii.unit current_unit,
          exists(select 1 from stock_request_transfers t where t.request_item_id=ri.id) transferred
        from stock_request_items ri
        join inventory_items ii on ii.id=ri.inventory_item_id
        join lateral (select accepted_quantity from stock_request_reviews rr where rr.request_item_id=ri.id order by rr.reviewed_at desc,rr.id desc limit 1) latest on true
        where ri.request_id=$1 order by ri.inventory_item_id for update of ii`,[req.params.id]);
      if(!items.rowCount){await db.query("rollback");return res.status(409).json({error:"No reviewed items found."});}
      const positive=items.rows.filter(x=>Number(x.accepted_quantity)>0);
      if(!positive.length){await db.query("rollback");return res.status(409).json({error:"No accepted stock quantity is available to transfer."});}
      if(positive.some(x=>x.transferred)){await db.query("rollback");return res.status(409).json({error:"This request has already been transferred."});}
      const insufficient=positive.find(x=>Number(x.on_hand||0)<Number(x.accepted_quantity));
      if(insufficient){await db.query("rollback");return res.status(409).json({error:"Insufficient stock for "+insufficient.item_name_snapshot+". No inventory was changed."});}
      for(const item of positive){
        const amount=Number(item.accepted_quantity),current=Number(item.on_hand||0),after=current-amount;
        await db.query("update inventory_items set quantity=$2,updated_by=$3,updated_at=now() where id=$1",[item.inventory_item_id,after,req.auth.userId]);
        await db.query("insert into stock_request_transfers(request_id,request_item_id,inventory_item_id,transferred_quantity,transferred_by) values($1,$2,$3,$4,$5)",[req.params.id,item.request_item_id,item.inventory_item_id,amount,req.auth.userId]);
        await db.query("insert into inventory_movements(inventory_item_id,movement_type,quantity_delta,unit_snapshot,source_type,source_id,reason,actor_id) values($1,'staff_transfer',$2 * -1,$3,'stock_request',$4,$5,$6::text)",[item.inventory_item_id,amount,item.current_unit||item.unit,req.params.id,reason||"Explicit Admin staff stock transfer",req.auth.userId]);
        await db.query("insert into activity_logs(actor_id,action,entity_type,entity_id,after_data,reason) values($1,'staff_stock_request_issued','inventory_item',$2,$3::jsonb,$4)",[req.auth.userId,item.inventory_item_id,JSON.stringify({requestId:req.params.id,requestItemId:item.request_item_id,quantityBefore:current,quantityAfter:after,quantityIssued:amount,staffAccountId:request.rows[0].staff_account_id}),reason||"Explicit Admin staff stock transfer"]);
      }
      await db.query("commit");
      res.json({ok:true,status:"issued",inventoryChanged:positive.length>0,itemsTransferred:positive.length});
    }catch(e){await db.query("rollback");next(e);}finally{db.release();}
  });

  // Public, read-only menu. Never returns internal cost or inventory data.
  r.get("/public/menu", async (_req,res,next) => {
    try {
      const q=await pool.query(`select m.id,m.name,m.description,m.photo_url,m.selling_price,m.available,c.name category
        from menu_items m left join categories c on c.id=m.category_id
        where m.available=true order by c.name,m.name`);
      res.json({items:q.rows});
    } catch(e){next(e);}
  });

  // Public checkout: server prices are authoritative; payment always starts unpaid.
  r.post("/public/orders", async (req,res,next) => {
    const key=clean(req.get("idempotency-key"));
    const customer=clean(req.body?.customerName), phone=clean(req.body?.cellphone), note=clean(req.body?.fulfilmentNote);
    const lines=Array.isArray(req.body?.items)?req.body.items:[];
    if(key.length<12 || key.length>160 || customer.length<2 || customer.length>120 ||
       !/^[+0-9() -]{7,24}$/.test(phone) || note.length<2 || note.length>500 ||
       !lines.length || lines.length>60) return res.status(400).json({error:"Complete customer details and a valid cart are required."});
    const merged=new Map();
    for(const line of lines){
      const id=clean(line?.menuItemId), n=Number(line?.quantity);
      if(!/^[0-9a-f-]{36}$/i.test(id) || !Number.isInteger(n) || n<1 || n>99)
        return res.status(400).json({error:"Invalid cart item."});
      const combined=(merged.get(id)||0)+n;
      if(combined>99)return res.status(400).json({error:"Combined quantity for a menu item cannot exceed 99."});
      merged.set(id,combined);
    }
    const db=await pool.connect();
    try{
      await db.query("begin");
      const prior=await db.query("select id,order_no,status,payment_status,total,customer_name,cellphone,fulfilment_note from customer_orders where idempotency_key=$1 for update",[key]);
      if(prior.rowCount){
        const priorItems=await db.query("select menu_item_id,quantity from customer_order_items where order_id=$1 order by menu_item_id",[prior.rows[0].id]);
        const requested=[...merged].map(([menuItemId,quantity])=>({menuItemId,quantity})).sort((a,b)=>a.menuItemId.localeCompare(b.menuItemId));
        const stored=priorItems.rows.map(item=>({menuItemId:item.menu_item_id,quantity:Number(item.quantity)})).sort((a,b)=>a.menuItemId.localeCompare(b.menuItemId));
        const sameCustomer=prior.rows[0].customer_name===customer&&prior.rows[0].cellphone===phone&&prior.rows[0].fulfilment_note===note;
        const sameItems=requested.length===stored.length&&requested.every((item,index)=>item.menuItemId===stored[index].menuItemId&&item.quantity===stored[index].quantity);
        if(!sameCustomer||!sameItems){await db.query("rollback");return res.status(409).json({error:"This checkout key is already associated with a different order."});}
        await db.query("commit");return res.status(200).json({order:{id:prior.rows[0].id,order_no:prior.rows[0].order_no,status:prior.rows[0].status,payment_status:prior.rows[0].payment_status,total:prior.rows[0].total},duplicate:true});
      }
      const ids=[...merged.keys()];
      const menu=await db.query("select id,name,selling_price from menu_items where id=any($1::uuid[]) and available=true for share",[ids]);
      if(menu.rowCount!==ids.length){await db.query("rollback");return res.status(409).json({error:"One or more menu items are unavailable. Refresh the menu."});}
      const byId=new Map(menu.rows.map(x=>[x.id,x]));
      const items=[...merged].map(([id,n])=>({item:byId.get(id),quantity:n}));
      const total=items.reduce((sum,x)=>sum+Number(x.item.selling_price)*x.quantity,0);
      const orderNo=makeNo("ORD");
      const order=await db.query(`insert into customer_orders(order_no,customer_name,cellphone,fulfilment_note,total,idempotency_key)
        values($1,$2,$3,$4,$5,$6)
        on conflict (idempotency_key) do nothing
        returning id,order_no,status,payment_status,total,created_at`,
        [orderNo,customer,phone,note,total.toFixed(2),key]);
      if(!order.rowCount){
        const duplicate=await db.query("select id,order_no,status,payment_status,total,customer_name,cellphone,fulfilment_note from customer_orders where idempotency_key=$1",[key]);
        if(!duplicate.rowCount) throw new Error("Customer order idempotency conflict could not be resolved.");
        const duplicateItems=await db.query("select menu_item_id,quantity from customer_order_items where order_id=$1 order by menu_item_id",[duplicate.rows[0].id]);
        const requested=[...merged].map(([menuItemId,quantity])=>({menuItemId,quantity})).sort((a,b)=>a.menuItemId.localeCompare(b.menuItemId));
        const stored=duplicateItems.rows.map(item=>({menuItemId:item.menu_item_id,quantity:Number(item.quantity)})).sort((a,b)=>a.menuItemId.localeCompare(b.menuItemId));
        const sameCustomer=duplicate.rows[0].customer_name===customer&&duplicate.rows[0].cellphone===phone&&duplicate.rows[0].fulfilment_note===note;
        const sameItems=requested.length===stored.length&&requested.every((item,index)=>item.menuItemId===stored[index].menuItemId&&item.quantity===stored[index].quantity);
        if(!sameCustomer||!sameItems){await db.query("rollback");return res.status(409).json({error:"This checkout key is already associated with a different order."});}
        await db.query("commit");
        return res.json({order:{id:duplicate.rows[0].id,order_no:duplicate.rows[0].order_no,status:duplicate.rows[0].status,payment_status:duplicate.rows[0].payment_status,total:duplicate.rows[0].total},duplicate:true});
      }
      for(const x of items) await db.query(`insert into customer_order_items(order_id,menu_item_id,item_name_snapshot,quantity,unit_price,line_total)
        values($1,$2,$3,$4,$5,$6)`,[order.rows[0].id,x.item.id,x.item.name,x.quantity,x.item.selling_price,(x.quantity*Number(x.item.selling_price)).toFixed(2)]);
      await db.query("commit");
      res.status(201).json({order:order.rows[0]});
    }catch(e){await db.query("rollback");next(e);}finally{db.release();}
  });

  r.get("/admin/inventory", requireAdmin, async (_req,res,next)=>{
    try{const q=await pool.query(`select i.id,i.name,i.category_id,i.photo_url,i.quantity,i.unit,i.cost_price,i.low_stock_threshold,i.supplier,c.name category
      from inventory_items i left join categories c on c.id=i.category_id order by c.name,i.name`);res.json({items:q.rows});}catch(e){next(e);}
  });

  r.post("/admin/inventory/:id/movements", requireAdmin, async(req,res,next)=>{
    const amount=Number(req.body?.quantity), type=clean(req.body?.movementType), reason=clean(req.body?.reason);
    if(!qty(amount)||!["stock_in","stock_out","adjustment"].includes(type)||reason.length<3||reason.length>300)
      return res.status(400).json({error:"Valid quantity, movement type and reason are required."});
    const db=await pool.connect();
    try{
      await db.query("begin");
      const q=await db.query("select id,quantity,unit from inventory_items where id=$1 for update",[req.params.id]);
      if(!q.rowCount){await db.query("rollback");return res.status(404).json({error:"Inventory item not found."});}
      let movement;
      try { movement = calculateInventoryMovement(q.rows[0].quantity, amount, type); }
      catch (error) {
        await db.query("rollback");
        if (error instanceof RangeError) return res.status(409).json({error:error.message});
        return res.status(400).json({error:error.message});
      }
      const { nextQuantity, quantityDelta } = movement;
      await db.query("update inventory_items set quantity=$2,updated_by=$3,updated_at=now() where id=$1",[q.rows[0].id,nextQuantity,req.auth.userId]);
      await db.query(`insert into inventory_movements(inventory_item_id,movement_type,quantity_delta,unit_snapshot,reason,actor_id)
        values($1,$2,$3,$4,$5,$6::text)`,[q.rows[0].id,type,quantityDelta,q.rows[0].unit||"unit",reason,req.auth.userId]);
      await db.query("insert into activity_logs(actor_id,action,entity_type,entity_id,after_data,reason) values($1,$2,'inventory_item',$3,$4::jsonb,$5)",
        [req.auth.userId,type,q.rows[0].id,JSON.stringify({quantity:nextQuantity}),reason]);
      await db.query("commit");res.json({ok:true,quantity:nextQuantity});
    }catch(e){await db.query("rollback");next(e);}finally{db.release();}
  });

  r.get("/admin/orders", requireAdmin, async(_req,res,next)=>{
    try{const q=await pool.query(`select o.*,coalesce(json_agg(json_build_object('name',i.item_name_snapshot,'quantity',i.quantity,'unitPrice',i.unit_price,'lineTotal',i.line_total)) filter(where i.id is not null),'[]') items
      from customer_orders o left join customer_order_items i on i.order_id=o.id group by o.id order by o.created_at desc limit 250`);res.json({orders:q.rows});}catch(e){next(e);}
  });

  r.patch("/admin/orders/:id/status", requireAdmin, async(req,res,next)=>{
    const status=clean(req.body?.status);
    if(!["accepted","preparing","ready","completed","cancelled"].includes(status))return res.status(400).json({error:"Invalid order status."});
    const db=await pool.connect();
    try{
      await db.query("begin");
      const q=await db.query("update customer_orders set status=$2,updated_at=now() where id=$1 returning id,order_no,status,payment_status",[req.params.id,status]);
      if(!q.rowCount){await db.query("rollback");return res.status(404).json({error:"Order not found."});}
      await db.query("insert into activity_logs(actor_id,action,entity_type,entity_id,after_data) values($1,'customer_order_status_changed','customer_order',$2,$3::jsonb)",[req.auth.userId,req.params.id,JSON.stringify(q.rows[0])]);
      await db.query("commit");
      res.json({order:q.rows[0]});
    }catch(e){await db.query("rollback");next(e);}finally{db.release();}
  });

  r.post("/admin/orders/:id/verify-payment", requireAdmin, async(req,res,next)=>{
    const reason=clean(req.body?.verificationReference);
    if(reason.length<3||reason.length>160)return res.status(400).json({error:"Independent payment verification reference is required."});
    const db=await pool.connect();
    try{
      await db.query("begin");
      const q=await db.query("update customer_orders set payment_status='verified_paid',updated_at=now() where id=$1 and payment_status='unpaid' returning id,order_no,payment_status",[req.params.id]);
      if(!q.rowCount){await db.query("rollback");return res.status(409).json({error:"Order not found or payment is not awaiting verification."});}
      await db.query("insert into activity_logs(actor_id,action,entity_type,entity_id,after_data,reason) values($1,'customer_payment_verified','customer_order',$2,$3::jsonb,$4)",[req.auth.userId,req.params.id,JSON.stringify(q.rows[0]),reason]);
      await db.query("commit");
      res.json({order:q.rows[0]});
    }catch(e){await db.query("rollback");next(e);}finally{db.release();}
  });

  r.get("/admin/reports/daily", requireAdmin, async(req,res,next)=>{
    const date=/^\d{4}-\d{2}-\d{2}$/.test(clean(req.query.date))?clean(req.query.date):new Date().toISOString().slice(0,10);
    try{const q=await pool.query(`select count(*)::int transactions,
      coalesce(sum(total) filter (where status='confirmed'),0)::numeric(14,2) gross_sales,
      coalesce(sum(total) filter (where status='voided'),0)::numeric(14,2) voided_sales
      from sales where created_at >= $1::date and created_at < $1::date + interval '1 day'`,[date]);res.json({date,...q.rows[0]});}catch(e){next(e);}
  });

  r.get("/owner/expenses", requireOwner, async(_req,res,next)=>{
    try{const q=await pool.query("select * from other_expenses order by expense_date desc limit 500");res.json({expenses:q.rows});}catch(e){next(e);}
  });
  r.post("/owner/expenses", requireOwner, async(req,res,next)=>{
    const category=clean(req.body?.category),description=clean(req.body?.description),amount=Number(req.body?.amount);
    if(!category||category.length>80||!description||description.length>300||!money(amount)||amount<=0)return res.status(400).json({error:"Valid expense category, description and amount are required."});
    try{const q=await pool.query("insert into other_expenses(category,description,amount,created_by) values($1,$2,$3,$4) returning *",[category,description,amount,req.auth.userId]);res.status(201).json({expense:q.rows[0]});}catch(e){next(e);}
  });

  return r;
}
