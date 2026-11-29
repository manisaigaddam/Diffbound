import { stages } from './report-data.js';

const names = { baseline: 'Baseline', candidate: 'Candidate', corrected: 'Corrected' };
const percent = new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 2 });

function formatAmount(value, decimals) {
  const digits = BigInt(value).toString().padStart(decimals + 1, '0');
  const whole = decimals ? digits.slice(0, -decimals) : digits;
  const fraction = decimals ? digits.slice(-decimals).replace(/0+$/, '') : '';
  return fraction ? `${whole}.${fraction}` : whole;
}

function Verdict({ pass }) {
  return (
    <span className={`verdict ${pass ? 'pass' : 'fail'}`}>
      <span className="status-dot" aria-hidden="true" />
      {pass ? 'Pass' : 'Fail'}
    </span>
  );
}

export function ReportLookup({ error }) {
  return (
    <form className="lookup" action="/">
      <label htmlFor="run">Open a published run</label>
      <div className="lookup-input">
        <input id="run" name="run" placeholder="64-character run ID" required maxLength={64} autoComplete="off" spellCheck={false} aria-describedby={error ? 'lookup-error' : undefined} />
        <button type="submit">Open report</button>
      </div>
      {error && <p id="lookup-error" className="lookup-error" role="alert">{error}</p>}
    </form>
  );
}

function Transfers({ report, amount }) {
  const { baseline, candidate } = report;
  const rows = [
    ['Direct payment', baseline.merchant, candidate.merchant],
    ['Vault deposit', baseline.vault, candidate.vault],
  ];
  return (
    <section className="panel" aria-labelledby="balances-heading">
      <div className="section-title">
        <h2 id="balances-heading">Observed token movements</h2>
        <span>Token amounts</span>
      </div>
      <div className="table-scroll">
        <table>
          <thead><tr><th scope="col">Workflow</th><th scope="col">Policy</th><th scope="col">Sender debit</th><th scope="col">Spendable credit</th><th scope="col">Withheld fee</th></tr></thead>
          <tbody>
            {rows.flatMap(([label, before, after]) =>
              [['Baseline', before], ['Candidate', after]].map(([policy, flow]) => (
                <tr key={`${label}-${policy}`} className={policy === 'Candidate' ? 'candidate-row' : ''}>
                  <th scope="row">{label}</th><td>{policy}</td>
                  <td>{amount(flow.debit)}</td><td>{amount(flow.spendableCredit)}</td><td>{amount(flow.withheld)}</td>
                </tr>
              )))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Evidence({ report, id }) {
  if (!report.fixtureHash) return null;
  const source = report.upstream;
  const officialSource = source?.url === 'https://solana.com/developers/docs/tokens/extensions/transfer-fees';
  return (
    <section className="panel evidence" aria-labelledby="evidence-heading">
      <div className="section-title">
        <h2 id="evidence-heading">Execution evidence</h2>
        {id && <a className="action" href={`/reports/${id}/evidence`}>Download JSON <span aria-hidden="true">↓</span></a>}
      </div>
      <dl>
        {id && <div><dt>Published run</dt><dd><code>{id}</code></dd></div>}
        <div><dt>Fixture hash</dt><dd><code>{report.fixtureHash}</code></dd></div>
        <div><dt>Repeated replay</dt><dd>{report.deterministic ? 'Matched on independent runs' : 'Unverified'}</dd></div>
        <div><dt>Runtime</dt><dd>{report.environment}{report.runtimeVersions?.litesvm ? ` · v${report.runtimeVersions.litesvm}` : ''}</dd></div>
        {officialSource && (
          <div>
            <dt>Firecrawl source</dt>
            <dd>
              <a href={source.url}>Solana transfer fee documentation ↗</a>
              {source.status && <span className="source-status">Capture status · {source.status}</span>}
              {source.contentHash && <code className="source-hash">{source.contentHash}</code>}
            </dd>
          </div>
        )}
      </dl>
      <p className="method">{report.workflowModel}</p>
    </section>
  );
}

export function Report({ report, id, origin, children }) {
  const { fixture, baseline, candidate, observations } = report;
  const amount = (value) => formatAmount(value, fixture.decimals);
  const beforeFee = percent.format(baseline.policy.transferFeeBasisPoints / 10000);
  const afterFee = percent.format(candidate.policy.transferFeeBasisPoints / 10000);
  return (
    <>
      <header className="topbar">
        <div className="wrap topbar-inner">
          <a className="brand" href="/"><span className="brand-mark" aria-hidden="true" /> Change Impact Lab</a>
          <span className="report-origin">{origin}</span>
        </div>
      </header>
      <main className="wrap main">
        <section className="intro">
          <div>
            <p className="context">Solana / Token-2022</p>
            <h1>Transfer fee impact</h1>
            <p className="description">A mint policy change tested against a direct payment and a vault deposit.</p>
          </div>
          <div className="policy-change">
            <span>Transfer fee</span>
            <strong>{beforeFee} <span aria-hidden="true">→</span><span className="sr-only"> to </span> {afterFee}</strong>
          </div>
        </section>

        <section className="stages" aria-label="Replay verdicts">
          {stages.map((name) => {
            const outcome = observations[name];
            return (
              <article className={`stage ${outcome.pass ? '' : 'stage-fail'}`} key={name}>
                <div className="stage-title"><h2>{names[name]}</h2><Verdict pass={outcome.pass} /></div>
                <dl className="checks">
                  <div><dt>Invoice reconciliation</dt><dd><Verdict pass={outcome.payment.pass} /></dd></div>
                  <div><dt>Vault share accounting</dt><dd><Verdict pass={outcome.deposit.pass} /></dd></div>
                </dl>
              </article>
            );
          })}
        </section>

        <div className="finding">
          <span className="finding-mark" aria-hidden="true">↳</span>
          <p>
            Under the candidate policy, the recipient receives <strong>{amount(candidate.merchant.spendableCredit)}</strong> spendable tokens.
            {' '}The corrected invoice stays {observations.corrected.payment.invoicePaid ? 'paid' : 'open'} and the vault issues <strong>{amount(observations.corrected.deposit.sharesIssued)}</strong> shares.
          </p>
        </div>
        <Transfers report={report} amount={amount} />
        <Evidence report={report} id={id} />
        {children}
      </main>
    </>
  );
}
