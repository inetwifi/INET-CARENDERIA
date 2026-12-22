/* INET CARENDERIA Staff login client bridge.
 * Configure window.INET_API_BASE_URL to the HTTPS backend origin before enabling Staff login.
 * Session token is memory-only; reload requires a fresh login.
 */
(() => {
  let challengeToken = "";
  let sessionToken = "";
  const byId = id => document.getElementById(id);
  const apiBase = () => String(window.INET_API_BASE_URL || "").replace(/\/$/, "");
  const message = value => { const el=byId("staffAuthMessage"); if(el) el.textContent=value; };
  async function post(path, body, authenticated=false) {
    const base=apiBase();
    if(!base) throw new Error("Hindi pa naka-configure ang secure API server. Hindi pa puwedeng mag-login ang Staff sa live site.");
    const headers={"Content-Type":"application/json"};
    if(authenticated && sessionToken) headers.Authorization="Bearer "+sessionToken;
    const response=await fetch(base+path,{method:"POST",headers,body:JSON.stringify(body),credentials:"omit"});
    let data={}; try{data=await response.json()}catch{}
    if(!response.ok) throw new Error(data.error || "Hindi nagtagumpay ang request.");
    return data;
  }
  window.inetOpenStaffLogin=()=>{
    const modal=byId("staffAuthModal"); modal.hidden=false; modal.style.display="flex";
    byId("staffPasswordStep").hidden=false; byId("staffPinStep").hidden=true;
    message("Ilagay ang registered name at password.");
  };
  window.inetCloseStaffLogin=()=>{
    const modal=byId("staffAuthModal"); modal.style.display="none"; modal.hidden=true;
  };
  window.inetShowStaffAuthPanel=(panel)=>{
    byId("staffActivatePanel").hidden=panel!=="activate";
    byId("staffResetPanel").hidden=panel!=="reset";
    byId("staffPasswordStep").hidden=true;
    byId("staffPinStep").hidden=true;
    message(panel==="activate"?"Ilagay ang registered name at one-time setup code.":"Ilagay ang registered name at Admin-approved reset code.");
  };
  window.inetStaffActivate=async()=>{
    const username=byId("staffSetupName").value.trim(), setupCode=byId("staffSetupCode").value.trim();
    const password=byId("staffSetupPassword").value, pin=byId("staffSetupPin").value;
    if(!username||!setupCode||password.length<10||!/^\\d{6}$/.test(pin)){message("Kumpletuhin ang pangalan, setup code, 10+ character password at six-digit PIN.");return;}
    try{
      await post("/staff/activate",{username,setupCode,password,pin});
      ["staffSetupCode","staffSetupPassword","staffSetupPin"].forEach(id=>byId(id).value="");
      byId("staffActivatePanel").hidden=true;byId("staffPasswordStep").hidden=false;
      byId("staffLoginName").value=username;message("Tapos na ang first-time setup. Maaari ka nang mag-login.");
    }catch(e){message(e.message);}
  };
  window.inetStaffResetCredentials=async()=>{
    const username=byId("staffResetName").value.trim(), resetCode=byId("staffResetCode").value.trim();
    const password=byId("staffResetPassword").value, pin=byId("staffResetPin").value;
    if(!username||!resetCode||password.length<10||!/^\\d{6}$/.test(pin)){message("Kumpletuhin ang pangalan, reset code, 10+ character password at six-digit PIN.");return;}
    try{
      await post("/staff/reset-credentials",{username,resetCode,password,pin});
      ["staffResetCode","staffResetPassword","staffResetPin"].forEach(id=>byId(id).value="");
      byId("staffResetPanel").hidden=true;byId("staffPasswordStep").hidden=false;
      byId("staffLoginName").value=username;message("Na-update ang credentials. Mag-login gamit ang bagong password at PIN.");
    }catch(e){message(e.message);}
  };
  window.inetStaffPasswordLogin=async()=>{
    const username=byId("staffLoginName").value.trim();
    const password=byId("staffLoginPassword").value;
    if(!username||!password){message("Ilagay ang registered name at password.");return;}
    const button=byId("staffPasswordStep").querySelector("button");
    button.disabled=true; message("Sinusuri ang account...");
    try{
      const result=await post("/staff/login/password",{username,password});
      challengeToken=result.challengeToken;
      byId("staffPasswordStep").hidden=true; byId("staffPinStep").hidden=false;
      byId("staffLoginPin").value=""; byId("staffLoginPin").focus();
      message("Tama ang password. Ilagay ang six-digit PIN.");
    }catch(e){message(e.message);}
    finally{button.disabled=false;}
  };
  window.inetStaffPinLogin=async()=>{
    const pin=byId("staffLoginPin").value;
    if(!/^\d{6}$/.test(pin)){message("Kailangan ang eksaktong six-digit PIN.");return;}
    const button=byId("staffPinStep").querySelector("button");
    button.disabled=true; message("Bine-verify ang PIN...");
    try{
      const result=await post("/staff/login/pin",{challengeToken,pin});
      sessionToken=result.sessionToken; challengeToken="";
      window.INET_STAFF_SESSION_TOKEN=sessionToken;
      let role=byId("role");
      if(![...role.options].some(o=>o.value==="Staff")) role.add(new Option("Staff","Staff"));
      role.value="Staff";
      role.disabled=true;
      const staffName=byId("staffIdentity");
      if(staffName){staffName.value=result.staff?.name||byId("staffLoginName").value.trim();staffName.dispatchEvent(new Event("input"));}
      role.dispatchEvent(new Event("change"));
      inetCloseStaffLogin();
      message("Matagumpay ang Staff login.");
    }catch(e){challengeToken="";byId("staffPasswordStep").hidden=false;byId("staffPinStep").hidden=true;message(e.message);}
    finally{button.disabled=false;}
  };
  window.inetStaffBackToPassword=()=>{
    challengeToken="";byId("staffPasswordStep").hidden=false;byId("staffPinStep").hidden=true;
    byId("staffLoginPin").value="";message("Mag-login muli gamit ang registered name at password.");
  };
  window.inetStaffLogout=async()=>{
    try{if(sessionToken) await post("/staff/logout",{},true);}catch(e){}
    sessionToken="";challengeToken="";window.INET_STAFF_SESSION_TOKEN="";
    const role=byId("role");
    const option=[...role.options].find(o=>o.value==="Staff");if(option)option.remove();
    role.disabled=false;
    role.value="Customer";role.dispatchEvent(new Event("change"));
  };
  // Fail closed: do not offer a fake Staff role from the old demo selector.
  const role=byId("role");
  if(role){const option=[...role.options].find(o=>o.value==="Staff");if(option)option.remove();}
  if(!apiBase()){
    const open=byId("openStaffLogin");
    if(open) open.title="Backend API address must be configured before Staff login can work.";
  }
})();
