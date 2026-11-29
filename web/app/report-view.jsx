import { stages } from './evidence-format.js';
import FeePreview from './fee-preview.jsx';
import EvidenceImport from './evidence-import.jsx';
import ReplayDemo from './replay-demo.jsx';
import LiveReplay from './live-replay.jsx';

const names = { baseline: 'Before the change', candidate: 'Old accounting', corrected: 'Corrected accounting' };
const percent = new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 2 });

function formatAmount(value, decimals) {
  const digits = BigInt(value).toString().padStart(decimals + 1, '0');
  const whole = decimals ? digits.slice(0, -decimals) : digits;
  const fraction = decimals ? digits.slice(-decimals).replace(/0+$/, '') : '';
  return fraction ? `${whole}.${fraction}` : whole;
}

function Verdict({ pass, unknown = false }) {
  return (
    <span className={`verdict ${unknown ? 'neutral' : pass ? 'pass' : 'fail'}`}>
      <span className="status-dot" aria-hidden="true" />
      {unknown ? 'Inconclusive' : pass ? 'Pass' : 'Fail'}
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

function ReleaseGate({ gate }) {
  if (!gate) return null;
  return (
    <section className="panel" aria-labelledby="gate-heading">
      <div className="section-title">
        <h2 id="gate-heading">Release gate</h2>
        <Verdict pass={gate.status === 'pass'} unknown={gate.status === 'inconclusive'} />
      </div>
      <p className="section-note">
        {gate.snapshot.coherent ? 'Starting token accounts and runtime clock matched.' : 'The two branches started from different state.'}
        {' '}The selected accounting uses the {gate.accounting} amount. The budget allows up to {gate.maxComputeIncrease} additional compute units per transaction.
      </p>
      <div className="table-scroll">
        <table>
          <thead><tr><th scope="col">Affected workflow</th><th scope="col">Before CU</th><th scope="col">After CU</th><th scope="col">Delta</th><th scope="col">Budget</th><th scope="col">Accounting</th></tr></thead>
          <tbody>
            {gate.workflows.map((flow) => (
              <tr key={flow.id}>
                <th scope="row">{flow.id === 'invoice' ? 'Invoice' : 'Vault deposit'}</th>
                <td>{flow.beforeUnits ?? '—'}</td><td>{flow.afterUnits ?? '—'}</td><td>{flow.delta ?? '—'}</td>
                <td><Verdict pass={flow.computePass} unknown={flow.computePass === null} /></td>
                <td><Verdict pass={flow.accountingPass} /></td>
              </tr>
            ))}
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
  const runner = report.runner;
  const workflowUrl = /^[\w.-]+\/[\w.-]+$/.test(runner?.repository ?? '') && /^\d{1,20}$/.test(runner?.runId ?? '')
    ? `https://github.com/${runner.repository}/actions/runs/${runner.runId}` : null;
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
        {workflowUrl && <div><dt>Runner</dt><dd><a href={workflowUrl}>GitHub Actions run ↗</a></dd></div>}
        {report.manifest && (
          <>
            <div><dt>Starting accounts</dt><dd><code>{report.manifest.startingTokenAccounts}</code></dd></div>
            <div><dt>Dependency lock</dt><dd><code>{report.manifest.dependencyLockHash}</code></dd></div>
          </>
        )}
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

function Reproduce() {
  const repository = process.env.IMPACT_GITHUB_REPOSITORY;
  const repoUrl = /^[\w.-]+\/[\w.-]+$/.test(repository ?? '') ? `https://github.com/${repository}` : null;
  return (
    <section className="panel reproduce" id="reproduce">
      <div className="section-title">
        <h2>Run the same test</h2>
        {repoUrl && <a className="button primary" href={`${repoUrl}/actions/workflows/release-replay.yml`}>Open GitHub Actions ↗</a>}
      </div>
      <p className="section-note">Fork the repository, open <strong>Actions → Release Replay</strong>, and select <strong>Run workflow</strong>. Enter 500 basis points for a 5% fee. Download the evidence from the finished run.</p>
      <div className="command"><span>Linux or macOS · Node 22+</span><pre>{'npm ci --include=optional\nnpm run gate -- --fee-bps 500'}</pre></div>
      <p className="section-note">The runner executes Token-2022 in a local Solana VM. The invoice and share calculations in this report are application models.</p>
      <p className="section-note">
        {repoUrl ? <a href={`${repoUrl}/actions/workflows/vault-rehearsal.yml`}>Vault Rehearsal ↗</a> : <strong>Vault Rehearsal</strong>}
        {' '}builds two versions of a custom program, migrates the same vault accounts, and checks deposits and withdrawals.
      </p>
      <EvidenceImport />
    </section>
  );
}

export function Brand() {
  return <a className="brand" href="/"><img src="/icon.svg" width="34" height="34" alt="" />Diffbound</a>;
}

export function Report({ report, id, origin, children }) {
  const { fixture, baseline, candidate, observations } = report;
  const amount = (value) => formatAmount(value, fixture.decimals);
  const beforeFee = percent.format(baseline.policy.transferFeeBasisPoints / 10000);
  const afterFee = percent.format(candidate.policy.transferFeeBasisPoints / 10000);
  const demoCase = (outcome) => ({
    pass: outcome.pass, invoicePaid: outcome.payment.invoicePaid, shares: amount(outcome.deposit.sharesIssued),
  });
  return (
    <>
      <header className="topbar">
        <div className="wrap topbar-inner">
          <Brand />
          <nav aria-label="Report navigation"><a href="#run">Run a replay</a><a href="#trace">Trace</a><a href="#reproduce">Reproduce</a></nav>
          <span className="report-origin"><span className="status-dot" aria-hidden="true" />{origin}</span>
        </div>
      </header>
      <main className="wrap main">
        <section className="intro">
          <div>
            <p className="context">Solana release verification</p>
            <h1>See what changes<br className="hero-break" /> before you ship.</h1>
            <p className="description">Run the same payment and deposit before and after a token policy change. See what the apps record, what the accounts receive, and where they disagree.</p>
            <div className="intro-actions"><a className="button primary" href="#run">Run a replay ↓</a><a className="button" href="#trace">Inspect the evidence</a></div>
          </div>
          <div className="policy-change">
            <span>Token-2022 transfer fee</span>
            <strong>{beforeFee} <span aria-hidden="true">→</span><span className="sr-only"> to </span> {afterFee}</strong>
            <div className="credit-bar" aria-hidden="true"><div style={{ inlineSize: `${100 * Number(candidate.merchant.spendableCredit) / Number(candidate.merchant.debit || 1)}%` }} /></div>
            <p>{amount(candidate.merchant.spendableCredit)} of {amount(candidate.merchant.debit)} tokens received</p>
          </div>
        </section>

        <LiveReplay />

        <ReplayDemo recorded={Boolean(report.fixtureHash)} debit={amount(candidate.merchant.debit)}
          credit={amount(candidate.merchant.spendableCredit)} fee={amount(candidate.merchant.withheld)}
          cases={{ gross: demoCase(observations.candidate), net: demoCase(observations.corrected) }} />

        <section id="trace" className="stages" aria-label="Replay verdicts">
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
            The sender pays <strong>{amount(candidate.merchant.debit)}</strong>. With the candidate fee, the recipient can spend <strong>{amount(candidate.merchant.spendableCredit)}</strong>.
            {' '}The corrected invoice stays {observations.corrected.payment.invoicePaid ? 'paid' : 'open'} and the vault issues <strong>{amount(observations.corrected.deposit.sharesIssued)}</strong> shares.
          </p>
        </div>
        <Transfers report={report} amount={amount} />
        <ReleaseGate gate={report.gate} />
        <Evidence report={report} id={id} />
        <FeePreview />
        <Reproduce />
        {children}
      </main>
    </>
  );
}
