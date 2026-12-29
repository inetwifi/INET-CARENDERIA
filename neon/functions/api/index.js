import crypto from "node:crypto";
import { promisify } from "node:util";
import { Pool } from "pg";
import { createRemoteJWKSet, jwtVerify } from "jose";

const scrypt=promisify(crypto.scrypt);
const ORIGIN="https://inetwifi.github.io";
const OWNER_EMAIL="inetwifisantillan@gmail.com";
const AUTH_BASE=process.env.NEON_AUTH_BASE_URL;
const JWKS_URL=process.env.NEON_AUTH_JWKS_URL;
const DB_URL=process.env.DATABASE_URL;
let jwks,pool;
const attempts=new Map();
const headers={"Access-Control-Allow-Origin":ORIGIN,"Access-Control-Allow-Methods":"GET,POST,PATCH,OPTIONS","Access-Control-Allow-Headers":"Content-Type,Authorization","Vary":"Origin"};
const out=(data,status=200)=>Response.json(data,{status,headers});
const norm=v=>String(v||"").trim().normalize("NFKC").replace(/\s+/g," ").toLowerCase();
const makeToken=()=>crypto.randomBytes(32).toString("base64url");
const digest=v=>crypto.createHash("sha256").update(v).digest("hex");
const validPin=v=>/^\d{6}$/.test(String(v||""));
const db=()=>{if(!DB_URL)throw new Error("DATABASE_URL is not available in this Neon Function.");pool ||= new Pool({connectionString:DB_URL,max:5,idleTimeoutMillis:30000,connectionTimeoutMillis:10000});return pool;};
async function hashSecret(value){const salt=crypto.randomBytes(16);const key=await scrypt(value,salt,64);return "scrypt:"+salt.toString("hex")+":"+Buffer.from(key).toString("hex");}
async function verifySecret(value,encoded){if(!encoded||!encoded.startsWith("scrypt:"))return false;const [,salt,hex]=encoded.split(":");const expected=Buffer.from(hex||"","hex");if(!salt||!expected.length)return false;const actual=Buffer.from(await scrypt(value,Buffer.from(salt,"hex"),expected.length));return actual.length===expected.length&&crypto.timingSafeEqual(actual,expected);}
async function identity(req){const auth=req.headers.get("authorization")||"";if(!auth.toLowerCase().startsWith("bearer ")||!AUTH_BASE||!JWKS_URL)return null;try{jwks ||= createRemoteJWKSet(new URL(JWKS_URL));const {payload}=await jwtVerify(auth.slice(7),jwks,{issuer:new URL(AUTH_BASE).origin});return typeof payload.sub==="string"?payload:null;}catch{return null;}}
async function appUser(req){const p=await identity(req);if(!p)return null;const q=await db().query(`select a.id::text,a.email,a.display_name,a.role,a.active,u."emailVerified" as email_verified from public.app_users a join neon_auth."user" u on u.id::text=a.auth_subject where a.auth_subject=$1 limit 1`,[p.sub]);const u=q.rows[0];if(!u||!u.active||!u.email_verified)return null;return {...u,role:String(u.role||"").toLowerCase()};}
async function adminUser(req){const u=await appUser(req);return u&&["admin","owner"].includes(u.role)?u:null;}
async function ownerUser(req){const u=await appUser(req);return u&&u.role==="owner"?u:null;}
async function makeSetupCode(client,staffId,purpose,adminId){const raw=makeToken();await client.query("insert into public.staff_setup_tokens(staff_id,token_hash,purpose,expires_at,created_by) values($1,$2,$3,now()+interval '30 minutes',$4)",[staffId,digest(raw),purpose,adminId]);return raw;}
function limited(req,key,max=20){const ip=req.headers.get("x-forwarded-for")?.split(",")[0]?.trim()||"unknown";const k=key+":"+ip,now=Date.now(),v=attempts.get(k)||{start:now,count:0};if(now-v.start>900000){v.start=now;v.count=0;}v.count++;attempts.set(k,v);return v.count<=max;}
async function readBody(req){try{return await req.json();}catch{return null;}}
export default {async fetch(req){
 const origin=req.headers.get("origin");if(req.method==="OPTIONS")return new Response(null,{status:204,headers});if(origin&&origin!==ORIGIN)return out({error:"Origin not allowed."},403);
 const url=new URL(req.url),path=url.pathname,method=req.method;
 if(method==="GET"&&path==="/health")return out({service:"INET CARENDERIA API",status:"ok",branch:process.env.NEON_BRANCH||"unknown",databaseConfigured:Boolean(DB_URL),authConfigured:Boolean(AUTH_BASE&&JWKS_URL)});
 if(method==="POST"&&path==="/auth/bootstrap-owner"){
  if(!limited(req,"owner-bootstrap",8))return out({error:"Too many setup attempts. Try again later."},429);
  const p=await identity(req);if(!p)return out({error:"Sign in after verifying the Owner email."},401);
  const b=await readBody(req),displayName=String(b?.displayName||"INET CARENDERIA Owner").trim().slice(0,120);
  const auth=await db().query('select id::text,email,name,"emailVerified" as verified from neon_auth."user" where id=$1 limit 1',[p.sub]);
  const user=auth.rows[0];
  if(!user||!user.verified||String(user.email||"").toLowerCase()!==OWNER_EMAIL)return out({error:"Only the verified Owner email can initialize this account."},403);
  const client=await db().connect();
  try{
   await client.query("begin");
   await client.query("select pg_advisory_xact_lock(hashtext('inet-carenderia-owner-bootstrap'))");
   const existing=await client.query("select id::text,auth_subject from public.app_users where role='owner' limit 1");
   if(existing.rowCount&&existing.rows[0].auth_subject!==p.sub){await client.query("rollback");return out({error:"An Owner account is already initialized."},409);}
   if(existing.rowCount){
    await client.query("update public.app_users set email=$2,display_name=$3,active=true,updated_at=now() where id=$1",[existing.rows[0].id,user.email,displayName||user.name||"INET CARENDERIA Owner"]);
   }else{
    await client.query("insert into public.app_users(email,display_name,role,active,auth_subject) values($1,$2,'owner',true,$3)",[user.email,displayName||user.name||"INET CARENDERIA Owner",p.sub]);
   }
   await client.query("commit");
   const result=await appUser(req);
   return result?out({ok:true,user:{id:result.id,email:result.email,name:result.display_name,role:result.role}}):out({error:"Owner account was created but the verified session could not be confirmed."},401);
  }catch(e){await client.query("rollback");throw e;}finally{client.release();}
 }
 if(method==="GET"&&path==="/auth/me"){const u=await appUser(req);return u?out({authenticated:true,user:{id:u.id,email:u.email,name:u.display_name,role:u.role}}):out({error:"Unauthorized."},401);}
 if(!["GET","POST","PATCH"].includes(method))return out({error:"Method not allowed."},405);
 if(!DB_URL)return out({error:"Secure database connection is not configured."},503);
 try{
  if(method==="GET"&&path==="/admin/staff"){
   const a=await adminUser(req);if(!a)return out({error:"Admin/Owner authentication required."},403);
   const q=await db().query("select id::text,registered_name,username_normalized,active,setup_status,created_at,last_login_at from public.staff_accounts order by registered_name");
   return out({staff:q.rows});
  }
  if(method==="POST"&&path==="/admin/staff"){
   const a=await adminUser(req);if(!a)return out({error:"Admin/Owner authentication required."},403);
   const body=await readBody(req),name=String(body?.registeredName||"").trim().replace(/\s+/g," ");
   if(name.length<2||name.length>120)return out({error:"Invalid registered name."},400);
   const client=await db().connect();try{await client.query("begin");
    const q=await client.query("insert into public.staff_accounts(registered_name,username_normalized,created_by) values($1,$2,$3) returning id::text,registered_name,setup_status",[name,norm(name),a.id]);
    const code=await makeSetupCode(client,q.rows[0].id,"initial_setup",a.id);
    await client.query("insert into public.staff_security_events(staff_id,actor_admin_id,event_type) values($1,$2,'staff_registered')",[q.rows[0].id,a.id]);
    await client.query("commit");return out({staff:q.rows[0],oneTimeSetupCode:code},201);
   }catch(e){await client.query("rollback");if(e.code==="23505")return out({error:"May existing Staff account na gamit ang username na ito."},409);throw e;}finally{client.release();}
  }
  const usernameMatch=path.match(/^\/admin\/staff\/([^/]+)\/username$/);
  if(method==="PATCH"&&usernameMatch){
   const a=await ownerUser(req);if(!a)return out({error:"Verified Owner account required to change Staff usernames."},403);
   const body=await readBody(req),username=String(body?.username||"").trim().replace(/\s+/g," ");
   if(username.length<2||username.length>120)return out({error:"Username must be 2 to 120 characters."},400);
   const q=await db().query("update public.staff_accounts set username_normalized=$2,updated_at=now() where id=$1::uuid returning id::text,registered_name,username_normalized",[usernameMatch[1],norm(username)]);
   if(!q.rowCount)return out({error:"Staff account not found."},404);
   await db().query("insert into public.staff_security_events(staff_id,actor_admin_id,event_type,event_detail) values($1,$2,'staff_username_changed',jsonb_build_object('username', $3))",[usernameMatch[1],a.id,norm(username)]);
   return out({ok:true,staff:q.rows[0]});
  }
  if(method==="POST"&&path==="/staff/activate"){
   if(!limited(req,"activate",8))return out({error:"Too many attempts. Try again later."},429);
   const b=await readBody(req),username=norm(b?.username),code=String(b?.setupCode||""),password=String(b?.password||""),pin=String(b?.pin||"");
   if(!username||code.length<20||password.length<10||!validPin(pin))return out({error:"Registered name, setup code, 10+ character password and six-digit PIN are required."},400);
   const client=await db().connect();try{await client.query("begin");
    const q=await client.query("select s.id::text,t.id::text token_id from public.staff_accounts s join public.staff_setup_tokens t on t.staff_id=s.id where s.username_normalized=$1 and s.active=true and s.setup_status='pending' and t.purpose='initial_setup' and t.token_hash=$2 and t.consumed_at is null and t.expires_at>now() for update of s,t",[username,digest(code)]);
    if(!q.rowCount){await client.query("rollback");return out({error:"Invalid or expired setup code. Contact Admin/Owner."},403);}
    await client.query("update public.staff_accounts set password_hash=$2,pin_hash=$3,setup_status='active',updated_at=now() where id=$1",[q.rows[0].id,await hashSecret(password),await hashSecret(pin)]);
    await client.query("update public.staff_setup_tokens set consumed_at=now() where id=$1",[q.rows[0].token_id]);
    await client.query("insert into public.staff_security_events(staff_id,event_type) values($1,'staff_first_setup_completed')",[q.rows[0].id]);
    await client.query("commit");return out({ok:true});
   }catch(e){await client.query("rollback");throw e;}finally{client.release();}
  }
  if(method==="POST"&&path==="/staff/login/password"){
   if(!limited(req,"login",20))return out({error:"Too many login attempts. Try again later."},429);
   const b=await readBody(req),username=norm(b?.username),password=String(b?.password||"");
   if(!username||!password)return out({error:"Enter your registered username and password."},400);
   const q=await db().query("select id::text,password_hash,setup_status,active from public.staff_accounts where username_normalized=$1",[username]),s=q.rows[0];
   if(!s||!s.active||s.setup_status!=="active"||!(await verifySecret(password,s.password_hash)))return out({error:"Incorrect username/password or account is not active."},401);
   const challenge=makeToken();await db().query("insert into public.staff_auth_sessions(staff_id,token_hash,stage,expires_at) values($1,$2,'pin_pending',now()+interval '5 minutes')",[s.id,digest(challenge)]);
   return out({pinRequired:true,challengeToken:challenge,expiresInSeconds:300});
  }
  if(method==="POST"&&path==="/staff/login/pin"){
   if(!limited(req,"pin",20))return out({error:"Too many PIN attempts. Try again later."},429);
   const b=await readBody(req),challenge=String(b?.challengeToken||""),pin=String(b?.pin||"");if(!challenge||!validPin(pin))return out({error:"Enter the six-digit PIN."},400);
   const client=await db().connect();try{await client.query("begin");
    const q=await client.query("select a.id::text session_id,a.staff_id::text,s.pin_hash,s.registered_name from public.staff_auth_sessions a join public.staff_accounts s on s.id=a.staff_id where a.token_hash=$1 and a.stage='pin_pending' and a.expires_at>now() and s.active=true and s.setup_status='active' for update",[digest(challenge)]);
    if(!q.rowCount||!(await verifySecret(pin,q.rows[0]?.pin_hash))){if(q.rowCount)await client.query("delete from public.staff_auth_sessions where id=$1",[q.rows[0].session_id]);await client.query("commit");return out({error:"Incorrect PIN. Please log in again."},401);}
    const staffId=q.rows[0].staff_id,session=makeToken();
    await client.query("delete from public.staff_auth_sessions where id=$1",[q.rows[0].session_id]);
    await client.query("insert into public.staff_auth_sessions(staff_id,token_hash,stage,expires_at) values($1,$2,'authenticated',now()+interval '12 hours')",[staffId,digest(session)]);
    await client.query("update public.staff_accounts set last_login_at=now() where id=$1",[staffId]);
    await client.query("insert into public.staff_security_events(staff_id,event_type) values($1,'staff_login')",[staffId]);
    await client.query("commit");return out({ok:true,sessionToken:session,expiresInHours:12,staff:{id:staffId,name:q.rows[0].registered_name}});
   }catch(e){await client.query("rollback");throw e;}finally{client.release();}
  }
  if(method==="POST"&&path==="/staff/reset-credentials"){
   if(!limited(req,"reset",8))return out({error:"Too many reset attempts. Try again later."},429);
   const b=await readBody(req),username=norm(b?.username),code=String(b?.resetCode||""),password=String(b?.password||""),pin=String(b?.pin||"");
   if(!username||code.length<20||password.length<10||!validPin(pin))return out({error:"Registered name, reset code, 10+ character password and six-digit PIN are required."},400);
   const client=await db().connect();try{await client.query("begin");
    const q=await client.query("select s.id::text,t.id::text token_id from public.staff_accounts s join public.staff_setup_tokens t on t.staff_id=s.id where s.username_normalized=$1 and s.active=true and s.setup_status='reset_required' and t.purpose='credential_reset' and t.token_hash=$2 and t.consumed_at is null and t.expires_at>now() for update of s,t",[username,digest(code)]);
    if(!q.rowCount){await client.query("rollback");return out({error:"Invalid or expired reset approval."},403);}
    await client.query("update public.staff_accounts set password_hash=$2,pin_hash=$3,setup_status='active',updated_at=now() where id=$1",[q.rows[0].id,await hashSecret(password),await hashSecret(pin)]);
    await client.query("update public.staff_setup_tokens set consumed_at=now() where id=$1",[q.rows[0].token_id]);
    await client.query("insert into public.staff_security_events(staff_id,event_type) values($1,'staff_credentials_reset_completed')",[q.rows[0].id]);
    await client.query("commit");return out({ok:true});
   }catch(e){await client.query("rollback");throw e;}finally{client.release();}
  }
  const resetMatch=path.match(/^\/admin\/staff\/([^/]+)\/reset$/);
  if(method==="POST"&&resetMatch){
   const a=await adminUser(req);if(!a)return out({error:"Admin/Owner authentication required."},403);
   const client=await db().connect();try{await client.query("begin");
    const q=await client.query("select id::text from public.staff_accounts where id=$1::uuid and active=true for update",[resetMatch[1]]);
    if(!q.rowCount){await client.query("rollback");return out({error:"Staff account not found."},404);}
    await client.query("update public.staff_accounts set setup_status='reset_required',password_hash=null,pin_hash=null,updated_at=now() where id=$1",[resetMatch[1]]);
    await client.query("delete from public.staff_auth_sessions where staff_id=$1",[resetMatch[1]]);
    const code=await makeSetupCode(client,resetMatch[1],"credential_reset",a.id);
    await client.query("insert into public.staff_security_events(staff_id,actor_admin_id,event_type) values($1,$2,'staff_credentials_reset_approved')",[resetMatch[1],a.id]);
    await client.query("commit");return out({ok:true,oneTimeResetCode:code});
   }catch(e){await client.query("rollback");throw e;}finally{client.release();}
  }
  if(method==="POST"&&path==="/staff/logout"){
   const t=(req.headers.get("authorization")||"").replace(/^Bearer\s+/i,"");if(t)await db().query("delete from public.staff_auth_sessions where token_hash=$1 and stage='authenticated'",[digest(t)]);return out({ok:true});
  }
  if(method==="GET"&&path==="/staff/me"){
   const t=(req.headers.get("authorization")||"").replace(/^Bearer\s+/i,"");if(!t)return out({error:"Login required."},401);
   const q=await db().query("select s.id::text,s.registered_name from public.staff_auth_sessions a join public.staff_accounts s on s.id=a.staff_id where a.token_hash=$1 and a.stage='authenticated' and a.expires_at>now() and s.active=true and s.setup_status='active'",[digest(t)]);
   return q.rowCount?out({authenticated:true,staff:{id:q.rows[0].id,name:q.rows[0].registered_name}}):out({error:"Session expired."},401);
  }
  return out({error:"Not found."},404);
 }catch(error){return out({error:"Internal server error.",detail:error?.message||"Unexpected error."},500);}
}};
