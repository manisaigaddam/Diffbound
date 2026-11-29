'use client';

import { useEffect, useRef, useState } from 'react';
import { formatAmount } from './evidence-format.js';

const fields = [
  ['amount', 'Tokens sent', '100.00', '0.01', '1000000', '0.01'],
  ['due', 'Invoice due', '100.00', '0.01', '1000000', '0.01'],
  ['before', 'Baseline fee (%)', '0', '0', '100', '0.01'],
  ['after', 'Candidate fee (%)', '5', '0', '100', '0.01'],
  ['budget', 'Max additional compute units', '3000', '0', '100000', '1'],
];

function InlineResult({ run, resultRef }) {
  const { summary, reportId } = run;
  const fmt = (value) => formatAmount(value, summary.decimals);
  const style = { pass: 'pass', fail: 'fail', inconclusive: 'neutral' }[summary.verdict];
  const verdict = { pass: 'Passed', fail: 'Failed', inconclusive: 'Inconclusive' }[summary.verdict];
  const metrics = [
    ['Sender paid', fmt(summary.debit)],
    ['Recipient received', fmt(summary.spendableCredit)],
    ['Fee withheld', fmt(summary.withheld)],
  ];
  return (
    <section className="inline-result" aria-labelledby="inline-result-title" ref={resultRef}>
      <div className="section-title">
        <div>
          <h3 id="inline-result-title">Your replay result</h3>
          <p className="section-note">Accounting uses the amount {summary.accounting === 'gross' ? 'sent' : 'received'}.</p>
        </div>
        <strong className={`inline-verdict ${style}`}>{verdict}</strong>
      </div>
      <dl className="inline-metrics">
        {metrics.map(([label, value]) => (
          <div key={label}><dt>{label}</dt><dd>{value} <small>tokens</small></dd></div>
        ))}
      </dl>
      <p className="section-note">
        Invoice for <strong>{fmt(summary.due)} tokens</strong> marked <strong>{summary.invoicePaid ? 'paid' : 'open'}</strong>.
        {' '}Vault issues <strong>{fmt(summary.shares)} shares</strong>.
      </p>
      <div className="table-scroll">
        <table>
          <thead><tr><th scope="col">Check</th><th scope="col">Accounting</th><th scope="col">Compute units</th></tr></thead>
          <tbody>
            {summary.workflows.map((flow) => (
              <tr key={flow.id}>
                <th scope="row">{flow.id === 'invoice' ? 'Invoice' : 'Vault deposit'}</th>
                <td className={flow.accountingPass ? 'pass' : 'fail'}>{flow.accountingPass ? 'Pass' : 'Fail'}</td>
                <td>{flow.beforeUnits ?? '—'} → {flow.afterUnits ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="intro-actions">
        <a className="button" href={`/reports/${reportId}/evidence`}>Download JSON</a>
        <a className="button" href={`/reports/${reportId}`}>Open shareable report ↗</a>
      </div>
    </section>
  );
}

export default function LiveReplay() {
  const [run, setRun] = useState(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const resultRef = useRef(null);
  const waiting = run?.state === 'queued' || run?.state === 'running';
  const complete = run?.state === 'complete' && Boolean(run.summary);

  useEffect(() => {
    if (complete) resultRef.current?.scrollIntoView({ block: 'nearest' });
  }, [complete]);

  useEffect(() => {
    if (!waiting) return;
    const controller = new AbortController();
    const id = run.id;
    let timer;
    async function poll() {
      try {
        const response = await fetch(`/api/replays?id=${id}`, { signal: controller.signal });
        const status = await response.json();
        if (!controller.signal.aborted && response.ok) {
          setRun({ ...status, id });
          if (status.state === 'complete' || status.state === 'failed') return;
        }
      } catch {
        // A temporary connection error can recover on the next poll.
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, 4000);
    }
    timer = setTimeout(poll, 2000);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [waiting, run?.id]);

  async function submit(event) {
    event.preventDefault();
    if (sending || waiting) return;
    const form = new FormData(event.currentTarget);
    const atScale = (name) => Math.round(Number(form.get(name)) * 100);
    setSending(true);
    setError('');
    setRun(null);
    try {
      const response = await fetch('/api/replays', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: atScale('amount'), due: atScale('due'), before: atScale('before'), after: atScale('after'),
          accounting: form.get('accounting'), budget: Number(form.get('budget')),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not queue the replay.');
      setRun({ id: data.id, state: 'queued' });
    } catch (failure) {
      setError(failure.message);
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="panel live-replay" id="run" aria-labelledby="live-title">
      <div className="section-title"><h2 id="live-title">Run your own replay</h2></div>
      <p className="section-note">Enter your payment amount, invoice amount, and fee policy. GitHub Actions executes fresh Token-2022 transfers in a sandbox and publishes the results for this run.</p>
      <form onSubmit={submit}>
        <div className="replay-inputs">
          {fields.map(([name, title, value, min, max, step]) => (
            <label key={name}>{title}<input name={name} type="number" defaultValue={value} min={min} max={max} step={step} required /></label>
          ))}
          <label>Accounting rule<select name="accounting" defaultValue="net">
            <option value="net">Amount received</option><option value="gross">Amount sent</option>
          </select></label>
        </div>
        <button className="button primary" type="submit" disabled={sending || waiting}>{sending ? 'Queuing…' : 'Run replay'}</button>
      </form>
      <div className="replay-status" aria-live="polite">
        {error && <p className="lookup-error" role="alert">{error}</p>}
        {run?.state === 'queued' && <p>Queued. The result will appear here when a GitHub Actions worker finishes.</p>}
        {run?.state === 'running' && <p>Running the transfer and accounting checks.</p>}
        {run?.state === 'failed' && <p>The runner did not finish this replay. Submit it again to try another run.</p>}
        {complete && <p className="sr-only">Replay completed. Your result is below.</p>}
        {waiting && <p><code>{run.id}</code></p>}
      </div>
      {complete && <InlineResult run={run} resultRef={resultRef} />}
    </section>
  );
}
