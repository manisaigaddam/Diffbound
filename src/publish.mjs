import { createHash } from 'node:crypto';
import { appendFile, readFile } from 'node:fs/promises';

const mode = process.argv.slice(2);
if (mode.length > 1 || (mode.length === 1 && mode[0] !== '--public')) {
  throw new Error('Usage: npm run publish [-- --public]');
}

const origin = new URL(process.env.SUPABASE_URL ?? 'https://unset.invalid');
const key = process.env.SUPABASE_SECRET_KEY?.trim();
if (origin.protocol !== 'https:' || origin.href !== `${origin.origin}/`
    || !origin.hostname.endsWith('.supabase.co') || !key) {
  throw new Error('Set SUPABASE_URL to your Supabase project URL and SUPABASE_SECRET_KEY in .env');
}

const rawReport = await readFile(new URL('../artifacts/report.json', import.meta.url), 'utf8');
const report = JSON.parse(rawReport);
const upstream = await readFile(new URL('../artifacts/upstream.json', import.meta.url), 'utf8')
  .then(JSON.parse)
  .catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
const sha256 = (input) => createHash('sha256').update(input).digest('hex');
if (upstream?.reportHash === sha256(rawReport)) report.upstream = upstream.source;
const { GITHUB_REPOSITORY: repository, GITHUB_RUN_ID: runId, DIFFBOUND_JOB_ID: jobId } = process.env;
if (/^[\w.-]+\/[\w.-]+$/.test(repository ?? '') && /^\d{1,20}$/.test(runId ?? '')) {
  report.runner = { repository, runId, ...(jobId ? { jobId } : {}) };
}
const id = sha256(JSON.stringify(report));
const headers = { apikey: key, 'Content-Type': 'application/json' };
if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;
const response = await fetch(new URL('/rest/v1/rpc/publish_impact_run', origin), {
  method: 'POST',
  headers,
  body: JSON.stringify({ p_run_id: id, p_report: report, p_publish: mode[0] === '--public' }),
  redirect: 'error',
  signal: AbortSignal.timeout(15000),
});
if (!response.ok) {
  const body = await response.json().catch(() => null);
  const code = typeof body?.code === 'string' && /^[A-Z0-9]+$/.test(body.code) ? ` (${body.code})` : '';
  throw new Error(`Supabase publication failed: HTTP ${response.status}${code}. Check the key and apply supabase/schema.sql.`);
}
if (await response.json() !== id) throw new Error('Supabase returned a different run ID');
console.log(`Stored run ${id}`);
if (mode[0] === '--public') {
  console.log('Demo report is readable through get_impact_report.');
  if (process.env.GITHUB_STEP_SUMMARY) {
    await appendFile(process.env.GITHUB_STEP_SUMMARY, [
      '## Published Diffbound demo',
      '',
      'Copy this value into the Vercel environment variable `IMPACT_DEFAULT_RUN_ID`, then redeploy.',
      '',
      `\`${id}\``,
      '',
      `The direct report path is \`/reports/${id}\`.`,
      '',
    ].join('\n'));
  }
}
