import { getPublishedReport } from '../../../report-data.js';

export const dynamic = 'force-dynamic';

export async function GET(_request, { params }) {
  const { id } = await params;
  try {
    const report = await getPublishedReport(id);
    if (!report) return Response.json({ error: 'Report unavailable' }, { status: 404 });
    return Response.json(report, {
      headers: { 'Content-Disposition': `attachment; filename="change-impact-${id}.json"` },
    });
  } catch {
    return Response.json({ error: 'Evidence unavailable' }, { status: 502 });
  }
}
