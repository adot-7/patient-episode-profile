import React from 'react';
import { statusLabel } from './format.js';

export default function Status({ status, origin }) {
  if (!status) return <span className="muted">Not recorded</span>;
  const label = statusLabel(status, origin);
  if (/^\d+$/.test(String(status))) return <span className="muted">{label}</span>;
  return <span className={`status-pill ${String(status).toUpperCase() === 'ACTIVE' ? 'active' : ''}`}>{label}</span>;
}
