import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const sourceUrl = 'https://solana.com/developers/docs/tokens/extensions/transfer-fees';
const key = process.env.FIRECRAWL_API_KEY?.trim();
if (!key) throw new Error('Set FIRECRAWL_API_KEY in .env');

const response = await fetch('https://api.firecrawl.dev/v2/scrape', {
  method: 'POST',
  headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({
    url: sourceUrl,
    formats: ['markdown', { type: 'changeTracking', tag: 'change-impact-lab-token-fees' }],
    onlyMainContent: true,
  }),
  redirect: 'error',
  signal: AbortSignal.timeout(60000),
});
if (!response.ok) throw new Error(`Firecrawl scrape failed: HTTP ${response.status}`);
const result = await response.json();
const tracking = result.data?.changeTracking;
if (!result.success || !['new', 'same', 'changed', 'removed'].includes(tracking?.changeStatus)) {
  throw new Error('Firecrawl returned no recognized change status');
}
if (tracking.changeStatus === 'removed') throw new Error('Upstream page was removed. Review the source before replaying.');
const markdown = result.data.markdown;
if (typeof markdown !== 'string' || !markdown.trim()) throw new Error('Firecrawl returned no upstream content');
const hash = (input) => createHash('sha256').update(input).digest('hex');
const contentHash = hash(markdown);

async function optionalArtifact(name) {
  return readFile(new URL(`../artifacts/${name}`, import.meta.url), 'utf8').catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
}

const [saved, report] = await Promise.all([optionalArtifact('upstream.json'), optionalArtifact('report.json')]);
const previous = saved ? JSON.parse(saved) : undefined;
console.log(`Firecrawl status: ${tracking.changeStatus}`);
if (previous?.source?.contentHash === contentHash && report && previous.reportHash === hash(report)) {
  console.log('Current content already has a matching replay.');
} else {
  const replay = spawnSync(process.execPath, [fileURLToPath(new URL('./replay.mjs', import.meta.url))], {
    stdio: 'inherit',
    timeout: 120000,
  });
  if (replay.error) throw replay.error;
  if (replay.status !== 0) throw new Error('Replay failed. The upstream checkpoint was not advanced.');

  const newReport = await optionalArtifact('report.json');
  if (!newReport) throw new Error('Replay produced no report');
  const next = {
    reportHash: hash(newReport),
    source: { url: sourceUrl, contentHash, status: tracking.changeStatus, checkedAt: new Date().toISOString() },
  };
  const checkpoint = new URL('../artifacts/upstream.json', import.meta.url);
  const temporary = new URL(`../artifacts/upstream-${process.pid}.tmp`, import.meta.url);
  await writeFile(temporary, JSON.stringify(next, null, 2) + '\n');
  await rename(temporary, checkpoint);
  console.log('Upstream evidence is linked to this report. Run npm run publish to store it.');
}
