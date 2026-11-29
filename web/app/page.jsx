import { redirect } from 'next/navigation';
import { exampleReport, getLocalReport, isRunId } from './report-data.js';
import { Report, ReportLookup } from './report-view.jsx';

export const dynamic = 'force-dynamic';

export default async function Home({ searchParams }) {
  const { run } = await searchParams;
  const typedId = typeof run === 'string' ? run.trim().toLowerCase() : '';
  const defaultId = process.env.IMPACT_DEFAULT_RUN_ID;
  if (isRunId(typedId)) redirect(`/reports/${typedId}`);
  if (run === undefined && isRunId(defaultId)) redirect(`/reports/${defaultId}`);

  let local = null;
  let error;
  try {
    local = await getLocalReport();
  } catch {
    error = 'The local replay report could not be loaded.';
  }
  return (
    <Report report={local ?? exampleReport} origin={local ? 'Local replay' : 'Illustrative example'}>
      <ReportLookup error={run !== undefined ? 'Enter a 64-character hexadecimal run ID.' : error} />
    </Report>
  );
}
