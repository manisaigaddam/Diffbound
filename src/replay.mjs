import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createClient, createKeyPairSignerFromPrivateKeyBytes, lamports, unwrapOption } from '@solana/kit';
import { litesvm } from '@solana/kit-plugin-litesvm';
import { signer } from '@solana/kit-plugin-signer';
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

const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const fixture = { decimals: 2, transfer: '10000', supply: '100000', maxFee: '100000', baselineBps: 0, candidateBps: 500 };
const scope = 'change-impact-lab/token-2022/fixture-v1';
const digest = (value) => createHash('sha256').update(value).digest('hex');
const encode = (value) => JSON.stringify(value, (_, field) => typeof field === 'bigint' ? field.toString() : field, 2);
const transfer = BigInt(fixture.transfer);
const maximumFee = BigInt(fixture.maxFee);

// Public, reproducible fixture identities. This runner uses an in-memory network only.
const fixtureSigner = (role) =>
  createKeyPairSignerFromPrivateKeyBytes(createHash('sha256').update(`${scope}/${role}`).digest());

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

async function settle(client, destination) {
  const beforeSource = await balance(client, source);
  const beforeDestination = await balance(client, destination);
  const { context } = await client.sendTransaction([
    getTransferCheckedInstruction({
      source, mint: mint.address, destination, authority: payer, amount: transfer, decimals: fixture.decimals,
    }),
  ]);
  const afterSource = await balance(client, source);
  const afterDestination = await balance(client, destination);
  const debit = beforeSource.spendable - afterSource.spendable;
  const spendableCredit = afterDestination.spendable - beforeDestination.spendable;
  const withheld = afterDestination.withheld - beforeDestination.withheld;
  assert.equal(debit, transfer);
  assert.equal(debit, spendableCredit + withheld, 'Spendable credit and withheld fee must account for the sender debit');
  return { destination, debit, spendableCredit, withheld, signature: context.signature };
}

async function replay(feeBps) {
  const client = await createClient().use(signer(payer)).use(litesvm());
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
  const { epoch } = client.svm.getClock();
  const activeFee = epoch >= config.newerTransferFee.epoch ? config.newerTransferFee : config.olderTransferFee;
  assert.equal(activeFee.transferFeeBasisPoints, feeBps);
  return {
    epoch,
    policy: activeFee,
    merchant: await settle(client, merchantToken),
    vault: await settle(client, vaultToken),
  };
}

function evaluate(run, useNetCredit) {
  const invoicePaid = useNetCredit ? run.merchant.spendableCredit >= transfer : run.merchant.debit >= transfer;
  const sharesIssued = useNetCredit ? run.vault.spendableCredit : run.vault.debit;
  const payment = {
    due: transfer,
    spendableCredit: run.merchant.spendableCredit,
    invoicePaid,
    pass: invoicePaid === (run.merchant.spendableCredit >= transfer),
  };
  const deposit = {
    spendableCredit: run.vault.spendableCredit,
    sharesIssued,
    pass: sharesIssued === run.vault.spendableCredit,
  };
  return { payment, deposit, pass: payment.pass && deposit.pass };
}

async function experiment() {
  const baseline = await replay(fixture.baselineBps);
  const candidate = await replay(fixture.candidateBps);
  assert.equal(baseline.epoch, candidate.epoch, 'Both branches must execute at the same epoch');
  const observations = {
    baseline: evaluate(baseline, false),
    candidate: evaluate(candidate, false),
    corrected: evaluate(candidate, true),
  };
  assert.equal(observations.baseline.pass, true);
  assert.equal(observations.candidate.payment.pass, false);
  assert.equal(observations.candidate.deposit.pass, false);
  assert.equal(observations.corrected.pass, true);
  return { baseline, candidate, observations };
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
  runtimeVersions: manifest.dependencies,
  fixture,
  fixtureHash: digest(encode({ scope, fixture })),
  deterministic: true,
  ...evidence,
};
const artifacts = new URL('../artifacts/', import.meta.url);
await mkdir(artifacts, { recursive: true });
await writeFile(new URL('report.json', artifacts), encode(report) + '\n');
console.table(Object.entries(evidence.observations).map(([stage, value]) => ({
  stage,
  invoice: value.payment.pass ? 'PASS' : 'FAIL',
  vault: value.deposit.pass ? 'PASS' : 'FAIL',
  verdict: value.pass ? 'PASS' : 'FAIL',
})));
console.log('Repeated replay matched. Evidence saved to artifacts/report.json.');
