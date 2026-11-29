'use client';

import { useEffect, useState } from 'react';

const fields = [
  ['amount', 'Tokens sent', '100.00', '0.01', '1000000', '0.01'],
  ['due', 'Invoice due', '100.00', '0.01', '1000000', '0.01'],
  ['before', 'Baseline fee (%)', '0', '0', '100', '0.01'],
  ['after', 'Candidate fee (%)', '5', '0', '100', '0.01'],
  ['budget', 'Max additional compute units', '3000', '0', '100000', '1'],
];

export default function LiveReplay() {
  const [run, setRun] = useState(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const waiting = run?.state === 'queued' || run?.state === 'running';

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
        {run?.state === 'queued' && <p>Queued. Waiting for a GitHub Actions runner.</p>}
        {run?.state === 'running' && <p>Running the transfer and accounting checks.</p>}
        {run?.state === 'failed' && <p>The runner did not finish this replay. Submit it again to try another run.</p>}
        {run?.state === 'complete' && run.reportId && <p>Replay completed. <a href={`/reports/${run.reportId}`}>Open your measured report ↗</a></p>}
        {run && <p><code>{run.id}</code></p>}
      </div>
    </section>
  );
}
