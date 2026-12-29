/* INET CARENDERIA shared Purchasing API bridge.
   Overrides the legacy device-local order actions only when a verified Staff/Admin session exists.
   Never writes local inventory; receipt stock movements are server-authoritative. */
(function(){
'use strict';
var base=function(){return String(window.INET_API_BASE_URL||'').replace(/\/$/,'')};
var staffToken=function(){return String(window.INET_STAFF_SESSION_TOKEN||'')};
var adminToken=function(){return String(window.INET_ADMIN_SESSION_TOKEN||'')};
var master=[];
var api=async function(path,method,body,token){
 var headers={Authorization:'Bearer '+token};
 var opts={method:method||'GET',headers:headers,credentials:'omit'};
 if(body!==undefined){headers['Content-Type']='application/json';opts.body=JSON.stringify(body)}
 var res=await fetch(base()+path,opts),data=await res.json().catch(function(){return{}});
 if(!res.ok)throw new Error(data.error||('API error '+res.status));
 return data;
};
var esc=function(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})};
var money=function(n){return '₱'+(Number(n)||0).toLocaleString('en-PH',{minimumFractionDigits:2,maximumFractionDigits:2})};
var note=function(msg){var n=document.getElementById('spApiStatus');if(n)n.textContent=msg};
var getMaster=async function(){
 if(!staffToken())return;
 var d=await api('/staff/master-items','GET',undefined,staffToken());master=d.items||[];
 var sel=document.getElementById('spExisting');if(!sel)return;
 sel.innerHTML='<option value="">Select Master List item</option>'+master.map(function(x){return '<option value="'+esc(x.id)+'">'+esc(x.name)+' · '+esc(x.variant_label||'Standard')+' · '+esc(x.unit||'pcs')+' · '+money(x.cost_price)+'</option>'}).join('');
};
var refreshStaff=async function(){
 if(!staffToken())return;
 var d=await api('/staff/purchase-orders','GET',undefined,staffToken());
 var root=document.getElementById('spHistory');if(!root)return;
 root.innerHTML=(d.orders||[]).length?(d.orders||[]).map(function(o){
  return '<div class="sp-line"><div class="sp-head"><b>'+esc(o.order_no)+'</b><span class="sp-tag">'+esc(o.status)+'</span></div><div class="sp-muted">'+new Date(o.created_at).toLocaleString('en-PH')+' · '+(o.items||[]).length+' item(s)</div>'+
  (o.items||[]).map(function(i){return '<div class="sp-muted">• '+esc(i.name)+' — '+esc(i.quantity)+' '+esc(i.unit)+'</div>'}).join('')+
  (o.rejection_reason?'<div style="color:#b42318">Reason: '+esc(o.rejection_reason)+'</div>':'')+'</div>';
 }).join(''):'<div class="empty">Wala pang submitted order.</div>';
};
var refreshAdmin=async function(){
 if(!adminToken())return;
 var d=await api('/admin/purchase-orders','GET',undefined,adminToken()),orders=d.orders||[];
 var root=document.getElementById('spInbox'),count=document.getElementById('spCount');if(!root)return;
 if(count)count.textContent=orders.filter(function(o){return o.status==='pending_admin'}).length+' pending';
 root.innerHTML=orders.length?orders.map(function(o){
  var lines=(o.items||[]).map(function(i){return '<div class="sp-muted">• '+esc(i.name)+' — '+esc(i.requestedQuantity)+' '+esc(i.unit)+(i.isNewItemRequest?' · NEW ITEM':'')+'</div>'}).join('');
  var actions='';
  if(o.status==='pending_admin')actions='<div class="sp-actions"><button onclick="inetApiDecision(\''+o.id+'\',\'accept\')">Accept</button><button class="danger" onclick="inetApiDecision(\''+o.id+'\',\'reject\')">Reject</button></div>';
  if(o.status==='accepted'||o.status==='purchase_draft'||o.status==='partially_received')actions='<div class="sp-actions"><button onclick="inetApiReceive(\''+o.id+'\')">Record Purchase / Receipt</button></div>';
  return '<div class="sp-line"><div class="sp-head"><b>'+esc(o.order_no)+' · '+esc(o.staff_name)+'</b><span class="sp-tag">'+esc(o.status)+'</span></div><div class="sp-muted">'+new Date(o.created_at).toLocaleString('en-PH')+' · '+esc(o.remarks||'No remarks')+'</div>'+lines+actions+'</div>';
 }).join(''):'<div class="empty">Wala pang shared purchase order.</div>';
};
window.spAddExisting=function(){
 var id=document.getElementById('spExisting')?.value,q=Number(document.getElementById('spQty')?.value),s=master.find(function(x){return String(x.id)===String(id)});
 if(!s||!Number.isFinite(q)||q<=0)return alert('Pumili ng Master List item at valid quantity.');
 var v=s.variant_label||'Standard',f=window.__inetApiDraft?.find(function(x){return x.masterItemId===s.id});
 window.__inetApiDraft=window.__inetApiDraft||[];
 if(f)f.quantity+=q;else window.__inetApiDraft.push({masterItemId:s.id,name:s.name,unit:s.unit||'pcs',quantity:q,price:Number(s.cost_price)||0,isNew:false,variant:v});
 renderDraft();
};
window.spAddNew=function(){
 var name=document.getElementById('spNewName')?.value.trim(),quantity=Number(document.getElementById('spNewQty')?.value),unit=document.getElementById('spNewUnit')?.value;
 if(!name||!Number.isFinite(quantity)||quantity<=0)return alert('Ilagay ang pangalan, quantity at unit.');
 window.__inetApiDraft=window.__inetApiDraft||[];
 var f=window.__inetApiDraft.find(function(x){return x.isNew&&x.name.toLowerCase()===name.toLowerCase()&&x.unit===unit});
 if(f)f.quantity+=quantity;else window.__inetApiDraft.push({name:name,unit:unit,quantity:quantity,isNew:true});
 document.getElementById('spNewName').value='';document.getElementById('spNewQty').value='';renderDraft();
};
function renderDraft(){
 var root=document.getElementById('spDraft'),draft=window.__inetApiDraft||[];
 if(root)root.innerHTML=draft.length?draft.map(function(x,i){return '<div class="sp-line"><b>'+esc(x.name)+'</b><div class="sp-row"><span class="sp-muted">'+esc(x.unit)+(x.isNew?' · New item':' · '+money(x.price)+'/unit')+'</span><input class="sp-field" type="number" min="0.01" step="0.01" value="'+x.quantity+'" onchange="inetApiSetQty('+i+',this.value)"><button class="light mini" onclick="inetApiRemove('+i+')">×</button></div></div>'}).join(''):'<div class="empty">Wala pang item sa draft.</div>';
}
window.inetApiSetQty=function(i,v){var q=Number(v);if(q>0&&window.__inetApiDraft[i])window.__inetApiDraft[i].quantity=q;renderDraft()};
window.inetApiRemove=function(i){window.__inetApiDraft.splice(i,1);renderDraft()};
window.spClear=function(){if(confirm('Clear current draft?')){window.__inetApiDraft=[];renderDraft();var r=document.getElementById('spRemarks');if(r)r.value=''}};
window.spSubmit=async function(){
 var draft=window.__inetApiDraft||[];if(!draft.length)return alert('Magdagdag muna ng items.');
 if(!staffToken())return alert('Mag-login muna gamit ang verified Staff account.');
 try{
  var key=(window.crypto&&crypto.randomUUID)?crypto.randomUUID():('INET-'+Date.now()+'-'+Math.random().toString(36).slice(2));
  var result=await api('/staff/purchase-orders','POST',{idempotencyKey:key,remarks:document.getElementById('spRemarks')?.value||'',items:draft.map(function(x){return x.isNew?{name:x.name,unit:x.unit,quantity:x.quantity}:{masterItemId:x.masterItemId,quantity:x.quantity}})},staffToken());
  window.__inetApiDraft=[];renderDraft();document.getElementById('spRemarks').value='';
  await refreshStaff();note('Order submitted to shared database: '+result.order.order_no);
  alert('Na-submit ang order sa server. Makikita ito ng Admin sa shared inbox.');
 }catch(e){note(e.message);alert('Hindi na-submit: '+e.message)}
};
window.inetApiDecision=async function(id,decision){
 if(!adminToken())return alert('Verified Admin/Owner login required.');
 var reason='';
 if(decision==='reject'){reason=(prompt('Ilagay ang dahilan ng rejection:')||'').trim();if(!reason)return alert('Kailangan ang rejection reason.')}
 try{await api('/admin/purchase-orders/'+encodeURIComponent(id)+'/'+decision,'POST',decision==='reject'?{reason}: {},adminToken());await refreshAdmin();note('Order '+decision+' successful.')}
 catch(e){alert(e.message)}
};
window.inetApiReceive=async function(orderId){
 if(!adminToken())return alert('Verified Admin/Owner login required.');
 try{
  var detail=await api('/admin/purchase-orders/'+encodeURIComponent(orderId),'GET',undefined,adminToken());
  var order=detail.order;
  var supplier=prompt('Supplier name (optional):')||'';
  var draft=await api('/admin/purchase-orders/'+encodeURIComponent(orderId)+'/purchase','POST',{supplierName:supplier},adminToken());
  var lines=[];
  for(var i of (order.items||[])){
   var qty=Number(prompt('Actual received quantity for '+i.name+' ('+i.unit+'). Enter 0 if not received:',String(i.approvedQuantity??i.requestedQuantity)));
   if(!Number.isFinite(qty)||qty<0)throw new Error('Invalid received quantity.');
   var price=Number(prompt('Actual unit price for '+i.name+':',String(i.masterPriceSnapshot||0)));
   if(!Number.isFinite(price)||price<0)throw new Error('Invalid unit price.');
   var action=prompt('Inventory action for '+i.name+': type ADD_EXISTING, CREATE_NEW (new requests only), or PURCHASE_ONLY.',''+(i.isNewItemRequest?'CREATE_NEW':'ADD_EXISTING'));
   if(!['ADD_EXISTING','CREATE_NEW','PURCHASE_ONLY'].includes(action))throw new Error('Invalid inventory action.');
   var target='';
   if(action==='ADD_EXISTING')target=i.masterItemId||'';
   if(action==='ADD_EXISTING'&&!target)throw new Error('This order line has no linked Master List item; choose PURCHASE_ONLY or CREATE_NEW.');
   lines.push({orderItemId:i.id,receivedQuantity:qty,unitPrice:price,inventoryAction:action,targetInventoryItemId:target||undefined});
  }
  if(!confirm('Confirm actual receipt? This action can update inventory according to selected actions.'))return;
  var done=await api('/admin/purchases/'+encodeURIComponent(draft.purchase.id)+'/receive','POST',{lines},adminToken());
  await refreshAdmin();alert('Receipt saved. Status: '+done.status+'. Inventory changes were recorded by the server.');
 }catch(e){alert('Receipt not completed: '+e.message)}
};
var init=async function(){
 var host=document.getElementById('spModule');if(!host)return;
 var status=document.createElement('div');status.id='spApiStatus';status.className='sp-muted';host.insertBefore(status,host.firstChild);
 var role=document.getElementById('role');if(role)role.addEventListener('change',function(){setTimeout(sync,300)});
 await sync();
};
async function sync(){
 try{
  if(document.getElementById('role')?.value==='Staff'&&staffToken()){await getMaster();await refreshStaff();note('Connected to shared Purchasing API.')}
  else if(document.getElementById('role')?.value==='Admin'&&adminToken()){await refreshAdmin();note('Admin inbox connected to shared database.')}
  else note('Login with verified Staff or Admin credentials to connect Purchasing.');
 }catch(e){note('Purchasing API: '+e.message)}
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
window.addEventListener('focus',sync);
})();
