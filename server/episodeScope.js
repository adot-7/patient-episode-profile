// Reconcile against the complete structured record first, then keep an Episode and its safety
// context. A finding retains every participating Source, including orders in another Episode.
export function scopeToEpisode({ facts = [], findings = [], sections = {}, links = [] }, episodeId) {
  if (!episodeId) return { facts, findings, sections, links };
  const episodeFacts = new Set(facts.filter((fact) => fact.episodeIds?.includes(episodeId)).map((fact) => fact.id));
  const contextKinds = new Set(['allergy-medication-conflict', 'allergy-unsigned-order', 'allergy-cross-reactivity', 'order-status-mismatch',
    'diagnosis-not-coded', 'medication-not-on-orders', 'given-without-order', 'allergy-not-on-list']);
  const scopedFindings = findings.flatMap((finding) => {
    if (!finding.factIds?.some((id) => episodeFacts.has(id))) return [];
    if (!contextKinds.has(finding.kind) && !['pending-orders', 'given-without-order'].includes(finding.kind)
      && !finding.factIds.every((id) => episodeFacts.has(id))) return [];
    // Grouped lists (unsigned orders, Non-BCMA doses) keep only this Episode's entries.
    return [{ ...finding, factIds: ['pending-orders', 'given-without-order'].includes(finding.kind)
      ? finding.factIds.filter((id) => episodeFacts.has(id)) : finding.factIds }];
  });
  const keep = new Set([...episodeFacts, ...scopedFindings.flatMap((finding) => finding.factIds),
    ...facts.filter((fact) => fact.category === 'allergy').map((fact) => fact.id)]);
  return {
    facts: facts.filter((fact) => keep.has(fact.id)), findings: scopedFindings,
    sections: Object.fromEntries(Object.entries(sections).map(([name, rows]) =>
      [name, rows.filter((row) => (row.factIds || [row.id]).some((id) => keep.has(id)))])),
    links: links.filter((link) => keep.has(link.from) && keep.has(link.to)
      && (episodeFacts.has(link.from) || episodeFacts.has(link.to))),
  };
}
