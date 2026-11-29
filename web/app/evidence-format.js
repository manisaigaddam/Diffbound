export const stages = ['baseline', 'candidate', 'corrected'];
export const isRunId = (id) => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id);
const isAmount = (value) => typeof value === 'string' && /^\d{1,30}$/.test(value);

export function formatAmount(value, decimals) {
  const digits = BigInt(value).toString().padStart(decimals + 1, '0');
  const whole = decimals ? digits.slice(0, -decimals) : digits;
  const fraction = decimals ? digits.slice(-decimals).replace(/0+$/, '') : '';
  return fraction ? `${whole}.${fraction}` : whole;
}

const isUnits = (value) => value === null || (typeof value === 'string' && /^-?\d{1,12}$/.test(value));
function validGate(gate) {
  return ['pass', 'fail', 'inconclusive'].includes(gate?.status) &&
    ['gross', 'net'].includes(gate.accounting) && typeof gate.snapshot?.coherent === 'boolean' &&
    Number.isInteger(gate.maxComputeIncrease) && gate.maxComputeIncrease >= 0 &&
    Array.isArray(gate.workflows) && gate.workflows.length === 2 &&
    new Set(gate.workflows.map((flow) => flow?.id)).size === 2 &&
    gate.workflows.every((flow) => ['invoice', 'vault'].includes(flow?.id) &&
      [flow.beforeUnits, flow.afterUnits, flow.delta].every(isUnits) &&
      (flow.computePass === null || typeof flow.computePass === 'boolean') && typeof flow.accountingPass === 'boolean');
}

export function checkReport(report) {
  const { fixture, baseline, candidate, observations, gate, manifest } = report ?? {};
  if (report?.schemaVersion !== 1 || !Number.isInteger(fixture?.decimals) || fixture.decimals < 0 || fixture.decimals > 18
      || !isRunId(report.fixtureHash) || !isAmount(fixture.transfer)
      || ![baseline, candidate].every((branch) =>
        Number.isInteger(branch?.policy?.transferFeeBasisPoints) &&
        [branch.merchant, branch.vault].every((flow) =>
          [flow?.debit, flow?.spendableCredit, flow?.withheld].every(isAmount)))
      || !stages.every((name) => {
        const stage = observations?.[name];
        return [stage?.pass, stage?.payment?.pass, stage?.payment?.invoicePaid, stage?.deposit?.pass]
          .every((value) => typeof value === 'boolean')
          && [stage.payment.due, stage.payment.spendableCredit, stage.deposit.spendableCredit, stage.deposit.sharesIssued]
            .every(isAmount);
      }) || (gate !== undefined && !validGate(gate))
      || (manifest !== undefined && ![manifest?.startingTokenAccounts, manifest?.dependencyLockHash].every(isRunId))) {
    throw new Error('The report has an unsupported evidence format.');
  }
  return report;
}

const isAddress = (value) => typeof value === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value);
const isSignature = (value) => typeof value === 'string' && /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(value);

export function checkVaultEvidence(proof) {
  const { baseline, migration, candidate, withdrawal, binaries } = proof ?? {};
  if (proof?.schemaVersion !== 1 || !['devnet', 'LiteSVM'].includes(proof.network) || !isAddress(proof.program)
      || ![binaries?.v1, binaries?.v2].every(isRunId) || binaries.v1 === binaries.v2
      || ![baseline?.vault, candidate?.vault].every(isAddress)
      || ![baseline?.account?.shares, migration?.account?.shares, candidate?.account?.shares, withdrawal?.account?.shares].every(isAmount)
      || !Array.isArray(migration?.receipts) || migration.receipts.length !== 2
      || ![baseline?.deposit, ...migration.receipts, candidate?.deposit, withdrawal?.receipt].every((receipt) => isSignature(receipt?.signature))) {
    throw new Error('The program evidence has an unsupported format.');
  }
  return proof;
}
