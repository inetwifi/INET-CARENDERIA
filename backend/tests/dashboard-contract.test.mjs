import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
const start = html.indexOf('<section id="dashboard"');
const end = html.indexOf("</section>", start);
assert.ok(start >= 0 && end > start, "Admin dashboard section must exist");
const dashboard = html.slice(start, end);

test("V3 dashboard retains the live metric and panel bindings", () => {
  for (const id of ["today", "clock", "dashSales", "dashSold", "dashRequests", "dashLow", "topMenu", "recentRequests", "backupStatus"]) {
    assert.ok(dashboard.includes(`id="${id}"`), `Missing dashboard binding: ${id}`);
  }
});

test("V3 dashboard exposes the approved module set without placeholder tiles", () => {
  for (const label of ["POS Sales", "Inventory / Stocks", "Stock Orders", "Order Approval", "Menu / Paninda", "Sales Reports", "Staff Management", "Reports & Export"]) {
    assert.ok(dashboard.includes(label), `Missing module: ${label}`);
  }
  assert.doesNotMatch(dashboard, /Module setup required|Temporary Calculator/);
});

test("Admin-only and Staff-only module permissions remain marked", () => {
  assert.match(dashboard, /class="v3-module admin-only" onclick="go\('orders'\)"/);
  assert.match(dashboard, /class="v3-module staff-only" onclick="go\('orders'\)"/);
  assert.match(dashboard, /class="panel admin-only" id="dataBackupPanel"/);
});

test("Customer storefront remains separate from the Admin dashboard", () => {
  assert.ok(html.indexOf('<section id="store"') >= 0);
  assert.ok(html.indexOf('<section id="dashboard"') > html.indexOf('<section id="store"'));
  assert.match(html, /function go\(id\)\{if\(document\.getElementById\('role'\)\.value==='Customer'&&id!=='store'\)id='store'/);
});
