import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

process.env.BHARATCODE_API_KEY = 'test-key';
process.env.BHARATCODE_MODEL = 'qwen-3.8-27b';
process.env.ANTHROPIC_MODEL = 'claude-haiku-4-5-20251001';
const originalAnthropicKey = process.env.ANTHROPIC_API_KEY;
const originalMode = process.env.AI_PROVIDER;
const originalCache = process.env.AI_CACHE_MS;
process.env.AI_PROVIDER = 'auto';
process.env.AI_CACHE_MS = '0';
process.env.GEMINI_MIN_INTERVAL_MS = '0';
process.env.GEMINI_TPM = '0';
delete process.env.ANTHROPIC_API_KEY;

const { generateEpisodeSummary, generateLongitudinalSummary, formatStructuredSummary } = await import('../server/ai.js');
const originalFetch = globalThis.fetch;
const episodeHeadings = ['Presentation', 'Hospital Course', 'Diagnoses and Problems', 'Key Medications', 'Investigations', 'Follow-up / Open Items'];
const longitudinalHeadings = ['Overall clinical story', 'Diagnoses by episode', 'Condition and investigation trends', 'Medication course', 'Recorded background', 'Monitoring considerations'];
function structuredResponse(headings, firstText) {
  return JSON.stringify({ sections: headings.map((title, index) => ({ title, items: [index === 0 ? firstText : 'Not recorded in supplied records.'] })) });
}

function extractionResponse(prompt) {
  if (!prompt.startsWith('NOTE_EVIDENCE_SELECTION:')) return null;
  const { passages } = JSON.parse(prompt.split('\n\n').at(-1));
  return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reviewedIds: passages.map((passage) => passage.id), selectedIds: passages.slice(0, 1).map((passage) => passage.id) }) } }] }) };
}

before(() => {
  globalThis.fetch = async (url, options) => {
    assert.equal(url, 'https://bharatcode.ai/api/model/v1/chat/completions');
    const body = JSON.parse(options.body);
    const extracted = extractionResponse(body.messages[1].content);
    if (extracted) return extracted;
    assert.equal(body.model, 'qwen-3.8-27b');
    assert.deepEqual(body.chat_template_kwargs, { enable_thinking: false });
    assert.match(body.messages[0].content, /Never fabricate/);
    assert.doesNotMatch(body.messages[1].content, /22 Jun 2026/);
    assert.match(body.messages[1].content, /03 JUN 2026/);
    assert.ok(body.messages[1].content.length < 70000);
    return {
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: structuredResponse(episodeHeadings, 'Recorded episode facts.') } }] }),
    };
  };
});

after(() => {
  globalThis.fetch = originalFetch;
  if (originalAnthropicKey === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = originalAnthropicKey;
  if (originalMode === undefined) delete process.env.AI_PROVIDER;
  else process.env.AI_PROVIDER = originalMode;
  if (originalCache === undefined) delete process.env.AI_CACHE_MS;
  else process.env.AI_CACHE_MS = originalCache;
});

test('BharatCode summary request is bounded and episode-scoped', async () => {
  const result = await generateEpisodeSummary({
    episode: { id: '1-19337733', label: '03 JUN 2026 - PPG-EMERGENCY MEDICINE' },
    demographics: { age: '52', sex: 'M', admitDate: '22 Jun 2026', ward: 'Current ward' },
    diagnoses: [{ diagnosis: 'Recorded diagnosis', isPrimary: true }],
    problems: [],
    complaints: [],
    allergies: { items: [] },
    medications: [],
    labOrders: [],
    radOrders: [],
    vitals: [],
    notes: [{ title: 'Progress note', content: ['recorded '.repeat(100000)] }],
  });

  assert.equal(result.model, 'qwen-3.8-27b');
  assert.match(result.summary, /^Presentation\n- Recorded episode facts\./);
  assert.equal(result.sections.length, 6);
});

test('falls back to Anthropic Haiku when BharatCode fails', async () => {
  process.env.ANTHROPIC_API_KEY = 'anthropic-test-key';
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    if (url.includes('bharatcode.ai')) {
      return { ok: false, status: 503, text: async () => 'provider unavailable' };
    }
    assert.equal(url, 'https://api.anthropic.com/v1/messages');
    assert.equal(options.headers['x-api-key'], 'anthropic-test-key');
    assert.equal(options.headers['anthropic-version'], '2023-06-01');
    const body = JSON.parse(options.body);
    assert.equal(body.model, 'claude-haiku-4-5-20251001');
    assert.equal(body.max_tokens, 1800);
    assert.equal(body.messages[0].role, 'user');
    assert.equal(body.output_config.format.type, 'json_schema');
    assert.equal(body.output_config.format.schema.properties.sections.required.length, 6);
    assert.equal(body.output_config.format.schema.properties.sections.properties.Presentation.properties.item1.pattern, '^.{1,220}$');
    return {
      ok: true,
      status: 200,
      json: async () => ({ content: [{ type: 'text', text: structuredResponse(episodeHeadings, 'Anthropic fallback facts.') }] }),
    };
  };

  const result = await generateEpisodeSummary({ episode: { id: '2-3' }, demographics: {}, notes: [] });

  assert.equal(calls.length, 2);
  assert.equal(result.provider, 'anthropic');
  assert.equal(result.model, 'claude-haiku-4-5-20251001');
  assert.match(result.summary, /^Presentation\n- Anthropic fallback facts\./);
});

test('longitudinal AI groups diagnoses and maintains chronology without a redundant event timeline', async () => {
  const previousLimit = process.env.NOTE_SYNTHESIS_CHARS;
  process.env.NOTE_SYNTHESIS_CHARS = '12000';
  globalThis.fetch = async (_url, options) => {
    const body = JSON.parse(options.body);
    const prompt = body.messages[1].content;
    const extracted = extractionResponse(prompt);
    if (extracted) return extracted;
    assert.equal(body.max_tokens, 3600);
    assert.ok(prompt.indexOf('Episode 1') < prompt.indexOf('Episode 2'));
    assert.doesNotMatch(prompt, /earlier-episode|later-episode/);
    assert.match(prompt, /do not predict|Do not predict/);
    assert.match(prompt, /from earliest through intermediate visits to latest/);
    assert.match(prompt, /Former smoker/);
    assert.match(prompt, /Platelets/);
    assert.match(prompt, /No lab values|no lab values/i);
    assert.ok(prompt.length < 140000);
    return { ok: true, json: async () => ({ choices: [{ message: { content: structuredResponse(longitudinalHeadings, 'Connected recorded story.') } }] }) };
  };
  try {
    const result = await generateLongitudinalSummary([
      { episode: { id: 'later-episode', startDate: '2026-02-01' }, notes: [{ content: ['x'.repeat(100000)] }] },
      { episode: { id: 'earlier-episode', startDate: '2025-01-01' }, backgroundHistory: [{ value: 'Former smoker' }], labOrders: [{ name: 'CBC', results: [{ name: 'Platelets', value: '80', unit: '10^9/L', dateTime: '2025-01-01' }] }] },
    ]);
    assert.equal(result.episodeCount, 2);
    assert.match(result.summary, /Connected recorded story/);
  } finally {
    if (previousLimit === undefined) delete process.env.NOTE_SYNTHESIS_CHARS;
    else process.env.NOTE_SYNTHESIS_CHARS = previousLimit;
  }
});

test('both provider failures produce an actionable error without a fabricated summary', async () => {
  process.env.ANTHROPIC_API_KEY = 'invalid-key';
  globalThis.fetch = async (url) => ({ ok: false, status: String(url).includes('anthropic') ? 401 : 503, text: async () => 'provider unavailable' });
  await assert.rejects(generateLongitudinalSummary([{ episode: { id: '1-1' } }]), (error) => error.status === 502 && /Anthropic authentication failed/.test(error.message));
});

test('structured summaries reject missing final sections and sort dated timeline items', () => {
  const parsed = JSON.parse(structuredResponse(longitudinalHeadings, 'Recorded story.'));
  parsed.sections[1].items = ['2026-11-02: Later diagnosis recorded.', '2026-03-23: Earlier diagnosis recorded.'];
  const result = formatStructuredSummary(JSON.stringify(parsed), longitudinalHeadings);
  assert.match(result.sections[1].items[0], /^2026-03-23/);
  assert.equal(result.sections.at(-1).title, 'Monitoring considerations');
  parsed.sections.pop();
  assert.throws(() => formatStructuredSummary(JSON.stringify(parsed), longitudinalHeadings), /missing required/);
  assert.throws(() => formatStructuredSummary('{"sections":[', longitudinalHeadings), /incomplete or invalid/);
});

test('truncated provider output falls back instead of becoming a ready summary', async () => {
  process.env.ANTHROPIC_API_KEY = 'fixture-anthropic-key';
  globalThis.fetch = async (url) => ({ ok: true, json: async () => String(url).includes('anthropic')
    ? { stop_reason: 'end_turn', content: [{ type: 'text', text: structuredResponse(episodeHeadings, 'Complete fallback.') }] }
    : { choices: [{ finish_reason: 'length', message: { content: 'Presentation only, cut off' } }] } });
  const result = await generateEpisodeSummary({ episode: { id: '1-1' } });
  assert.equal(result.provider, 'anthropic');
  assert.equal(result.sections.at(-1).title, 'Follow-up / Open Items');
});

test('fixed-slot output normalizes into complete sections and rejects JSON null', () => {
  const content = { sections: Object.fromEntries(episodeHeadings.map((title) => [title, { item1: 'Not recorded in supplied records.', item2: '' }])) };
  const result = formatStructuredSummary(JSON.stringify(content), episodeHeadings);
  assert.equal(result.sections.length, 6);
  assert.ok(result.sections.every((section) => section.items.length === 1));
  assert.throws(() => formatStructuredSummary('null', episodeHeadings), /missing required/);
});

test('Anthropic billing failure is distinguishable from an invalid API key', async () => {
  process.env.ANTHROPIC_API_KEY = 'fixture-key';
  globalThis.fetch = async (url) => ({ ok: false, status: String(url).includes('anthropic') ? 400 : 503, text: async () => String(url).includes('anthropic') ? 'Your credit balance is too low to access the Anthropic API.' : 'Model unavailable' });
  await assert.rejects(generateEpisodeSummary({ episode: { id: '1-1' } }), (error) => /Anthropic has insufficient API credits/.test(error.message) && !/authentication failed/.test(error.message));
});

test('large episode prompts sample source measurements and orders instead of sending thousands of duplicate records', async () => {
  globalThis.fetch = async (_url, options) => {
    const prompt = JSON.parse(options.body).messages[1].content;
    const payload = JSON.parse(prompt.split('\n\n').at(-1));
    assert.equal(payload.vitals.length, 24);
    assert.equal(payload.inputCoverage.vitals.available, 6000);
    assert.ok(prompt.length < 70000);
    assert.doesNotMatch(prompt, /"provenance"/);
    return { ok: true, json: async () => ({ choices: [{ message: { content: structuredResponse(episodeHeadings, 'Not recorded in supplied records.') } }] }) };
  };
  const result = await generateEpisodeSummary({ episode: { id: 'large' }, vitals: Array.from({ length: 6000 }, (_, index) => ({ dateTime: new Date(Date.UTC(2026, 0, 1) + index * 60000).toISOString(), measurements: [{ name: 'PULSE', value: '80' }], provenance: [{ endpoint: 'repetitive metadata' }] })), medications: Array.from({ length: 5000 }, () => ({ medication: 'Source medication', status: 'PENDING' })) });
  assert.equal(result.sections.length, 6);
});

test('longitudinal trimming protects sparse fetched note bodies and exposes actual source coverage', async () => {
  const bodies = [0, 66, 133, 199].map((position) => ({ noteIen: `source-${position}`, title: 'Nursing note', dateOfEntry: '2026-06-22', content: [`Recorded source observation ${position}. `.repeat(10), 'Medication NOT ADMINISTERED because approval was not given.'] }));
  const patients = Array.from({ length: 19 }, (_, index) => ({
    episode: { id: `visit-${index}`, startDate: '2026-06-22' },
    notes: Array.from({ length: 200 }, (_, position) => {
      const body = index < 5 && bodies.find((note) => note.noteIen === `source-${position}`);
      return body || { noteIen: `${index}-header-${position}`, title: 'Unfetched note header', content: [] };
    }),
    medications: Array.from({ length: 120 }, () => ({ medication: 'Recorded medication '.repeat(15), status: 'PENDING' })),
  }));
  let sent;
  globalThis.fetch = async (_url, options) => {
    const prompt = JSON.parse(options.body).messages[1].content;
    sent = JSON.parse(prompt.split('\n\n').at(-1));
    const notePayload = JSON.parse(prompt.split('\n\n').at(-2));
    const fullNotes = notePayload.noteEvidence;
    assert.deepEqual(sent.slice(0, 2).map((record) => record.episode.id), ['Episode 1', 'Episode 2']);
    assert.doesNotMatch(prompt, /"(?:id|episodeId)":"visit-\d+"/);
    assert.equal(fullNotes.length, 4);
    assert.ok(fullNotes.every((note) => note.content.endsWith('Medication NOT ADMINISTERED because approval was not given.') && !note.truncated));
    assert.ok(fullNotes.every((note) => note.sourceEpisodeIds.length === 5 && note.sourceEpisodeIds.every((id) => /^Episode \d+$/.test(id))));
    assert.equal(sent[0].inputCoverage.notes.available, 200);
    assert.equal(sent[0].inputCoverage.notes.bodiesAvailable, 4);
    assert.equal(sent[0].inputCoverage.medications.available, 120);
    assert.ok(sent[0].inputCoverage.medications.included < 32);
    assert.ok(JSON.stringify(sent).length <= 100000);
    assert.ok(prompt.length < 140000);
    assert.doesNotMatch(prompt, /Unfetched note header/);
    return { ok: true, json: async () => ({ choices: [{ message: { content: structuredResponse(longitudinalHeadings, 'Not recorded in supplied records.') } }] }) };
  };
  const result = await generateLongitudinalSummary(patients);
  assert.equal(result.inputCoverage.notes.fetchedBodyInstances, 20);
  assert.equal(result.inputCoverage.notes.uniqueFetchedBodies, 4);
  assert.equal(result.inputCoverage.notes.includedUniqueBodies, 4);
  assert.equal(result.inputCoverage.notes.duplicateBodyInstances, 16);
  assert.equal(result.inputCoverage.notes.omittedUniqueBodies, 0);
  assert.deepEqual(result.inputCoverage.episodes[0].notes, sent[0].inputCoverage.notes);
});
