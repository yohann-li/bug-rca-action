export function invoiceCents(lineCents, feePercent) {
  return lineCents.reduce(
    (total, cents) => total + cents + Math.round(cents * feePercent / 100),
    0,
  );
}
