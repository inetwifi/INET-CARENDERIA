import test from "node:test";
import assert from "node:assert/strict";
import { calculateInventoryMovement } from "../inventory-ledger.mjs";

test("stock-in increases on-hand and records a positive ledger delta", () => {
  assert.deepEqual(calculateInventoryMovement(10, 4, "stock_in"), { nextQuantity: 14, quantityDelta: 4 });
});

test("stock-out decreases on-hand and records a negative ledger delta", () => {
  assert.deepEqual(calculateInventoryMovement(10, 4, "stock_out"), { nextQuantity: 6, quantityDelta: -4 });
});

test("adjustment records the signed difference from previous on-hand", () => {
  assert.deepEqual(calculateInventoryMovement(10, 7, "adjustment"), { nextQuantity: 7, quantityDelta: -3 });
  assert.deepEqual(calculateInventoryMovement(10, 13, "adjustment"), { nextQuantity: 13, quantityDelta: 3 });
});

test("stock-out cannot produce negative inventory", () => {
  assert.throws(() => calculateInventoryMovement(2, 3, "stock_out"), /Insufficient stock/);
});

test("invalid quantity and movement type are rejected", () => {
  assert.throws(() => calculateInventoryMovement(2, 0, "stock_in"), /greater than zero/);
  assert.throws(() => calculateInventoryMovement(2, 1, "unknown"), /Unsupported inventory movement type/);
});
