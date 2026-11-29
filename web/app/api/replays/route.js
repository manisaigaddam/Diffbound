import { isRunId } from '../../evidence-format.js';
import { getPublishedReport } from '../../report-data.js';

export const dynamic = 'force-dynamic';
const jobId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function rpc(name, body) {
  const url = new URL(process.env.SUPABASE_URL ?? 'https://invalid.example');
  const key = process.env.SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!key?.startsWith('sb_publishable_') || url.protocol !== 'https:' ||
      !url.hostname.endsWith('.supabase.co') || url.href !== `${url.origin}/`) {
    throw new Error('The replay queue is not connected.');
  }
  const response = await fetch(new URL(`/rest/v1/rpc/${name}`, url), {
    method: 'POST',
    headers: { apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify(body), redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000),
  });
  const data = await response.json();
  if (!response.ok && data?.code !== 'P0001') throw new Error('The replay queue is unavailable.');
  return data;
}

const smallInteger = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

export async function POST(request) {
  const length = Number(request.headers.get('content-length'));
  if (!request.headers.get('content-type')?.startsWith('application/json') || length > 1024) {
    return Response.json({ error: 'Send a replay configuration under 1 KiB.' }, { status: 400 });
  }
  let input;
  try {
    const text = await request.text();
    if (text.length > 1024) throw new Error();
    input = JSON.parse(text);
  } catch {
    return Response.json({ error: 'Use a valid replay configuration.' }, { status: 400 });
  }
  const { amount, due, before, after, accounting, budget } = input ?? {};
  if (![amount, due].every((n) => smallInteger(n, 1, 100000000)) ||
      ![before, after].every((n) => smallInteger(n, 0, 10000)) ||
      !['gross', 'net'].includes(accounting) || !smallInteger(budget, 0, 100000)) {
    return Response.json({ error: 'Use valid amounts, fees, an accounting rule, and a compute budget.' }, { status: 400 });
  }
  try {
    const id = await rpc('queue_diffbound_replay', {
      p_amount: amount, p_due: due, p_old_fee: before, p_new_fee: after, p_accounting: accounting, p_compute: budget,
    });
    if (id?.code === 'P0001') return Response.json({ error: 'The queue is busy. Try again in a few minutes.' }, { status: 429 });
    if (typeof id !== 'string' || !jobId.test(id)) throw new Error();
    return Response.json({ id }, { status: 202 });
  } catch {
    return Response.json({ error: 'The replay queue is unavailable.' }, { status: 503 });
  }
}

export async function GET(request) {
  const id = request.nextUrl.searchParams.get('id');
  if (!id || !jobId.test(id)) return Response.json({ error: 'Invalid replay ID.' }, { status: 400 });
  try {
    const result = await rpc('diffbound_replay_status', { p_job: id });
    if (result === null) return Response.json({ error: 'Replay was not found.' }, { status: 404 });
    if (result.state !== 'complete') return Response.json({ state: result.state });
    if (!isRunId(result.reportId)) throw new Error('Replay has no published report.');
    const report = await getPublishedReport(result.reportId);
    if (!report?.gate) throw new Error('Replay results are not available yet.');
    const { fixture, candidate, observations, gate } = report;
    const stage = gate.accounting === 'gross' ? observations.candidate : observations.corrected;
    const { debit, spendableCredit, withheld } = candidate.merchant;
    return Response.json({
      state: 'complete',
      reportId: result.reportId,
      summary: {
        decimals: fixture.decimals, debit, spendableCredit, withheld,
        due: stage.payment.due, invoicePaid: stage.payment.invoicePaid, shares: stage.deposit.sharesIssued,
        verdict: gate.status, accounting: gate.accounting, workflows: gate.workflows,
      },
    });
  } catch {
    return Response.json({ error: 'Replay status is unavailable.' }, { status: 503 });
  }
}
