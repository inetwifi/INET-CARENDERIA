import "dotenv/config";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import argon2 from "argon2";
import { pool } from "../src/db.js";
const rl = readline.createInterface({ input, output });
try {
  const username = (await rl.question("Owner username: ")).trim().toLowerCase();
  const password = await rl.question("Owner password (minimum 14 characters): ");
  if (!/^[a-z0-9._-]{3,80}$/.test(username)) throw new Error("Username must be 3-80 chars: a-z, 0-9, dot, underscore, hyphen.");
  if (password.length < 14 || password.length > 128) throw new Error("Password must be 14-128 characters.");
  const hash = await argon2.hash(password, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
  await pool.query("INSERT INTO app_users(username,password_hash,role) VALUES($1,$2,'owner')", [username,hash]);
  console.log("Owner account created. Store the password safely; it cannot be retrieved.");
} finally { rl.close(); await pool.end(); }
