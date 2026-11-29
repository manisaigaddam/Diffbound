import assert from 'node:assert/strict';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { createClient, createKeyPairSignerFromPrivateKeyBytes, lamports, unwrapOption } from '@solana/kit';
import { litesvm } from '@solana/kit-plugin-litesvm';
import { signer } from '@solana/kit-plugin-signer';
import { Clock } from 'litesvm';
import { getCreateAccountInstruction } from '@solana-program/system';
import {
  TOKEN_2022_PROGRAM_ADDRESS,
  fetchMint,
  fetchToken,
  findAssociatedTokenPda,
  getCreateAssociatedTokenInstructionAsync,
  getInitializeMint2Instruction,
  getInitializeTransferFeeConfigInstruction,
  getMintSize,
  getMintToCheckedInstruction,
  getTransferCheckedInstruction,
  isExtension,
} from '@solana-program/token-2022';
import { digest, encode, evaluateGate, parseFixture, reconcile } from './checks.mjs';

const { values } = parseArgs({
  options: {
    fixture: { type: 'string' }, 'fee-bps': { type: 'string' }, accounting: { type: 'string' },
    gate: { type: 'boolean' }, verify: { type: 'string' },
  },
});
const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'));
if (values.verify && (values.fixture || values['fee-bps'] !== undefined || values.accounting !== undefined)) {
  throw new Error('Verification uses the settings from the supplied report.');
}
const expected = values.verify ? await readJson(values.verify) : null;
if (values.verify && (!expected?.manifest || !expected?.gate)) {
  throw new Error('Use a Release Replay report with a manifest and gate.');
}
const [definition, lock, defaults] = await Promise.all([
  readJson(new URL('../package.json', import.meta.url)),
  readJson(new URL('../package-lock.json', import.meta.url)),
  readJson(values.fixture ?? new URL('../scenarios/transfer-fee.json', import.meta.url)),
]);
if (values['fee-bps'] !== undefined && !/^\d{1,5}$/.test(values['fee-bps'])) {
  throw new Error('Use an integer number of basis points, from 0 to 10000.');
}
const settings = expected?.fixture ?? defaults;
const fixture = parseFixture({
  ...settings,
  candidateBps: values['fee-bps'] === undefined ? settings.candidateBps : Number(values['fee-bps']),
  accounting: values.accounting ?? settings.accounting,
});
const scope = 'change-impact-lab/token-2022/fixture-v1';
const transfer = BigInt(fixture.transfer);
const due = BigInt(fixture.invoiceDue ?? fixture.transfer);
const maximumFee = BigInt(fixture.maxFee);

// Public, reproducible fixture identities. This runner uses an in-memory network only.
const fixtureSigner = (role) =>
  createKeyPairSignerFromPrivateKeyBytes(Buffer.from(digest(`${scope}/${role}`), 'hex'));

const [payer, mint, merchant, vault] = await Promise.all(
  ['payer', 'mint', 'merchant', 'vault'].map(fixtureSigner),
);

const tokenAccount = async (owner) => {
  const [address] = await findAssociatedTokenPda({
    mint: mint.address,
    owner,
    tokenProgram: TOKEN_2022_PROGRAM_ADDRESS,
  });
  return address;
};

const [source, merchantToken, vaultToken] = await Promise.all(
  [payer.address, merchant.address, vault.address].map(tokenAccount),
);

async function balance(client, account) {
  const { data } = await fetchToken(client.rpc, account);
  const fee = (unwrapOption(data.extensions) ?? []).find((entry) => isExtension('TransferFeeAmount', entry));
  assert.ok(fee, 'Expected a Token-2022 withheld fee account extension');
  return { spendable: data.amount, withheld: fee.withheldAmount };
}

function accountSnapshot(client, address) {
  const account = client.svm.getAccount(address);
  assert.ok(account.exists, `Fixture account is missing: ${address}`);
  return {
    address, owner: account.programAddress, lamports: account.lamports,
    data: Buffer.from(account.data).toString('base64'),
  };
}

async function settle(client, destination) {
  const beforeSource = await balance(client, source);
  const beforeDestination = await balance(client, destination);
  const instruction = getTransferCheckedInstruction({
    source, mint: mint.address, destination, authority: payer, amount: transfer, decimals: fixture.decimals,
  });
  const { context } = await client.sendTransaction([instruction]);
  const afterSource = await balance(client, source);
  const afterDestination = await balance(client, destination);
  const debit = beforeSource.spendable - afterSource.spendable;
  const spendableCredit = afterDestination.spendable - beforeDestination.spendable;
  const withheld = afterDestination.withheld - beforeDestination.withheld;
  assert.equal(debit, transfer);
  assert.equal(debit, spendableCredit + withheld, 'Spendable credit and withheld fee must account for the sender debit');
  const metadata = context.transactionMetadata;
  const logs = metadata.logs();
  const programs = [...new Set(logs.flatMap((line) => {
    const invocation = /^Program ([1-9A-HJ-NP-Za-km-z]+) invoke \[\d+\]$/.exec(line);
    return invocation ? [invocation[1]] : [];
  }))].sort();
  return {
    destination, debit, spendableCredit, withheld, signature: context.signature,
    computeUnits: metadata.computeUnitsConsumed(), programs,
    before: { source: beforeSource, destination: beforeDestination },
    after: { source: afterSource, destination: afterDestination },
  };
}

async function replay(feeBps) {
  const client = await createClient().use(signer(payer)).use(litesvm());
  client.svm.setClock(new Clock(0n, 0n, 0n, 0n, 0n));
  client.svm.airdrop(payer.address, lamports(10_000_000_000n));
  const feeSchedule = { epoch: 0n, maximumFee, transferFeeBasisPoints: feeBps };
  const space = BigInt(getMintSize([{
    __kind: 'TransferFeeConfig',
    transferFeeConfigAuthority: payer.address,
    withdrawWithheldAuthority: payer.address,
    withheldAmount: 0n,
    olderTransferFee: feeSchedule,
    newerTransferFee: feeSchedule,
  }]));
  const rent = await client.rpc.getMinimumBalanceForRentExemption(space).send();
  await client.sendTransaction([
    getCreateAccountInstruction({
      payer, newAccount: mint, lamports: rent, space, programAddress: TOKEN_2022_PROGRAM_ADDRESS,
    }),
    getInitializeTransferFeeConfigInstruction({
      mint: mint.address,
      transferFeeConfigAuthority: payer.address,
      withdrawWithheldAuthority: payer.address,
      transferFeeBasisPoints: feeBps,
      maximumFee,
    }),
    getInitializeMint2Instruction({ mint: mint.address, decimals: fixture.decimals, mintAuthority: payer.address }),
  ]);
  const accounts = await Promise.all([payer.address, merchant.address, vault.address].map((owner) =>
    getCreateAssociatedTokenInstructionAsync({
      payer, owner, mint: mint.address, tokenProgram: TOKEN_2022_PROGRAM_ADDRESS,
    }),
  ));
  await client.sendTransaction([
    ...accounts,
    getMintToCheckedInstruction({
      mint: mint.address, token: source, mintAuthority: payer, amount: BigInt(fixture.supply), decimals: fixture.decimals,
    }),
  ]);

  const mintData = (await fetchMint(client.rpc, mint.address)).data;
  const config = (unwrapOption(mintData.extensions) ?? []).find((entry) => isExtension('TransferFeeConfig', entry));
  assert.ok(config, 'Expected the transfer fee on the simulated mint');
  const { slot, epoch, epochStartTimestamp, leaderScheduleEpoch, unixTimestamp } = client.svm.getClock();
  const clock = { slot, epoch, epochStartTimestamp, leaderScheduleEpoch, unixTimestamp };
  const accountsAtStart = [source, merchantToken, vaultToken].map((address) => accountSnapshot(client, address));
  const mintAtStart = accountSnapshot(client, mint.address);
  const activeFee = epoch >= config.newerTransferFee.epoch ? config.newerTransferFee : config.olderTransferFee;
  assert.equal(activeFee.transferFeeBasisPoints, feeBps);
  return {
    epoch,
    clock: { ...clock, hash: digest(encode(clock)) },
    accountsAtStart,
    mintAtStart,
    startBalancesHash: digest(encode(accountsAtStart)),
    policy: activeFee,
    merchant: await settle(client, merchantToken),
    vault: await settle(client, vaultToken),
  };
}

async function experiment() {
  const baseline = await replay(fixture.baselineBps);
  const candidate = await replay(fixture.candidateBps);
  const observations = {
    baseline: reconcile(baseline, due, fixture.accounting),
    candidate: reconcile(candidate, due, 'gross'),
    corrected: reconcile(candidate, due, 'net'),
  };
  assert.ok(observations.corrected.pass, 'The net-credit model must reconcile the measured balances');
  const gate = evaluateGate(fixture, baseline, candidate, TOKEN_2022_PROGRAM_ADDRESS, observations.baseline);
  return { baseline, candidate, observations, gate };
}

const evidence = await experiment();
const repeated = await experiment();
const comparable = (result) => encode(result).replaceAll(/"signature": "[^"]+"/g, '"signature": "<local>"');
assert.equal(comparable(evidence), comparable(repeated), 'Independent runs must produce identical economic results');

const report = {
  schemaVersion: 1,
  environment: 'LiteSVM, in-memory',
  workflowModel: 'Token-2022 transfers executed in LiteSVM. Invoice state and one-to-one vault accounting evaluated in JavaScript.',
  tokenProgram: TOKEN_2022_PROGRAM_ADDRESS,
  mint: mint.address,
  runtimeVersions: definition.dependencies,
  fixture,
  fixtureHash: digest(encode({ scope, fixture })),
  manifest: {
    generator: scope,
    dependencyLockHash: digest(encode(lock)),
    tokenProgram: { address: TOKEN_2022_PROGRAM_ADDRESS, source: 'LiteSVM bundled runtime' },
    startingTokenAccounts: evidence.baseline.startBalancesHash,
    baselineMintHash: digest(encode(evidence.baseline.mintAtStart)),
    candidateMintHash: digest(encode(evidence.candidate.mintAtStart)),
    clockHash: evidence.baseline.clock.hash,
  },
  deterministic: true,
  ...evidence,
};
if (expected) {
  for (const field of ['fixtureHash', 'manifest', 'baseline', 'candidate', 'observations', 'gate']) {
    assert.deepEqual(JSON.parse(comparable(report[field])), JSON.parse(comparable(expected[field])), `Evidence differs at ${field}`);
  }
  console.log('The supplied evidence matched a fresh replay.');
}
const artifacts = new URL('../artifacts/', import.meta.url);
await mkdir(artifacts, { recursive: true });
const temporary = new URL(`report-${process.pid}.tmp`, artifacts);
await writeFile(temporary, encode(report) + '\n');
await rename(temporary, new URL('report.json', artifacts));
console.table(Object.entries(evidence.observations).map(([stage, value]) => ({
  stage,
  invoice: value.payment.pass ? 'PASS' : 'FAIL',
  vault: value.deposit.pass ? 'PASS' : 'FAIL',
  verdict: value.pass ? 'PASS' : 'FAIL',
})));
console.log('Repeated replay matched. Evidence saved to artifacts/report.json.');
console.log(`Release gate (${fixture.accounting} accounting): ${evidence.gate.status.toUpperCase()}`);
if (values.gate && evidence.gate.status !== 'pass') process.exitCode = 1;
