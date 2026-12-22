import { createRemoteJWKSet, jwtVerify } from "jose";
import { neon } from "@neondatabase/serverless";
const ORIGIN = "https://inetwifi.github.io";
const AUTH_BASE = process.env.NEON_AUTH_BASE_URL;
const JWKS_URL = process.env.NEON_AUTH_JWKS_URL;
const DB_URL = process.env.DATABASE_URL;
let jwks, sql;
const headers = {"Access-Control-Allow-Origin":ORIGIN,"Access-Control-Allow-Methods":"GET,POST,OPTIONS","Access-Control-Allow-Headers":"Content-Type,Authorization","Vary":"Origin"};
const out=(data,status=200)=>Response.json(data,{status,headers});
const database=()=>{if(!DB_URL)throw new Error("DATABASE_URL was not injected by Neon.");sql ||= neon(DB_URL);return sql;};
async function getIdentity(request){
 const auth=request.headers.get("authorization")||"";
 if(!auth.toLowerCase().startsWith("bearer ")||!AUTH_BASE||!JWKS_URL)return null;
 try{jwks ||= createRemoteJWKSet(new URL(JWKS_URL));const {payload}=await jwtVerify(auth.slice(7),jwks,{issuer:new URL(AUTH_BASE).origin});return typeof payload.sub==="string"?payload:null;}catch{return null;}
}
export default {async fetch(request){
 const origin=request.headers.get("origin");
 if(request.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(origin&&origin!==ORIGIN)return out({error:"Origin not allowed."},403);
 const url=new URL(request.url);
 if(request.method==="GET"&&url.pathname==="/health")return out({service:"INET CARENDERIA API",status:"ok",branch:process.env.NEON_BRANCH||"unknown",databaseConfigured:Boolean(DB_URL),authConfigured:Boolean(AUTH_BASE&&JWKS_URL)});
 if(request.method==="GET"&&url.pathname==="/auth/me"){
  const identity=await getIdentity(request);if(!identity)return out({error:"Unauthorized."},401);
  try{const rows=await database()`select id::text,display_name,role,active from public.app_users where id::text=${identity.sub} limit 1`;
   if(!rows.length||!rows[0].active)return out({error:"Account not authorized."},403);
   return out({authenticated:true,user:{id:rows[0].id,name:rows[0].display_name,role:rows[0].role}});
  }catch(error){return out({error:"Account lookup failed.",detail:error?.message||"Database error."},503);}
 }
 return out({error:"Not found."},404);
}};
