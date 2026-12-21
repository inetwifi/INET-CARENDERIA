import "dotenv/config";
import fs from "node:fs/promises";
import { pool } from "../src/db.js";
try {
  const sql = await fs.readFile(new URL("../migrations/001_security.sql", import.meta.url), "utf8");
  await pool.query(sql);
  console.log("Security schema migration completed.");
} finally { await pool.end(); }
