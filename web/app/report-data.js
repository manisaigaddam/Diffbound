import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { checkReport, isRunId } from './evidence-format.js';
export { isRunId } from './evidence-format.js';

export async function getLocalReport() {
  if (process.env.IMPACT_LOCAL_REPORT !== '1') return null;
  let contents;
  try {
    contents = await readFile(resolve(process.cwd(), '../artifacts/report.json'), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  const report = checkReport(JSON.parse(contents));
  const attachment = await readFile(resolve(process.cwd(), '../artifacts/upstream.json'), 'utf8')
    .then(JSON.parse)
    .catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
  if (attachment?.reportHash === createHash('sha256').update(contents).digest('hex')) {
    report.upstream = attachment.source;
  }
  return report;
}

export async function getPublishedReport(id) {
  if (!isRunId(id)) return null;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url || !key?.startsWith('sb_publishable_')) throw new Error('Published reports are not configured.');
  const origin = new URL(url);
  if (origin.protocol !== 'https:' || !origin.hostname.endsWith('.supabase.co') ||
      origin.href !== `${origin.origin}/`) throw new Error('The Supabase project URL is invalid.');

  const response = await fetch(new URL('/rest/v1/rpc/get_impact_report', origin), {
    method: 'POST',
    headers: { apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_run_id: id }),
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error('Supabase could not load this report.');
  const report = await response.json();
  return report === null ? null : checkReport(report);
}

const flow = (spendableCredit, withheld) => ({ debit: '10000', spendableCredit, withheld });
const stage = (pass, net, invoicePaid, sharesIssued) => ({
  pass,
  payment: { due: '10000', spendableCredit: net, invoicePaid, pass },
  deposit: { spendableCredit: net, sharesIssued, pass },
});

export const exampleReport = {
  schemaVersion: 1,
  environment: 'Illustrative example',
  fixture: { decimals: 2, transfer: '10000' },
  baseline: { policy: { transferFeeBasisPoints: 0 }, merchant: flow('10000', '0'), vault: flow('10000', '0') },
  candidate: { policy: { transferFeeBasisPoints: 500 }, merchant: flow('9500', '500'), vault: flow('9500', '500') },
  observations: {
    baseline: stage(true, '10000', true, '10000'),
    candidate: stage(false, '9500', true, '10000'),
    corrected: stage(true, '9500', false, '9500'),
  },
};
