'use client';

import { useState } from 'react';

export default function FeePreview() {
  const [bps, setBps] = useState(500);
  const [netAccounting, setNetAccounting] = useState(false);
  const withheld = bps / 100;
  const received = 100 - withheld;
  const invoicePaid = netAccounting ? received === 100 : true;
  const shares = netAccounting ? received : 100;
  const reconciles = netAccounting || withheld === 0;
  return (
    <section className="panel preview" aria-labelledby="preview-heading">
      <div>
        <h2 id="preview-heading">Try a transfer fee</h2>
        <p className="section-note">This calculator estimates a 100-token transfer. Run the workflow below for an execution trace.</p>
        <label className="preview-label" htmlFor="fee-bps">Candidate fee <strong>{withheld}%</strong></label>
        <input id="fee-bps" type="range" min="0" max="2000" step="25" value={bps}
          onChange={(event) => setBps(Number(event.target.value))} />
        <label className="preview-toggle">
          <input type="checkbox" checked={netAccounting} onChange={(event) => setNetAccounting(event.target.checked)} />
          Account for the amount received
        </label>
      </div>
      <div className="preview-result" aria-live="polite">
        <div className="preview-total"><strong>{received}</strong><span>of 100 tokens received</span></div>
        <div className="credit-bar" aria-hidden="true"><div style={{ inlineSize: `${received}%` }} /></div>
        <dl>
          <div><dt>Withheld</dt><dd>{withheld} tokens</dd></div>
          <div><dt>Invoice recorded as</dt><dd>{invoicePaid ? 'Paid' : 'Open'}</dd></div>
          <div><dt>Vault shares issued</dt><dd>{shares}</dd></div>
        </dl>
        <p className={reconciles ? 'pass' : 'fail'}>{reconciles ? 'Balances reconcile' : 'Accounting exceeds the actual credit'}</p>
      </div>
    </section>
  );
}
