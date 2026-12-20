import { readFileSync } from 'node:fs';

export const fixture = JSON.parse(readFileSync(new URL('./fixtures/pat200005.record.json', import.meta.url), 'utf8'));
export const medicationFact = { noteId: 'note:46950581', category: 'medication', name: 'paracetamol',
  generic: 'paracetamol', detail: '1000 mg', status: 'given', date: '', quote: 'we gave 1000mg paracetamol.' };
export const allergyFact = { noteId: 'note:46950582', category: 'allergy', name: 'paracetamol',
  generic: 'paracetamol', detail: '', status: 'present', date: '',
  quote: 'the patient has developed an allergy to paracetamol medication' };
export const medId = `nf:46950581:${fixture.notes[0].text.indexOf(medicationFact.quote)}:medication`;
export const allergyId = `nf:46950582:${fixture.notes[1].text.indexOf(allergyFact.quote)}:allergy`;

export function fakeLlm(overrides = {}) {
  const requests = [];
  const responses = { note_facts: { facts: [medicationFact, allergyFact] }, ingredient_lookup: { items: [] },
    clinical_map: { treatments: [], allergyExposures: [] },
    connections: { links: [] }, narrative: {
      headline: { text: 'Paracetamol allergy needs attention.', factIds: [allergyId] },
      story: [{ text: 'Paracetamol 1000 mg was given on 07 Dec 2026.', factIds: [medId] },
        { text: 'An allergy to paracetamol was subsequently documented.', factIds: [allergyId] }],
      risks: [{ title: 'Repeat paracetamol reaction', reasoning: 'An allergy to paracetamol was documented.', watch: 'Avoid paracetamol.', basis: 'clinical-reasoning', priority: 'high', factIds: [allergyId] }],
    }, ...overrides };
  return { requests, stats: () => ({ calls: requests.length, model: 'fake-gemini' }),
    async json(request) {
      requests.push(request);
      const response = responses[request.name];
      if (response instanceof Error) throw response;
      if (typeof response === 'function') return response(request);
      if (!response) throw new Error(`Unexpected LLM call: ${request.name}`);
      return structuredClone(response);
    } };
}
