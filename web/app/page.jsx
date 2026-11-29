import { redirect } from 'next/navigation';
import { exampleReport, getLocalReport, getPublishedReport, isRunId } from './report-data.js';
import { Report, ReportLookup } from './report-view.jsx';

export const dynamic = 'force-dynamic';

export default async function Home({ searchParams }) {
  const { run } = await searchParams;
  const typedId = typeof run === 'string' ? run.trim().toLowerCase() : '';
  const defaultId = process.env.IMPACT_DEFAULT_RUN_ID;
  if (isRunId(typedId)) redirect(`/reports/${typedId}`);

  let local = null;
  let error;
  if (run === undefined && isRunId(defaultId)) {
    try {
      const published = await getPublishedReport(defaultId);
      if (published) return <Report report={published} id={defaultId} origin="Published run" />;
      error = 'The configured demo report is private or unavailable.';
    } catch {
      error = 'The published demo report could not be loaded.';
    }
  }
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
