export function calculateInventoryMovement(currentValue, amountValue, movementType) {
  const current = Number(currentValue ?? 0);
  const amount = Number(amountValue);
  if (!Number.isFinite(current) || current < 0) throw new RangeError("Current inventory must be a non-negative number.");
  if (!Number.isFinite(amount) || amount <= 0) throw new RangeError("Movement quantity must be greater than zero.");
  if (!["stock_in", "stock_out", "adjustment"].includes(movementType)) throw new TypeError("Unsupported inventory movement type.");
  const nextQuantity = movementType === "stock_in"
    ? current + amount
    : movementType === "stock_out"
      ? current - amount
      : amount;
  if (nextQuantity < 0) throw new RangeError("Insufficient stock.");
  return {
    nextQuantity,
    quantityDelta: movementType === "stock_in"
      ? amount
      : movementType === "stock_out"
        ? -amount
        : nextQuantity - current
  };
}
