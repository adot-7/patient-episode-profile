import React from 'react';
import { sourceName } from './format.js';

export default function CoverageNotice({ coverage }) {
  const issues = Object.entries(coverage?.perEndpoint || {}).filter(([, endpoint]) => !endpoint.ok || endpoint.truncated);
  const failedNotes = coverage?.notes?.failed || 0;
  if (!issues.length && !failedNotes) return null;
  return <div className="notice amber coverage-notice" role="status"><strong>Some chart data is incomplete.</strong><ul>
    {issues.map(([endpoint, data]) => <li key={endpoint}>{sourceName(endpoint)}: {data.ok ? `partial response (${data.rows ?? 0} records returned)` : `unavailable${data.error ? ` — ${data.error}` : ''}`}.</li>)}
    {!!failedNotes && <li>{failedNotes} note bodies could not be retrieved.</li>}
  </ul></div>;
}
