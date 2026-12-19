import React from 'react';

export default function Pagination({ page, count, size = 50, onChange, label = 'rows' }) {
  if (count <= size) return null;
  return <nav className="pagination" aria-label={`${label} pagination`}>
    <span>{page * size + 1}–{Math.min((page + 1) * size, count)} of {count} {label}</span>
    <button type="button" disabled={!page} onClick={() => onChange(page - 1)} aria-label={`Previous ${label}`}>Previous</button>
    <button type="button" disabled={(page + 1) * size >= count} onClick={() => onChange(page + 1)} aria-label={`Next ${label}`}>Next</button>
  </nav>;
}
