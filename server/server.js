import express from "express";
import pg from "pg";
import crypto from "node:crypto";
import { promisify } from "node:util";
const { Pool } = pg;
const scrypt = promisify(crypto.scrypt);
const app = express();
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: true } });
const PORT = Number(process.env.PORT || 3000);
const COOKIE = "inet_care_session";
const SESSION_HOURS = 8;
const PREAUTH_MINUTES = 5;
const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 15;
const BOOTSTRAP_ENABLED = process.env.BOOTSTRAP_ADMIN_ENABLED === "true";
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(express.json({ limit: "16kb" }));
const origins = (process.env.APP_ORIGINS || "").split(",").map(x => x.trim()).filter(Boolean);
app.use((req,res,next) => { const origin=req.get("origin"); if(origin && !origins.includes(origin) && origin !== "https://"+req.get("host") && origin !== "http://"+req.get("host")) return res.status(403).json({error:"Origin not allowed"}); if(origin){res.setHeader("Access-Control-Allow-Origin",origin);res.setHeader("Vary","Origin");res.setHeader("Access-Control-Allow-Credentials","true");res.setHeader("Access-Control-Allow-Headers","Content-Type");res.setHeader("Access-Control-Allow-Methods","GET,POST,OPTIONS");} if(req.method==="OPTIONS") return res.sendStatus(204); next(); });
app.use((req,_res,next) => { const raw=req.headers.cookie||""; const pair=raw.split(";").map(x=>x.trim()).find(x=>x.startsWith(COOKIE+"=")); req.cookies=pair?{[COOKIE]:decodeURIComponent(pair.slice(COOKIE.length+1))}:{}; next(); });
const digest = value => crypto.createHash("sha256").update(value).digest("hex");
const token = () => crypto.randomBytes(32).toString("base64url");
async function hashSecret(value){const salt=crypto.randomBytes(16);const key=await scrypt(value,salt,64,{N:16384,r:8,p:1});return "scrypt:"+salt.toString("hex")+":"+Buffer.from(key).toString("hex");}
async function verifySecret(value,encoded){if(!encoded||!encoded.startsWith("scrypt:"))return false;const p=encoded.split(":");const expected=Buffer.from(p[2]||"","hex");if(!p[1]||expected.length!==64)return false;const actual=Buffer.from(await scrypt(value,Buffer.from(p[1],"hex"),64,{N:16384,r:8,p:1}));return crypto.timingSafeEqual(actual,expected);}
function setCookie(res,value,seconds){const parts=[COOKIE+"="+encodeURIComponent(value),"Max-Age="+Math.max(0,Math.floor(seconds)),"Path=/","HttpOnly","SameSite=Lax"];if(process.env.NODE_ENV==="production")parts.push("Secure");res.setHeader("Set-Cookie",parts.join("; "));}
function clearCookie(res){setCookie(res,"",0);}
async function audit(userId,event,details={}){await pool.query("insert into security_audit_logs(user_id,event,details) values($1,$2,$3)",[userId,event,details]);}
async function createSession(userId,stage){const value=token();const mins=stage==="authenticated"?SESSION_HOURS*60:PREAUTH_MINUTES;await pool.query("insert into auth_sessions(user_id,token_hash,stage,expires_at) values($1,$2,$3,now()+($4*interval '1 minute'))",[userId,digest(value),stage,mins]);return {value,mins};}
async function sessionFor(req){const value=req.cookies[COOKIE];if(!value)return null;const q=await pool.query("select s.id session_id,s.user_id,s.stage,s.expires_at,u.username,u.display_name,u.role,u.active,u.must_change_credentials,u.must_set_pin from auth_sessions s join app_users u on u.id=s.user_id where s.token_hash=$1 and s.expires_at>now()",[digest(value)]);const row=q.rows[0];return row&&row.active?row:null;}
async function replaceSession(res,userId,stage){const s=await createSession(userId,stage);setCookie(res,s.value,s.mins*60);return s;}
app.use(express.static("public"));
app.get("/api/health",(_req,res)=>res.json({ok:true,service:"inet-carenderia-auth"}));
app.post("/api/auth/login",async(req,res)=>{
 const username=String(req.body?.username||"").trim().toLowerCase();const password=String(req.body?.password||"");
 if(!username||!password||username.length>80||password.length>200)return res.status(400).json({error:"Enter username and password."});
 let q=await pool.query("select id,username,display_name,role,active,password_hash,pin_hash,failed_login_attempts,locked_until,must_change_credentials,must_set_pin from app_users where lower(username)=$1 limit 1",[username]);let user=q.rows[0];
 if(!user&&username==="admin"&&password==="admin"&&BOOTSTRAP_ENABLED){
  const owner=await pool.query("select id from app_users where role in ('owner','admin') limit 1");
  if(owner.rowCount===0){const ph=await hashSecret("admin");const made=await pool.query("insert into app_users(email,display_name,role,username,password_hash,must_change_credentials,must_set_pin) values('owner-bootstrap@inet.invalid','INET CARENDERIA Owner','owner','admin',$1,true,true) returning id,username,display_name,role,active,password_hash,pin_hash,failed_login_attempts,locked_until,must_change_credentials,must_set_pin",[ph]);user=made.rows[0];await audit(user.id,"bootstrap_owner_created");}
 }
 const locked=user?.locked_until&&new Date(user.locked_until)>new Date();const valid=user&&user.active&&!locked&&await verifySecret(password,user.password_hash);
 if(!valid){if(user){const n=Number(user.failed_login_attempts||0)+1;await pool.query("update app_users set failed_login_attempts=$2,locked_until=case when $2 >= $3 then now()+($4*interval '1 minute') else locked_until end where id=$1",[user.id,n,MAX_ATTEMPTS,LOCK_MINUTES]);await audit(user.id,"login_failed");}return res.status(401).json({error:"Invalid username or password."});}
 await pool.query("update app_users set failed_login_attempts=0,locked_until=null,last_login_at=now() where id=$1",[user.id]);
 const stage=user.must_change_credentials?"credentials_pending":user.must_set_pin?"pin_setup_pending":(user.role==="owner"||user.role==="admin")?"pin_pending":"authenticated";
 const s=await replaceSession(res,user.id,stage);await audit(user.id,"login_password_accepted",{next:stage});
 res.json({ok:true,next:stage,displayName:user.display_name,role:user.role});
});
app.post("/api/auth/setup-credentials",async(req,res)=>{
 const s=await sessionFor(req);if(!s||s.stage!=="credentials_pending")return res.status(401).json({error:"First-run setup session expired. Sign in again."});
 const username=String(req.body?.username||"").trim();const password=String(req.body?.password||"");const confirm=String(req.body?.confirmPassword||"");
 if(!/^[A-Za-z0-9._-]{4,32}$/.test(username))return res.status(400).json({error:"Username must be 4 to 32 characters (letters, numbers, dot, underscore, hyphen)."});
 if(password.length<10||password.length>200||password!==confirm)return res.status(400).json({error:"Use a matching password of at least 10 characters."});
 if(username.toLowerCase()==="admin"||password.toLowerCase()==="admin")return res.status(400).json({error:"Choose a new username and password; the default cannot be reused."});
 const ph=await hashSecret(password);
 try{await pool.query("update app_users set username=$2,password_hash=$3,must_change_credentials=false,must_set_pin=true,updated_at=now() where id=$1",[s.user_id,username,ph]);}catch(e){if(e.code==="23505")return res.status(409).json({error:"That username is already in use."});throw e;}
 await pool.query("delete from auth_sessions where user_id=$1",[s.user_id]);const ns=await replaceSession(res,s.user_id,"pin_setup_pending");await audit(s.user_id,"first_credentials_changed");res.json({ok:true,next:"pin_setup"});
});
app.post("/api/auth/setup-pin",async(req,res)=>{
 const s=await sessionFor(req);if(!s||s.stage!=="pin_setup_pending")return res.status(401).json({error:"PIN setup session expired. Sign in again."});
 const pin=String(req.body?.pin||"");const confirm=String(req.body?.confirmPin||"");if(!/^\d{6}$/.test(pin)||pin!==confirm)return res.status(400).json({error:"Enter and confirm the same six-digit PIN."});
 const ph=await hashSecret(pin);await pool.query("update app_users set pin_hash=$2,must_set_pin=false,updated_at=now() where id=$1",[s.user_id,ph]);
 await pool.query("delete from auth_sessions where user_id=$1",[s.user_id]);await replaceSession(res,s.user_id,"authenticated");await audit(s.user_id,"first_pin_set");res.json({ok:true,next:"admin_dashboard"});
});
app.post("/api/auth/pin",async(req,res)=>{
 const s=await sessionFor(req);if(!s||s.stage!=="pin_pending"||!["owner","admin"].includes(s.role)){clearCookie(res);return res.status(401).json({error:"Please sign in again."});}
 const pin=String(req.body?.pin||"");const q=await pool.query("select pin_hash from app_users where id=$1 and active=true",[s.user_id]);const valid=/^\d{6}$/.test(pin)&&await verifySecret(pin,q.rows[0]?.pin_hash);
 if(!valid){await pool.query("delete from auth_sessions where id=$1",[s.session_id]);await audit(s.user_id,"pin_failed_session_revoked");clearCookie(res);return res.status(401).json({error:"Incorrect PIN. Sign in again."});}
 await pool.query("update auth_sessions set stage='authenticated',expires_at=now()+($2*interval '1 hour'),last_seen_at=now() where id=$1",[s.session_id,SESSION_HOURS]);await audit(s.user_id,"pin_accepted");setCookie(res,req.cookies[COOKIE],SESSION_HOURS*3600);res.json({ok:true,next:"admin_dashboard"});
});
app.post("/api/auth/logout",async(req,res)=>{const v=req.cookies[COOKIE];if(v)await pool.query("delete from auth_sessions where token_hash=$1",[digest(v)]);clearCookie(res);res.json({ok:true});});
app.get("/api/auth/me",async(req,res)=>{const s=await sessionFor(req);if(!s||s.stage!=="authenticated")return res.status(401).json({authenticated:false,next:s?.stage||"login"});res.json({authenticated:true,username:s.username,displayName:s.display_name,role:s.role});});
app.use((err,_req,res,_next)=>{console.error("Request failed",err?.message||"unknown");res.status(500).json({error:"Server error."});});
app.listen(PORT,()=>console.log("INET CARENDERIA auth API listening on "+PORT));
