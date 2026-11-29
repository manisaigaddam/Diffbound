import { createHash } from 'node:crypto';

export const encode = (value) => JSON.stringify(value, (_, field) => typeof field === 'bigint' ? field.toString() : field, 2);
export const digest = (value) => createHash('sha256').update(value).digest('hex');

export function parseFixture(value) {
  const { id, decimals, transfer, invoiceDue, supply, maxFee, baselineBps, candidateBps, accounting, maxComputeIncrease } = value ?? {};
  const amount = (field) => typeof field === 'string' && /^(0|[1-9]\d{0,19})$/.test(field) && BigInt(field) <= 2n ** 64n - 1n;
  const inRange = (number, max) => Number.isInteger(number) && number >= 0 && number <= max;
  if (id !== 'token-2022-transfer-fee' || !inRange(decimals, 9) ||
      ![transfer, supply, maxFee].every(amount) || BigInt(transfer) === 0n ||
      (invoiceDue !== undefined && (!amount(invoiceDue) || BigInt(invoiceDue) === 0n)) ||
      BigInt(supply) < 2n * BigInt(transfer) ||
      ![baselineBps, candidateBps].every((bps) => inRange(bps, 10_000)) ||
      !['gross', 'net'].includes(accounting) || !inRange(maxComputeIncrease, 1_400_000)) {
    throw new Error('Invalid Token-2022 fixture. See scenarios/transfer-fee.json for its fields and types.');
  }
  return { id, decimals, transfer, ...(invoiceDue === undefined ? {} : { invoiceDue }), supply, maxFee,
    baselineBps, candidateBps, accounting, maxComputeIncrease };
}

export function reconcile(run, due, accounting) {
  const invoiceCredit = accounting === 'net' ? run.merchant.spendableCredit : run.merchant.debit;
  const sharesIssued = accounting === 'net' ? run.vault.spendableCredit : run.vault.debit;
  const invoicePaid = invoiceCredit >= due;
  const payment = {
    due,
    spendableCredit: run.merchant.spendableCredit,
    invoicePaid,
    pass: invoicePaid === (run.merchant.spendableCredit >= due),
  };
  const deposit = {
    spendableCredit: run.vault.spendableCredit,
    sharesIssued,
    pass: sharesIssued === run.vault.spendableCredit,
  };
  return { payment, deposit, pass: payment.pass && deposit.pass };
}

export function evaluateGate(fixture, baseline, candidate, tokenProgram, baselineResult) {
  const accounting = reconcile(candidate, BigInt(fixture.invoiceDue ?? fixture.transfer), fixture.accounting);
  const snapshot = {
    coherent: baseline.clock.slot === candidate.clock.slot &&
      baseline.clock.epoch === candidate.clock.epoch &&
      baseline.clock.hash === candidate.clock.hash &&
      baseline.startBalancesHash === candidate.startBalancesHash,
    expectedDifference: 'Only the mint fee policy varies between branches.',
  };
  const workflows = [['invoice', 'merchant'], ['vault', 'vault']].map(([id, key]) => {
    const before = baseline[key];
    const after = candidate[key];
    const programs = [...new Set([...before.programs, ...after.programs])].sort();
    const measured = programs.includes(tokenProgram) &&
      [before.computeUnits, after.computeUnits].every((units) => typeof units === 'bigint' && units > 0n);
    const delta = measured ? after.computeUnits - before.computeUnits : null;
    return {
      id, programs, impacted: programs.includes(tokenProgram),
      beforeUnits: before.computeUnits, afterUnits: after.computeUnits, delta,
      computePass: measured ? delta <= BigInt(fixture.maxComputeIncrease) : null,
      accountingPass: id === 'invoice' ? accounting.payment.pass : accounting.deposit.pass,
    };
  });
  const status = !snapshot.coherent || workflows.some(({ computePass }) => computePass === null)
    ? 'inconclusive'
    : baselineResult.pass && workflows.every(({ computePass, accountingPass }) => computePass && accountingPass)
      ? 'pass' : 'fail';
  return {
    status, accounting: fixture.accounting,
    change: { program: tokenProgram, field: 'transferFeeBasisPoints', before: fixture.baselineBps, after: fixture.candidateBps },
    snapshot, maxComputeIncrease: fixture.maxComputeIncrease, workflows,
  };
}
