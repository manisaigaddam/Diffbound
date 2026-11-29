'use client';

import { useState } from 'react';

export default function ReplayDemo({ recorded, debit, credit, fee, cases }) {
  const [selected, setSelected] = useState(null);
  const result = cases[selected];
  return (
    <section className="panel replay-demo" id="demo" aria-labelledby="demo-title">
      <div>
        <h2 id="demo-title">Compare the recorded result</h2>
        <p className="section-note">
          {recorded
            ? 'Both choices use the same recorded Solana transfer. See how the accounting decision changes.'
            : 'This example explains the test. A published report uses recorded balances from a Solana replay.'}
        </p>
        <div className="intro-actions" aria-label="Accounting comparison">
          <button type="button" className={`button ${selected === 'gross' ? 'primary' : ''}`}
            aria-pressed={selected === 'gross'} onClick={() => setSelected('gross')}>Show original result</button>
          <button type="button" className={`button ${selected === 'net' ? 'primary' : ''}`}
            aria-pressed={selected === 'net'} onClick={() => setSelected('net')}>Show corrected result</button>
        </div>
      </div>
      <div className="preview-result">
        <dl>
          <div><dt>Sender paid</dt><dd>{debit} tokens</dd></div>
          <div><dt>Fee withheld</dt><dd>{fee} tokens</dd></div>
          <div><dt>Recipient can spend</dt><dd>{credit} tokens</dd></div>
        </dl>
        <div className="replay-decision" aria-live="polite">
          {result ? (
            <>
              <strong className={result.pass ? 'pass' : 'fail'}>{result.pass ? 'Accounting passes' : 'Accounting fails'}</strong>
              <p>Invoice is marked {result.invoicePaid ? 'paid' : 'open'}. Vault issues {result.shares} shares.</p>
            </>
          ) : <p>Choose either rule to compare its result.</p>}
        </div>
      </div>
    </section>
  );
}
