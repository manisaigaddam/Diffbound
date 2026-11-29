import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { setTimeout } from 'node:timers/promises';
import { parseFixture } from './checks.mjs';

const origin = new URL(process.env.SUPABASE_URL ?? 'https://invalid.example');
const key = process.env.SUPABASE_SECRET_KEY?.trim();
if (!key || origin.protocol !== 'https:' || !origin.hostname.endsWith('.supabase.co') || origin.href !== `${origin.origin}/`) {
  throw new Error('Configure the Supabase project and Actions secret first.');
}
const headers = { apikey: key, 'Content-Type': 'application/json' };
if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;
const manual = process.env.GITHUB_EVENT_NAME === 'workflow_dispatch';
const stop = Date.now() + (manual ? 12 * 60000 : 45000);
const artifacts = new URL('../artifacts/', import.meta.url);
await mkdir(artifacts, { recursive: true });

async function rpc(name, input) {
  const response = await fetch(new URL(`/rest/v1/rpc/${name}`, origin), {
    method: 'POST', headers, body: JSON.stringify(input), redirect: 'error', signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error(`${name} failed with HTTP ${response.status}`);
  return response.json();
}

function run(script, args, env = process.env) {
  const result = spawnSync(process.execPath, [fileURLToPath(new URL(script, import.meta.url)), ...args], {
    encoding: 'utf8', timeout: 90000, env,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${script} returned exit ${result.status}`);
  return result.stdout;
}

while (Date.now() < stop) {
  const job = await rpc('claim_diffbound_replay', {});
  if (!job) {
    await setTimeout(manual ? 3000 : 4000);
    continue;
  }
  let reportId = null;
  try {
    const fixture = parseFixture(job.fixture);
    const path = new URL('live-fixture.json', artifacts);
    await writeFile(path, JSON.stringify(fixture));
    run('./replay.mjs', ['--fixture', fileURLToPath(path)]);
    const output = run('./publish.mjs', ['--public'], { ...process.env, DIFFBOUND_JOB_ID: job.id });
    reportId = /Stored run ([a-f0-9]{64})/.exec(output)?.[1] ?? null;
    if (!reportId) throw new Error('The publisher did not return a report ID.');
  } catch (error) {
    console.error(`Replay ${job.id} failed: ${error.message}`);
  }
  const updated = await rpc('finish_diffbound_replay', { p_job: job.id, p_report: reportId });
  if (!updated) throw new Error('Could not save replay status.');
  console.log(`${job.id} ${reportId ?? 'FAILED'}`);
}
