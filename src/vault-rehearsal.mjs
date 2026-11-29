import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import {
  AccountRole, appendTransactionMessageInstructions, createClient, createKeyPairSignerFromBytes,
  createSolanaRpc, createTransactionMessage, generateKeyPairSigner, getAddressEncoder,
  getBase64EncodedWireTransaction, getProgramDerivedAddress, getSignatureFromTransaction, lamports,
  setTransactionMessageFeePayerSigner, setTransactionMessageLifetimeUsingBlockhash, signTransactionMessageWithSigners,
  unwrapOption,
} from '@solana/kit';
import { SYSTEM_PROGRAM_ADDRESS, getCreateAccountInstruction } from '@solana-program/system';
import {
  TOKEN_2022_PROGRAM_ADDRESS, findAssociatedTokenPda, getCreateAssociatedTokenInstructionAsync,
  getInitializeMint2Instruction, getInitializeTransferFeeConfigInstruction, getMintSize,
  getMintToCheckedInstruction, getTokenDecoder, isExtension,
} from '@solana-program/token-2022';
import { digest, encode } from './checks.mjs';

const { values, positionals } = parseArgs({ options: { 'devnet-keypair': { type: 'string' } }, allowPositionals: true });
if (positionals.length !== 2) {
  throw new Error('Pass the v1 and v2 rehearsal_vault.so paths. Add --devnet-keypair only with a funded devnet signer.');
}
const [v1, v2] = positionals;
const [v1Bytes, v2Bytes] = await Promise.all(positionals.map((path) => readFile(path)));
const binaries = { v1: digest(v1Bytes), v2: digest(v2Bytes) };
assert.notEqual(binaries.v1, binaries.v2, 'The build must produce different v1 and v2 binaries');

const devnet = values['devnet-keypair'] !== undefined;
const artifacts = new URL('../artifacts/', import.meta.url);
await mkdir(artifacts, { recursive: true });
const endpoint = 'https://api.devnet.solana.com';
const commitment = 'confirmed';
const gross = 10_000n;
const tokenProgram = TOKEN_2022_PROGRAM_ADDRESS;
const addressBytes = getAddressEncoder();
const tokenDecoder = getTokenDecoder();
const programAccount = devnet ? await mkdtemp(join(process.cwd(), 'artifacts', 'devnet-')) : null;
const programKeyFile = programAccount && join(programAccount, 'program-keypair.json');

function cli(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 300_000 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed: ${result.stderr?.trim().slice(0, 1000)}`);
  return result.stdout.trim();
}

async function importSigner(path) {
  const bytes = JSON.parse(await readFile(path, 'utf8'));
  if (!Array.isArray(bytes) || bytes.length !== 64 || !bytes.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)) {
    throw new Error('Expected the path to a Solana CLI keypair file.');
  }
  return createKeyPairSignerFromBytes(Uint8Array.from(bytes));
}

if (devnet) cli('solana-keygen', ['new', '--no-bip39-passphrase', '--silent', '--outfile', programKeyFile]);
const program = (devnet ? await importSigner(programKeyFile) : await generateKeyPairSigner()).address;
const payer = devnet ? await importSigner(values['devnet-keypair']) : await generateKeyPairSigner();

async function devnetEngine() {
  const rpc = createSolanaRpc(endpoint);
  const { value: balance } = await rpc.getBalance(payer.address, { commitment }).send();
  if (balance === 0n) throw new Error('Fund your dedicated devnet signer before rehearsing.');
  const sign = async (instructions) => {
    const { value } = await rpc.getLatestBlockhash({ commitment }).send();
    const message = setTransactionMessageLifetimeUsingBlockhash(value,
      setTransactionMessageFeePayerSigner(payer, createTransactionMessage({ version: 0 })));
    return signTransactionMessageWithSigners(appendTransactionMessageInstructions(instructions, message));
  };
  return {
    rpc,
    load: (file) => {
      const result = cli('solana', ['program', 'deploy', file, '--url', endpoint,
        '--keypair', values['devnet-keypair'], '--program-id', programKeyFile, '--output', 'json']);
      console.log(result);
    },
    send: async (instructions) => {
      const tx = await sign(instructions);
      const signature = getSignatureFromTransaction(tx);
      await rpc.sendTransaction(getBase64EncodedWireTransaction(tx), { encoding: 'base64', preflightCommitment: commitment }).send();
      for (let attempt = 0; attempt < 45; attempt++) {
        const receipt = await rpc.getTransaction(signature, { commitment, maxSupportedTransactionVersion: 0 }).send();
        if (receipt) {
          assert.ok(receipt.meta && !receipt.meta.err, `Devnet transaction failed: ${signature}`);
          return { signature, slot: receipt.slot, computeUnits: receipt.meta.computeUnitsConsumed ?? null };
        }
        await setTimeout(1200);
      }
      throw new Error(`Timed out waiting for confirmation. Inspect ${signature} on devnet before retrying.`);
    },
    simulate: async (instructions) => {
      const tx = await sign(instructions);
      const { value } = await rpc.simulateTransaction(getBase64EncodedWireTransaction(tx), {
        encoding: 'base64', commitment, sigVerify: true,
      }).send();
      return value.logs ?? [];
    },
    read: async (addresses) => {
      const { context, value } = await rpc.getMultipleAccounts(addresses, { commitment, encoding: 'base64' }).send();
      return {
        slot: context.slot,
        accounts: value.map((account) => account && { owner: account.owner, data: Buffer.from(account.data[0], 'base64') }),
      };
    },
  };
}

async function localEngine() {
  const [{ litesvm, isFailedTransaction }, { signer }] = await Promise.all([
    import('@solana/kit-plugin-litesvm'), import('@solana/kit-plugin-signer'),
  ]);
  const client = await createClient().use(signer(payer)).use(litesvm());
  client.svm.airdrop(payer.address, lamports(10_000_000_000n));
  return {
    rpc: client.rpc,
    load: (_file, bytes) => client.svm.addProgram(program, bytes),
    send: async (instructions) => {
      const { context } = await client.sendTransaction(instructions);
      return {
        signature: context.signature, slot: client.svm.getClock().slot,
        computeUnits: context.transactionMetadata.computeUnitsConsumed(),
      };
    },
    simulate: async (instructions) => {
      const { context } = await client.signTransaction(instructions);
      const metadata = context.transactionMetadata;
      assert.ok(metadata && isFailedTransaction(metadata), 'Expected the v1 policy to decline this deposit');
      return metadata.meta().logs();
    },
    read: async (addresses) => ({
      slot: client.svm.getClock().slot,
      accounts: addresses.map((address) => {
        const account = client.svm.getAccount(address);
        return account.exists ? { owner: account.programAddress, data: Buffer.from(account.data) } : null;
      }),
    }),
  };
}

const engine = await (devnet ? devnetEngine() : localEngine());

async function createVault(feeBps) {
  const mint = await generateKeyPairSigner();
  const [state] = await getProgramDerivedAddress({
    programAddress: program, seeds: [new TextEncoder().encode('vault'), addressBytes.encode(payer.address), addressBytes.encode(mint.address)],
  });
  const token = (owner) => findAssociatedTokenPda({ mint: mint.address, owner, tokenProgram });
  const [[user], [custody]] = await Promise.all([token(payer.address), token(state)]);
  const fee = { epoch: 0n, maximumFee: gross, transferFeeBasisPoints: feeBps };
  const space = BigInt(getMintSize([{
    __kind: 'TransferFeeConfig', transferFeeConfigAuthority: payer.address, withdrawWithheldAuthority: payer.address,
    withheldAmount: 0n, olderTransferFee: fee, newerTransferFee: fee,
  }]));
  const rent = await engine.rpc.getMinimumBalanceForRentExemption(space).send();
  await engine.send([
    getCreateAccountInstruction({ payer, newAccount: mint, lamports: rent, space, programAddress: tokenProgram }),
    getInitializeTransferFeeConfigInstruction({
      mint: mint.address, transferFeeConfigAuthority: payer.address, withdrawWithheldAuthority: payer.address,
      transferFeeBasisPoints: feeBps, maximumFee: gross,
    }),
    getInitializeMint2Instruction({ mint: mint.address, decimals: 2, mintAuthority: payer.address }),
  ]);
  const accounts = await Promise.all([payer.address, state].map((owner) =>
    getCreateAssociatedTokenInstructionAsync({ payer, owner, mint: mint.address, tokenProgram })));
  await engine.send([
    ...accounts,
    getMintToCheckedInstruction({ mint: mint.address, token: user, mintAuthority: payer, amount: gross * 3n, decimals: 2 }),
  ]);
  const vault = { state, mint: mint.address, user, custody };
  await engine.send([vaultInstruction(vault, 0)]);
  return vault;
}

function vaultInstruction(vault, opcode, amount, minimum) {
  const data = Buffer.alloc(amount === undefined ? 1 : 17);
  data[0] = opcode;
  if (amount !== undefined) {
    data.writeBigUInt64LE(amount, 1);
    data.writeBigUInt64LE(minimum, 9);
  }
  return {
    programAddress: program, data,
    accounts: [
      { address: payer.address, role: AccountRole.WRITABLE_SIGNER, signer: payer },
      { address: vault.state, role: AccountRole.WRITABLE },
      { address: vault.mint, role: AccountRole.READONLY },
      { address: vault.custody, role: AccountRole.WRITABLE },
      { address: vault.user, role: AccountRole.WRITABLE },
      { address: tokenProgram, role: AccountRole.READONLY },
      { address: SYSTEM_PROGRAM_ADDRESS, role: AccountRole.READONLY },
    ],
  };
}

async function balances(vault) {
  const { slot, accounts: [state, custody, user] } = await engine.read([vault.state, vault.custody, vault.user]);
  assert.ok(state?.owner === program && state.data.length === 41 && custody?.owner === tokenProgram && user?.owner === tokenProgram);
  const vaultToken = tokenDecoder.decode(custody.data);
  const fee = (unwrapOption(vaultToken.extensions) ?? []).find((entry) => isExtension('TransferFeeAmount', entry));
  assert.ok(fee, 'Vault custody must have the transfer fee extension');
  return {
    slot, version: state.data[0], shares: state.data.readBigUInt64LE(33),
    custody: vaultToken.amount, withheld: fee.withheldAmount, user: tokenDecoder.decode(user.data).amount,
    stateHash: digest(state.data),
  };
}

engine.load(v1, v1Bytes);
const baseVault = await createVault(0);
const feeVault = await createVault(500);
const baselineDeposit = await engine.send([vaultInstruction(baseVault, 1, gross, gross)]);
const before = await balances(baseVault);
assert.deepEqual([before.version, before.shares, before.custody], [1, gross, gross]);
const decline = await engine.simulate([vaultInstruction(feeVault, 1, gross, 9500n)]);
assert.ok(decline.includes(`Program ${program} failed: custom program error: 0x1`), 'v1 must explicitly decline a fee-bearing deposit');
assert.ok(decline.includes('Program log: Deposit credit is below the vault policy'), 'The vault must report the expected policy decision');
const feeBefore = await balances(feeVault);
assert.deepEqual([feeBefore.shares, feeBefore.custody, feeBefore.withheld], [0n, 0n, 0n]);

engine.load(v2, v2Bytes);
const migrations = [];
for (const vault of [baseVault, feeVault]) migrations.push(await engine.send([vaultInstruction(vault, 2)]));
const migrated = await balances(baseVault);
assert.deepEqual([migrated.version, migrated.shares, migrated.custody], [2, before.shares, before.custody]);

const candidateDeposit = await engine.send([vaultInstruction(feeVault, 1, gross, 9500n)]);
const after = await balances(feeVault);
assert.deepEqual([after.version, after.shares, after.custody, after.withheld], [2, 9500n, 9500n, 500n]);
const candidateWithdrawal = await engine.send([vaultInstruction(feeVault, 3, 5000n, 4750n)]);
const redeemed = await balances(feeVault);
assert.deepEqual([redeemed.shares, redeemed.custody, redeemed.user - after.user], [4500n, 4500n, 4750n]);

const proof = {
  schemaVersion: 1, network: devnet ? 'devnet' : 'LiteSVM', program, binaries,
  baseline: { vault: baseVault.state, deposit: baselineDeposit, account: before },
  migration: { receipts: migrations, account: migrated },
  candidate: { vault: feeVault.state, v1Policy: 'Declined in simulation', deposit: candidateDeposit, account: after },
  withdrawal: { receipt: candidateWithdrawal, account: redeemed },
};
await writeFile(new URL(devnet ? 'vault-devnet.json' : 'vault-rehearsal.json', artifacts), encode(proof) + '\n');
console.log(encode(proof));
