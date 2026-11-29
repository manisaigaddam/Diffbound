import { getPublishedReport } from '../../report-data.js';
import { Report, ReportLookup } from '../../report-view.jsx';

export const dynamic = 'force-dynamic';

export default async function PublishedReport({ params }) {
  const { id } = await params;
  let report;
  let message;
  try {
    report = await getPublishedReport(id);
    if (!report) message = 'This run is private or does not exist.';
  } catch {
    message = 'The published report could not be loaded.';
  }
  if (message) {
    return (
      <main className="wrap missing">
        <a className="brand" href="/">Change Impact Lab</a>
        <h1>Report unavailable</h1>
        <ReportLookup error={message} />
      </main>
    );
  }
  return <Report report={report} id={id} origin="Published run" />;
}
