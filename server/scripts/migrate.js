import "dotenv/config";
import fs from "node:fs/promises";
import { pool } from "../src/db.js";
try {
  for (const name of ["001_security.sql", "002_security_alerts.sql", "002_six_digit_pin.sql"]) {
    const sql = await fs.readFile(new URL(`../migrations/${name}`, import.meta.url), "utf8");
    await pool.query(sql);
    console.log(`Applied ${name}`);
  }
} finally { await pool.end(); }
