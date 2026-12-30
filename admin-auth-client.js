import { createAuthClient } from "@neon/auth";

const AUTH_BASE_URL = "https://ep-raspy-sound-bishuqga.neonauth.c-5.ap-southeast-1.aws.neon.tech/neondb/auth";
const API_BASE_URL = "https://inet-carenderia-api-nd2o.onrender.com";
const authClient = createAuthClient(AUTH_BASE_URL);
let adminIdentity = null;
let busy = false;
let lastOneTimeCode = "";
let pendingOwnerPassword = "";
let adminPinSession = "";
let adminPinNeedsEnrollment = false;
let ownerPinRecoveryToken = "";

const el = id => document.getElementById(id);
const say = value => { const node=el("adminAuthMessage"); if(node) node.textContent=value; };
const staffSay = value => { const node=el("adminStaffMessage"); if(node) node.textContent=value; const copy=el("adminCopyCode"); if(copy) copy.hidden=true; lastOneTimeCode=""; };
function showOneTimeCode(message, code) { lastOneTimeCode=String(code||""); const node=el("adminStaffMessage"); if(node) node.textContent=message+" Code is visible only now; copy it and share privately."; const copy=el("adminCopyCode"); if(copy) copy.hidden=!lastOneTimeCode; }
window.inetAdminCopyCode=async()=>{ if(!lastOneTimeCode)return; try{await navigator.clipboard.writeText(lastOneTimeCode);staffSay("One-time code copied. Share it privately with the Staff member.");}catch(error){window.prompt("Copy this one-time code:",lastOneTimeCode);} };
async function getVerifiedAdmin() {
  const sessionResult = await authClient.getSession();
  if (sessionResult.error) throw new Error(sessionResult.error.message || "Unable to read sign-in session.");
  const session = sessionResult.data?.session;
  const token = session?.token;
  if (!token) throw new Error("No active verified session. Please sign in again.");
  const response = await fetch(API_BASE_URL + "/auth/me", {
    headers: { Authorization: "Bearer " + token },
    credentials: "omit"
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(response.status===401||response.status===403 ? "This sign-in is not linked to an active, verified Admin/Owner account on the test branch." : (data.error || "Admin authorization failed."));
  if (!["owner","admin"].includes(String(data.user?.role || "").toLowerCase())) {
    throw new Error("This account is not authorized for the Admin portal.");
  }
  adminIdentity = { ...data.user, token };
  return adminIdentity;
}
async function adminPinRequest(path, body) {
  const session = await authClient.getSession();
  const token = session.data?.session?.token;
  if (!token) throw new Error("Sign in again to continue.");
  const response = await fetch(API_BASE_URL + path, {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    credentials: "omit",
    body: JSON.stringify(body || {})
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Admin PIN verification failed.");
  return data;
}
async function beginAdminPinFlow() {
  const session = await authClient.getSession();
  const token = session.data?.session?.token;
  const statusResponse = await fetch(API_BASE_URL + "/auth/admin-pin/status", {
    headers: { Authorization: "Bearer " + token }, credentials: "omit"
  });
  const status = await statusResponse.json().catch(() => ({}));
  if (!statusResponse.ok) throw new Error(status.error || "Unable to check Admin PIN status.");
  adminPinNeedsEnrollment = !status.enrolled;
  const panel = el("adminPinPanel");
  const confirm = el("adminPinConfirmWrap");
  el("adminPinTitle").textContent = adminPinNeedsEnrollment ? "Create Admin PIN" : "Admin Security PIN";
  el("adminPinDescription").textContent = adminPinNeedsEnrollment
    ? "Create a private six-digit PIN. You will use it whenever you open the Admin Dashboard."
    : "Enter your six-digit PIN to unlock the Admin Dashboard.";
  el("adminPinSubmit").textContent = adminPinNeedsEnrollment ? "SAVE PIN & CONTINUE" : "VERIFY PIN";
  confirm.hidden = !adminPinNeedsEnrollment;
  el("adminPinInput").value = "";
  el("adminPinConfirm").value = "";
  el("adminPinMessage").textContent = "";
  panel.hidden = false;
  el("adminLoginEmail").disabled = true;
  el("adminLoginPassword").disabled = true;
  el("adminLoginButton").disabled = true;
  el("adminPinInput").focus();
  say("Password verified. Complete the Admin PIN step.");
}
window.inetSubmitAdminPin = async () => {
  const button = el("adminPinSubmit");
  if (busy) return;
  const pin = String(el("adminPinInput").value || "");
  const message = el("adminPinMessage");
  if (!/^\d{6}$/.test(pin)) { message.textContent = "Enter exactly six digits."; return; }
  if (adminPinNeedsEnrollment && pin !== String(el("adminPinConfirm").value || "")) {
    message.textContent = "PIN entries do not match."; return;
  }
  busy = true; button.disabled = true;
  try {
    if (adminPinNeedsEnrollment) {
      await adminPinRequest("/auth/admin-pin/enroll", { pin });
      adminPinNeedsEnrollment = false;
    }
    const challenge = await adminPinRequest("/auth/admin-pin/challenge", {});
    const verified = await adminPinRequest("/auth/admin-pin/verify", { challengeToken: challenge.challengeToken, pin });
    adminPinSession = verified.adminPinSession;
    el("adminLoginPassword").value = "";
    el("adminPinPanel").hidden = true;
    setAdminPortal({ ...adminIdentity, adminPinSession });
  } catch (error) {
    message.textContent = error.message || "PIN verification failed.";
    el("adminPinInput").value = "";
    el("adminPinInput").focus();
  } finally { busy = false; button.disabled = false; }
};
window.inetCancelAdminPin = async () => {
  try { await authClient.signOut(); } catch {}
  adminPinSession = ""; adminIdentity = null; adminPinNeedsEnrollment = false;
  el("adminPinPanel").hidden = true;
  el("adminLoginEmail").disabled = false;
  el("adminLoginPassword").disabled = false;
  el("adminLoginButton").disabled = false;
  el("adminPinInput").value = ""; el("adminPinConfirm").value = "";
  say("Sign-in cancelled. Enter your credentials to try again.");
};
async function api(path, method="GET", body) {
  const admin = await getVerifiedAdmin();
  const headers = { Authorization: "Bearer " + admin.token, "X-Admin-PIN-Session": adminPinSession || admin.adminPinSession || "" };
  const options = { method, headers, credentials: "omit" };
  if (body !== undefined) { headers["Content-Type"]="application/json"; options.body=JSON.stringify(body); }
  const response = await fetch(API_BASE_URL + path, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "The request failed.");
  return data;
}
function setAdminPortal(user) {
  adminPinSession = user.adminPinSession || adminPinSession;
  adminIdentity = user;
  // A verified Admin/Owner session must leave the login gate and open the Admin dashboard.
  const query = new URLSearchParams(window.location.search);
  if (query.get("customer") === "1" || query.get("staff") === "1") {
    query.delete("customer");
    query.delete("staff");
    query.set("admin", "1");
    window.history.replaceState(window.history.state, "", window.location.pathname + "?"+query.toString()+window.location.hash);
  }
  document.documentElement.classList.remove("portal-auth-gate", "portal-admin-entry", "portal-staff-entry");
  document.body.classList.remove("customer-mode");
  const role=el("role");
  if (role && ![...role.options].some(o=>o.value==="Admin")) role.add(new Option("Admin","Admin"));
  if (role) { role.value="Admin"; role.disabled=false; role.dispatchEvent(new Event("change")); }
  if (typeof applyRoleView === "function") applyRoleView();
  if (typeof go === "function") go("dashboard");
  document.querySelectorAll(".page").forEach(page => page.classList.toggle("active", page.id === "dashboard"));
  const button=el("openAdminLogin");
  if(button){button.textContent="Admin Logout";button.onclick=inetAdminSignOut;}
  const modal=el("adminAuthModal"); if(modal){modal.style.display="none";modal.hidden=true;}
  say("Verified Admin access granted.");
  loadStaffAccounts().catch(e=>staffSay(e.message));
  window.inetAdminLoadCustomerOrders?.();
  window.inetAdminLoadStockRequests?.();
}
function clearAdminPortal() {
  adminIdentity=null;
  adminPinSession="";
  const role=el("role");
  const option=[...role.options].find(o=>o.value==="Admin"); if(option) option.remove();
  role.value="Customer"; role.disabled=false; role.dispatchEvent(new Event("change"));
  const button=el("openAdminLogin");
  if(button){button.textContent="Admin Login";button.onclick=inetOpenAdminLogin;}
  const list=el("adminStaffList"); if(list) list.replaceChildren();
}
window.inetOpenAdminLogin=()=>{
  const modal=el("adminAuthModal");modal.hidden=false;modal.style.display="flex";
  say("Sign in gamit ang verified Admin/Owner email account.");
};
window.inetCloseAdminLogin=()=>{
  const modal=el("adminAuthModal");modal.style.display="none";modal.hidden=true;
};
window.inetAdminSignIn=async()=>{
  if(busy)return;busy=true;
  const button=el("adminLoginButton");button.disabled=true;
  try{
    const email=el("adminLoginEmail").value.trim();
    const password=el("adminLoginPassword").value;
    if(!email||!password)throw new Error("Enter your email address and password.");
    say("Verifying your account...");
    const result=await authClient.signIn.email({email,password});
    if(result.error)throw new Error(result.error.message || "Sign-in failed.");
    const admin=await getVerifiedAdmin();
    await beginAdminPinFlow();
  }catch(error){say(error.message || "Sign-in failed.");}
  finally{busy=false;button.disabled=false;}
};
window.inetAdminSignOut=async()=>{
  try{if(adminPinSession)await adminPinRequest("/auth/admin-pin/logout",{adminPinSession});}catch(error){console.warn("Admin PIN logout:",error);}
  try{await authClient.signOut();}catch(error){console.warn("Admin sign-out:",error);}
  clearAdminPortal();
  say("Admin session ended.");
};
function node(tag,text,className){
  const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(className)n.className=className;return n;
}
async function loadStaffAccounts(){
  const root=el("adminStaffList");if(!root)return;
  staffSay("Loading Staff accounts...");
  const data=await api("/admin/staff");
  root.replaceChildren();
  if(!data.staff?.length){root.append(node("div","No Staff accounts registered yet.","empty"));staffSay("No Staff accounts yet. Register the first Staff member above.");return;}
  for(const staff of data.staff){
    const row=node("div",undefined,"menuitem");
    const details=node("div");details.append(node("b",staff.registered_name));details.append(node("div",staff.username_normalized,"muted"));
    details.append(node("small",staff.setup_status+" · "+(staff.active?"Active":"Disabled"),"muted"));
    const actions=node("div");actions.style.display="flex";actions.style.gap="6px";actions.style.flexWrap="wrap";
    const reset=node("button","Reset password / PIN","mini");reset.type="button";
    reset.addEventListener("click",async()=>{
      reset.disabled=true;
      try{const result=await api("/admin/staff/"+encodeURIComponent(staff.id)+"/reset","POST",{});
        await loadStaffAccounts();showOneTimeCode("ONE-TIME RESET CODE for "+staff.registered_name+". It expires in 30 minutes.",result.oneTimeResetCode);
      }catch(e){staffSay(e.message);}finally{reset.disabled=false;}
    });
    actions.append(reset);
    if(String(adminIdentity?.role||"").toLowerCase()==="owner"){
      const rename=node("button","Change username","mini light");rename.type="button";
      rename.addEventListener("click",async()=>{
        const next=window.prompt("New Staff username:",staff.username_normalized);if(!next)return;
        rename.disabled=true;
        try{await api("/admin/staff/"+encodeURIComponent(staff.id)+"/username","PATCH",{username:next});await loadStaffAccounts();staffSay("Username updated.");}
        catch(e){staffSay(e.message);}finally{rename.disabled=false;}
      });
      actions.append(rename);
    }
    row.append(details,actions);root.append(row);
  }
  staffSay("Staff accounts loaded. Setup/reset codes are shown only once; copy them and share privately.");
}
window.inetAdminCreateStaff=async()=>{
  const input=el("adminNewStaffName"),name=input.value.trim();if(!name){staffSay("Enter the Staff member's registered name.");return;}
  try{
    const result=await api("/admin/staff","POST",{registeredName:name});
    input.value="";
    await loadStaffAccounts();
    showOneTimeCode("ONE-TIME SETUP CODE for "+result.staff.registered_name+". It expires in 30 minutes.",result.oneTimeSetupCode);
  }catch(e){staffSay(e.message);}
};


function adminOrderText(value){return value==null?"":String(value);}
function adminOrderNode(tag,value,className){const n=document.createElement(tag);if(value!==undefined)n.textContent=adminOrderText(value);if(className)n.className=className;return n;}
window.inetAdminLoadStockRequests=async()=>{
  const root=el("adminStockRequestsList"),message=el("adminStockRequestsMessage");
  if(!root||!message)return;
  root.replaceChildren();message.textContent="Loading Admin stock requests...";
  try{
    const data=await api("/admin/stock-requests");
    const requests=Array.isArray(data.requests)?data.requests:[];
    message.textContent=requests.length+" server request(s)";
    if(!requests.length){root.append(adminOrderNode("div","No server stock requests found.","empty"));return;}
    for(const request of requests){
      const card=adminOrderNode("div",undefined,"panel");
      card.append(adminOrderNode("b","Request #"+request.request_no+" · "+(request.staff_name||"Staff")+" · "+request.status));
      card.append(adminOrderNode("div",request.notes||"No notes","muted"));
      const reviewed=adminOrderNode("div",undefined,"muted");
      const items=Array.isArray(request.items)?request.items:[];
      const inputs=[];
      for(const item of items){
        const line=adminOrderNode("div",undefined,"formgrid");
        line.append(adminOrderNode("div",item.name+" · Requested: "+item.quantity+" "+(item.unit||"unit")+(item.acceptedQuantity!=null?" · Accepted: "+item.acceptedQuantity:"")+(item.transferred?" · TRANSFERRED":"")));
        const qtyInput=adminOrderNode("input");qtyInput.type="number";qtyInput.min="0";qtyInput.max=String(item.quantity);qtyInput.step="0.001";qtyInput.value=String(item.quantity);qtyInput.setAttribute("aria-label","Accepted quantity for "+item.name);
        const reasonInput=adminOrderNode("input");reasonInput.type="text";reasonInput.maxLength=300;reasonInput.placeholder="Reason for adjustment (optional)";
        line.append(qtyInput,reasonInput);reviewed.append(line);inputs.push({item,qtyInput,reasonInput});
      }
      card.append(reviewed);
      const actions=adminOrderNode("div",undefined,"formactions");
      if(request.status==="pending"){
        const review=adminOrderNode("button","Save item review");review.type="button";
        review.addEventListener("click",async()=>{
          review.disabled=true;
          try{
            const lines=inputs.map(x=>({requestItemId:x.item.id,acceptedQuantity:Number(x.qtyInput.value),reason:x.reasonInput.value.trim()}));
            if(lines.some(x=>!Number.isFinite(x.acceptedQuantity)||x.acceptedQuantity<0))throw new Error("Enter valid accepted quantities.");
            await api("/admin/stock-requests/"+encodeURIComponent(request.id)+"/review","POST",{decision:"review",items:lines});
            await window.inetAdminLoadStockRequests();
          }catch(error){message.textContent=error.message||"Unable to save review.";review.disabled=false;}
        });
        const reject=adminOrderNode("button","Reject request","mini danger");reject.type="button";
        reject.addEventListener("click",async()=>{
          if(!window.confirm("Reject this entire stock request?"))return;
          reject.disabled=true;
          try{await api("/admin/stock-requests/"+encodeURIComponent(request.id)+"/review","POST",{decision:"reject",items:inputs.map(x=>({requestItemId:x.item.id,acceptedQuantity:0,reason:"Request rejected by Admin"}))});await window.inetAdminLoadStockRequests();}
          catch(error){message.textContent=error.message||"Unable to reject request.";reject.disabled=false;}
        });
        actions.append(review,reject);
      }else if(request.status==="approved" && items.some(item=>Number(item.acceptedQuantity)>0 && !item.transferred)){
        const transfer=adminOrderNode("button","Transfer accepted stock");transfer.type="button";
        transfer.addEventListener("click",async()=>{
          const reason=window.prompt("Transfer note (optional):","Admin-approved staff stock issue");if(reason===null)return;
          transfer.disabled=true;
          try{await api("/admin/stock-requests/"+encodeURIComponent(request.id)+"/transfer","POST",{reason:reason.trim()});await window.inetAdminLoadStockRequests();}
          catch(error){message.textContent=error.message||"Stock transfer failed.";transfer.disabled=false;}
        });
        actions.append(transfer);
      }else{
        actions.append(adminOrderNode("span",request.status==="approved" && !items.some(item=>Number(item.acceptedQuantity)>0)?"Approved · No stock quantity accepted":items.some(item=>Number(item.acceptedQuantity)>0) && items.filter(item=>Number(item.acceptedQuantity)>0).every(item=>item.transferred)?"Transfer completed · Main Inventory updated":"No further action · "+request.status,"status"));
      }
      card.append(actions);root.append(card);
    }
  }catch(error){message.textContent=error.message||"Unable to load server stock requests.";}
};
window.inetAdminLoadCustomerOrders=async()=>{
  const root=el("customerOrdersList"),message=el("adminCustomerOrdersMessage");
  if(!root||!message)return;
  root.replaceChildren();message.textContent="Loading secure server orders...";
  try{
    const data=await api("/admin/orders");
    const orders=Array.isArray(data.orders)?data.orders:[];
    message.textContent=orders.length+" server order(s) · refreshed "+new Date().toLocaleString();
    if(!orders.length){root.append(adminOrderNode("div","No online customer orders found.","empty"));return;}
    for(const order of orders){
      const card=adminOrderNode("div",undefined,"panel");
      const head=adminOrderNode("div",undefined,"panelhead");
      const title=adminOrderNode("b",order.order_no||"Customer order");
      const status=adminOrderNode("span",adminOrderText(order.status||"pending")+" · "+adminOrderText(order.payment_status||"unpaid"),"status");
      head.append(title,status);card.append(head);
      const details=adminOrderNode("div",undefined,"muted");
      details.append(adminOrderNode("div","Customer: "+adminOrderText(order.customer_name)));
      details.append(adminOrderNode("div","Phone: "+adminOrderText(order.phone)));
      details.append(adminOrderNode("div","Fulfilment: "+adminOrderText(order.fulfilment_note)));
      details.append(adminOrderNode("div","Total: ₱"+Number(order.total||0).toFixed(2)));
      details.append(adminOrderNode("div","Placed: "+(order.created_at?new Date(order.created_at).toLocaleString():"—")));
      card.append(details);
      const items=adminOrderNode("div",undefined,"muted");
      const lines=Array.isArray(order.items)?order.items:[];
      for(const line of lines)items.append(adminOrderNode("div",adminOrderText(line.quantity)+" × "+adminOrderText(line.name)+" · ₱"+Number(line.lineTotal||0).toFixed(2)));
      card.append(items);
      const actions=adminOrderNode("div",undefined,"formactions");
      for(const nextStatus of ["accepted","preparing","ready","completed","cancelled"]){
        const button=adminOrderNode("button",nextStatus);button.type="button";button.className=nextStatus==="cancelled"?"mini danger":"mini light";
        button.disabled=String(order.status||"").toLowerCase()===nextStatus;
        button.addEventListener("click",async()=>{
          button.disabled=true;
          try{await api("/admin/orders/"+encodeURIComponent(order.id)+"/status","PATCH",{status:nextStatus});await window.inetAdminLoadCustomerOrders();}
          catch(error){message.textContent=error.message||"Unable to update order status.";button.disabled=false;}
        });
        actions.append(button);
      }
      if(String(order.payment_status||"").toLowerCase()==="unpaid"){
        const paid=adminOrderNode("button","Verify payment");paid.type="button";paid.className="mini";
        paid.addEventListener("click",async()=>{
          const reference=window.prompt("Enter the independently checked payment reference (e.g. transaction/reference number):");
          if(reference===null)return;
          if(reference.trim().length<3){message.textContent="A valid independent payment reference is required.";return;}
          paid.disabled=true;
          try{await api("/admin/orders/"+encodeURIComponent(order.id)+"/verify-payment","POST",{verificationReference:reference.trim()});await window.inetAdminLoadCustomerOrders();}
          catch(error){message.textContent=error.message||"Payment verification failed.";paid.disabled=false;}
        });
        actions.append(paid);
      }
      card.append(actions);root.append(card);
    }
  }catch(error){message.textContent=error.message||"Unable to load online orders. Confirm Admin PIN session and API availability.";}
};

const OWNER_EMAIL = "inetwifisantillan@gmail.com";
window.inetShowOwnerSetup=()=>{
  const panel=el("ownerSetupPanel");if(panel)panel.hidden=false;
  const email=el("ownerSetupEmail");if(email)email.value=OWNER_EMAIL;
  say("Owner setup is restricted to the approved Owner email address.");
};
window.inetStartOwnerSetup=async()=>{
  if(busy)return;busy=true;
  const button=el("ownerSetupStart");if(button)button.disabled=true;
  try{
    const email=String(el("ownerSetupEmail").value||"").trim().toLowerCase();
    const name=String(el("ownerSetupName").value||"INET CARENDERIA Owner").trim();
    const password=String(el("ownerSetupPassword").value||"");
    if(email!==OWNER_EMAIL)throw new Error("Owner email does not match the authorized account.");
    if(password.length<10)throw new Error("Use a password with at least 10 characters.");
    if(password.length>128)throw new Error("Password must be 128 characters or fewer.");
    say("Creating the Owner login and sending the email verification code...");
    pendingOwnerPassword=password;
    const result=await authClient.signUp.email({email,password,name});
    if(result?.error)throw new Error(result.error.message||"Owner registration failed.");
    el("ownerOtpPanel").hidden=false;
    el("ownerSetupPassword").value="";
    say("Verification code requested. Check the Owner email inbox and spam folder.");
  }catch(error){say(error.message||"Owner setup failed.");}
  finally{busy=false;if(button)button.disabled=false;}
};
window.inetVerifyOwnerSetup=async()=>{
  if(busy)return;busy=true;
  const button=el("ownerVerifyButton");if(button)button.disabled=true;
  try{
    const otp=String(el("ownerSetupOtp").value||"").trim();
    if(!/^\d{6}$/.test(otp))throw new Error("Enter the six-digit code from the Owner email.");
    say("Verifying Owner email...");
    const verified=await authClient.emailOtp.verifyEmail({email:OWNER_EMAIL,otp});
    if(verified?.error)throw new Error(verified.error.message||"Email verification failed.");
    let sessionResult=await authClient.getSession();
    let session=sessionResult?.data?.session;
    if(!session?.token){
      if(!pendingOwnerPassword)throw new Error("Email verified. Please sign in with the password you created to finish activation.");
      const signed=await authClient.signIn.email({email:OWNER_EMAIL,password:pendingOwnerPassword});
      if(signed?.error)throw new Error(signed.error.message||"Owner sign-in failed.");
      sessionResult=await authClient.getSession();session=sessionResult?.data?.session;
    }
    if(!session?.token)throw new Error("Verified, but no secure session was returned. Sign in again.");
    const response=await fetch(API_BASE_URL+"/auth/bootstrap-owner",{method:"POST",headers:{Authorization:"Bearer "+session.token,"Content-Type":"application/json"},credentials:"omit",body:JSON.stringify({displayName:el("ownerSetupName").value.trim()})});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.error||"Owner activation failed.");
    pendingOwnerPassword="";
    await getVerifiedAdmin();
    await beginAdminPinFlow();
    say("Owner account activated. Complete the Admin PIN step to open the dashboard.");
  }catch(error){say(error.message||"Owner verification failed.");}
  finally{busy=false;if(button)button.disabled=false;}
};
window.inetRequestOwnerPasswordReset=async()=>{
  if(busy)return;busy=true;
  const button=el("ownerResetSendButton");if(button)button.disabled=true;
  try{
    const panel=el("ownerPasswordResetPanel");if(panel)panel.hidden=false;
    say("Sending a secure reset code to the verified Owner email...");
    const result=await authClient.emailOtp.requestPasswordReset({email:OWNER_EMAIL});
    if(result?.error)throw new Error(result.error.message||"Unable to send reset code.");
    el("ownerResetOtpPanel").hidden=false;
    say("Reset code sent. Check the Owner email inbox and spam folder.");
  }catch(error){say(error.message||"Password reset request failed.");}
  finally{busy=false;if(button)button.disabled=false;}
};
window.inetCompleteOwnerPasswordReset=async()=>{
  if(busy)return;busy=true;
  const button=el("ownerResetConfirmButton");if(button)button.disabled=true;
  try{
    const otp=String(el("ownerResetOtp").value||"").trim();
    const password=String(el("ownerResetPassword").value||"");
    const confirm=String(el("ownerResetPasswordConfirm").value||"");
    if(!/^\d{6}$/.test(otp))throw new Error("Enter the 6-digit reset code from your email.");
    if(password.length<10||password.length>128)throw new Error("New password must be 10 to 128 characters.");
    if(password!==confirm)throw new Error("Passwords do not match.");
    say("Verifying code and updating Owner password...");
    const result=await authClient.emailOtp.resetPassword({email:OWNER_EMAIL,otp,password});
    if(result?.error)throw new Error(result.error.message||"Password reset failed.");
    // Require confirmation that all prior privileged PIN sessions were revoked.
    const sessionResult = await authClient.getSession();
    const token = sessionResult?.data?.session?.token;
    if (!token) throw new Error("Password changed, but PIN session revocation could not be authorized. Do not use Admin access until recovery is completed.");
    const revokeResponse = await fetch(API_BASE_URL+"/auth/admin-pin/revoke-sessions", {
      method: "POST",
      headers: { Authorization: "Bearer "+token, "Content-Type": "application/json" },
      credentials: "omit",
      body: "{}"
    });
    const revokeData = await revokeResponse.json().catch(()=>({}));
    if (!revokeResponse.ok || revokeData.ok !== true) throw new Error("Password changed, but old Admin PIN sessions could not be confirmed revoked. Do not use Admin access until session revocation is completed.");
    adminPinSession = "";
    el("ownerResetOtp").value="";
    el("ownerResetPassword").value="";
    el("ownerResetPasswordConfirm").value="";
    el("ownerPasswordResetPanel").hidden=true;
    el("ownerResetOtpPanel").hidden=true;
    say("Password updated successfully. Sign in using your new password.");
  }catch(error){say(error.message||"Password reset failed.");}
  finally{busy=false;if(button)button.disabled=false;}
};
window.inetRequestOwnerPinRecovery=async()=>{
  if(busy)return;busy=true;
  const button=el("ownerPinRecoverySendButton");if(button)button.disabled=true;
  try{
    el("ownerPinRecoveryPanel").hidden=false;
    say("Sending a PIN recovery code to the verified Owner email...");
    const result=await authClient.emailOtp.requestPasswordReset({email:OWNER_EMAIL});
    if(result?.error)throw new Error(result.error.message||"Unable to send recovery code.");
    el("ownerPinRecoveryOtpPanel").hidden=false;
    say("PIN recovery code sent. Check the Owner email inbox and spam folder.");
  }catch(error){say(error.message||"PIN recovery request failed.");}
  finally{busy=false;if(button)button.disabled=false;}
};
window.inetVerifyOwnerPinRecoveryOtp=async()=>{
  if(busy)return;busy=true;
  const button=el("ownerPinRecoveryVerifyButton");if(button)button.disabled=true;
  try{
    const otp=String(el("ownerPinRecoveryOtp").value||"").trim();
    if(!/^\d{6}$/.test(otp))throw new Error("Enter the six-digit code from the Owner email.");
    say("Verifying Owner email code...");
    const response=await fetch(API_BASE_URL+"/auth/admin-pin/recovery/verify",{method:"POST",headers:{"Content-Type":"application/json"},credentials:"omit",body:JSON.stringify({otp})});
    const data=await response.json().catch(()=>({}));
    if(!response.ok||data.ok!==true||!data.recoveryToken)throw new Error(data.error||"PIN recovery verification failed.");
    ownerPinRecoveryToken=data.recoveryToken;
    el("ownerPinRecoveryOtp").value="";
    el("ownerPinRecoveryOtpPanel").hidden=true;
    el("ownerPinRecoveryResetPanel").hidden=false;
    say("Email verified. Enter your new six-digit Admin PIN.");
  }catch(error){say(error.message||"PIN recovery verification failed.");}
  finally{busy=false;if(button)button.disabled=false;}
};
window.inetResetOwnerPin=async()=>{
  if(busy)return;busy=true;
  const button=el("ownerPinRecoveryResetButton");if(button)button.disabled=true;
  try{
    const pin=String(el("ownerPinRecoveryNewPin").value||"");
    const confirm=String(el("ownerPinRecoveryConfirmPin").value||"");
    if(!ownerPinRecoveryToken)throw new Error("Verify the email code again to continue.");
    if(!/^\d{6}$/.test(pin))throw new Error("New PIN must contain exactly six digits.");
    if(pin!==confirm)throw new Error("PIN entries do not match.");
    say("Updating Owner PIN and revoking previous Admin PIN sessions...");
    const response=await fetch(API_BASE_URL+"/auth/admin-pin/recovery/reset",{method:"POST",headers:{"Content-Type":"application/json"},credentials:"omit",body:JSON.stringify({recoveryToken:ownerPinRecoveryToken,pin})});
    const data=await response.json().catch(()=>({}));
    if(!response.ok||data.ok!==true)throw new Error(data.error||"Admin PIN reset failed.");
    ownerPinRecoveryToken="";adminPinSession="";
    el("ownerPinRecoveryNewPin").value="";el("ownerPinRecoveryConfirmPin").value="";
    el("ownerPinRecoveryPanel").hidden=true;el("ownerPinRecoveryResetPanel").hidden=true;
    try{await authClient.signOut();}catch{}
    clearAdminPortal();
    say("Admin PIN reset successfully. Sign in again using your Owner password and new PIN.");
  }catch(error){say(error.message||"Admin PIN reset failed.");}
  finally{busy=false;if(button)button.disabled=false;}
};

async function restoreAdminSession(){
  try{
    const session=await authClient.getSession();
    if(session.data?.session?.token){
      const admin=await getVerifiedAdmin();
      await beginAdminPinFlow();
    }
  }catch(error){clearAdminPortal();console.info("No active Admin session.");}
}
window.addEventListener("DOMContentLoaded",restoreAdminSession);
