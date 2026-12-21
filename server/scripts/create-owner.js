import "dotenv/config";
import readline from "node:readline";
import { stdin as input, stdout as output } from "node:process";
import argon2 from "argon2";
import { pool } from "../src/db.js";

function hiddenQuestion(prompt) {
  return new Promise((resolve) => {
    output.write(prompt);
    let value = "";
    const wasRaw = Boolean(input.isRaw);
    if (input.isTTY && input.setRawMode) input.setRawMode(true);
    input.resume();
    const onData = (chunk) => {
      const text = chunk.toString("utf8");
      for (const ch of text) {
        if (ch === "\\u0003") { cleanup(); process.exit(130); }
        if (ch === "\\r" || ch === "\\n") { cleanup(); output.write("\\n"); resolve(value); return; }
        if (ch === "\\u007f" || ch === "\\b") value = value.slice(0,-1);
        else if (ch >= "0" && ch <= "9" && value.length < 6) value += ch;
      }
    };
    const cleanup = () => {
      input.off("data",onData);
      if (input.isTTY && input.setRawMode) input.setRawMode(wasRaw);
      input.pause();
    };
    input.on("data",onData);
  });
}
const rl=readline.createInterface({input,output});
try {
  const username=(await rl.question("Owner username: ")).trim().toLowerCase();
  const password=await rl.question("Owner password (minimum 14 characters): ");
  rl.close();
  const pin=await hiddenQuestion("Owner six-digit PIN (input hidden): ");
  if(!/^[a-z0-9._-]{3,80}$/.test(username))throw new Error("Username must be 3-80 chars: a-z, 0-9, dot, underscore, hyphen.");
  if(password.length<14||password.length>128)throw new Error("Password must be 14-128 characters.");
  if(!/^\\d{6}$/.test(pin))throw new Error("PIN must be exactly six digits.");
  const passwordHash=await argon2.hash(password,{type:argon2.argon2id,memoryCost:19456,timeCost:2,parallelism:1});
  const pinHash=await argon2.hash(pin,{type:argon2.argon2id,memoryCost:19456,timeCost:2,parallelism:1});
  await pool.query("INSERT INTO app_users(username,password_hash,pin_hash,role) VALUES($1,$2,$3,'owner')",[username,passwordHash,pinHash]);
  console.log("Owner account created with password and six-digit PIN. Store both securely; they cannot be retrieved.");
} finally { if(!rl.closed)rl.close(); await pool.end(); }
