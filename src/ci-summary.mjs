import { appendFile, readFile } from 'node:fs/promises';

const report = JSON.parse(await readFile(new URL('../artifacts/report.json', import.meta.url), 'utf8'));
const { gate, manifest } = report;
const verdict = (pass) => pass === null ? 'Inconclusive' : pass ? 'Pass' : 'Fail';
const summary = [
  '## Release Trace',
  '',
  `**Release gate: ${gate.status.toUpperCase()}** using ${gate.accounting} accounting.`,
  '',
  `Transfer fee: ${gate.change.before / 100}% → ${gate.change.after / 100}%.`,
  `Same starting token accounts and clock: ${verdict(gate.snapshot.coherent)}.`,
  '',
  '| Workflow | Baseline CU | Candidate CU | CU change | Budget | Accounting |',
  '| :-- | --: | --: | --: | :-- | :-- |',
  ...gate.workflows.map((flow) =>
    `| ${flow.id} | ${flow.beforeUnits} | ${flow.afterUnits} | ${flow.delta ?? '—'} | ${verdict(flow.computePass)} | ${verdict(flow.accountingPass)} |`),
  '',
  `Fixture SHA-256: \`${report.fixtureHash}\``,
  `Dependency lock SHA-256: \`${manifest.dependencyLockHash}\``,
  '',
  'Download **release-trace-evidence** to inspect the measured balances and the replay inputs.',
].join('\n');

if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, summary + '\n');
else console.log(summary);
