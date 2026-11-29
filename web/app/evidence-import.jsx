'use client';

import { useRef, useState } from 'react';
import { checkReport, checkVaultEvidence } from './evidence-format.js';

function VaultEvidence({ proof }) {
  const rows = [
    ['v1 deposit', proof.baseline.account.shares, proof.baseline.deposit.signature],
    ['v2 migration', proof.migration.account.shares, proof.migration.receipts[0].signature],
    ['Fee-bearing deposit', proof.candidate.account.shares, proof.candidate.deposit.signature],
    ['Withdrawal', proof.withdrawal.account.shares, proof.withdrawal.receipt.signature],
  ];
  return (
    <div className="import-result" role="status">
      <strong>Vault rehearsal · {proof.network}</strong>
      <p>Program <code>{proof.program}</code></p>
      {rows.map(([label, shares, signature]) => (
        <p key={label}>
          {label} · {shares} share base units
          {proof.network === 'devnet' && <> · <a href={`https://explorer.solana.com/tx/${signature}?cluster=devnet`}>Explorer ↗</a></>}
        </p>
      ))}
    </div>
  );
}

export default function EvidenceImport() {
  const revision = useRef(0);
  const [result, setResult] = useState(null);
  async function readEvidence(event) {
    const selection = ++revision.current;
    const file = event.target.files?.[0];
    setResult(null);
    if (!file) return;
    try {
      if (file.size > 262144) throw new Error('Evidence file is too large.');
      const data = JSON.parse(await file.text());
      const evidence = data?.binaries ? { proof: checkVaultEvidence(data) } : { report: checkReport(data) };
      if (selection === revision.current) setResult(evidence);
    } catch {
      if (selection === revision.current) setResult({ error: 'Choose a replay or vault evidence JSON smaller than 256 KiB.' });
    }
  }
  const report = result?.report;
  return (
    <div className="evidence-import">
      <label htmlFor="evidence-file">Inspect your evidence</label>
      <p className="section-note">Choose the replay or vault JSON from your run. The file stays in your browser.</p>
      <input type="file" id="evidence-file" accept=".json,application/json" onChange={readEvidence} />
      {result?.error && <p className="lookup-error" role="alert">{result.error}</p>}
      {result?.proof && <VaultEvidence proof={result.proof} />}
      {report && (
        <div className="import-result" role="status">
          <strong>{report.gate ? `Release gate · ${report.gate.status}` : 'Replay loaded'}</strong>
          <p>{report.candidate.policy.transferFeeBasisPoints / 100}% candidate fee · {report.environment}</p>
          {report.gate?.workflows.map((workflow) => (
            <p key={workflow.id}>{workflow.id === 'vault' ? 'Vault' : 'Invoice'} · {workflow.beforeUnits ?? '—'} → {workflow.afterUnits ?? '—'} CU · {workflow.accountingPass ? 'Reconciled' : 'Accounting failed'}</p>
          ))}
          <p><code>{report.fixtureHash}</code></p>
        </div>
      )}
    </div>
  );
}
