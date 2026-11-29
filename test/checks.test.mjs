import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { evaluateGate, parseFixture, reconcile } from '../src/checks.mjs';

const fixture = parseFixture(JSON.parse(readFileSync(new URL('../scenarios/transfer-fee.json', import.meta.url), 'utf8')));
const program = 'test-token-program';
const branch = (fee, computeUnits = 100n) => {
  const transfer = { debit: 10_000n, spendableCredit: 10_000n - fee, computeUnits, programs: [program] };
  return { merchant: transfer, vault: transfer, clock: { slot: 7n, epoch: 1n, hash: 'clock' }, startBalancesHash: 'accounts' };
};
const baseline = branch(0n);
const candidate = branch(500n);
const gate = (settings, after) => evaluateGate(settings, baseline, after, program, reconcile(baseline, 10_000n, settings.accounting));

test('gross accounting misstates the invoice and deposit when fees are withheld', () => {
  assert.equal(gate({ ...fixture, accounting: 'gross' }, candidate).status, 'fail');
  assert.equal(gate(fixture, candidate).status, 'pass');
  const corrected = reconcile(candidate, 10_000n, 'net');
  assert.equal(corrected.payment.invoicePaid, false);
  assert.equal(corrected.deposit.sharesIssued, 9500n);
});

test('a compute-unit regression blocks a release even when accounting passes', () => {
  const result = gate(fixture, branch(500n, 100n + BigInt(fixture.maxComputeIncrease) + 1n));
  assert.equal(result.status, 'fail');
  assert.ok(result.workflows.every(({ computePass, accountingPass }) => !computePass && accountingPass));
});

test('a different starting slot, account hash, or missing measurement is inconclusive', () => {
  assert.equal(gate(fixture, { ...candidate, clock: { ...candidate.clock, slot: 8n } }).status, 'inconclusive');
  assert.equal(gate(fixture, { ...candidate, startBalancesHash: 'different' }).status, 'inconclusive');
  assert.equal(gate(fixture, branch(500n, 0n)).status, 'inconclusive');
});

test('invalid amounts, insufficient supply, and invalid fee policies are rejected', () => {
  for (const change of [{ transfer: '0' }, { supply: '19999' }, { candidateBps: 10_001 }, { maxFee: '18446744073709551616' }]) {
    assert.throws(() => parseFixture({ ...fixture, ...change }), /Invalid Token-2022 fixture/);
  }
});
