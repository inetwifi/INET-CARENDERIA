import { createAuthClient } from "@neon/auth";

const AUTH_BASE_URL = "https://ep-curly-waterfall-bixsbk7x.neonauth.c-5.ap-southeast-1.aws.neon.tech/neondb/auth";
const API_BASE_URL = "https://br-soft-river-binz8emm-api.compute.c-5.ap-southeast-1.aws.neon.tech";
const authClient = createAuthClient(AUTH_BASE_URL);
let adminIdentity = null;
let busy = false;
let lastOneTimeCode = "";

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
async function api(path, method="GET", body) {
  const admin = await getVerifiedAdmin();
  const headers = { Authorization: "Bearer " + admin.token };
  const options = { method, headers, credentials: "omit" };
  if (body !== undefined) { headers["Content-Type"]="application/json"; options.body=JSON.stringify(body); }
  const response = await fetch(API_BASE_URL + path, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "The request failed.");
  return data;
}
function setAdminPortal(user) {
  adminIdentity = user;
  const role=el("role");
  if (![...role.options].some(o=>o.value==="Admin")) role.add(new Option("Admin","Admin"));
  role.value="Admin";
  role.disabled=false;
  role.dispatchEvent(new Event("change"));
  const button=el("openAdminLogin");
  if(button){button.textContent="Admin Logout";button.onclick=inetAdminSignOut;}
  const modal=el("adminAuthModal"); if(modal){modal.style.display="none";modal.hidden=true;}
  say("Verified Admin access granted.");
  loadStaffAccounts().catch(e=>staffSay(e.message));
}
function clearAdminPortal() {
  adminIdentity=null;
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
    el("adminLoginPassword").value="";
    setAdminPortal(admin);
  }catch(error){say(error.message || "Sign-in failed.");}
  finally{busy=false;button.disabled=false;}
};
window.inetAdminSignOut=async()=>{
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
async function restoreAdminSession(){
  try{
    const session=await authClient.getSession();
    if(session.data?.session?.token){
      const admin=await getVerifiedAdmin();setAdminPortal(admin);
    }
  }catch(error){clearAdminPortal();console.info("No active Admin session.");}
}
window.addEventListener("DOMContentLoaded",restoreAdminSession);
