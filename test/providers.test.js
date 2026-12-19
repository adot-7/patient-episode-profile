import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { generateEpisodeSummary } from '../server/ai.js';
import { buildLocalEvidence } from '../server/localEvidence.js';

const originalFetch = globalThis.fetch;
const envKeys = ['AI_PROVIDER', 'AI_CACHE_MS', 'OLLAMA_MODEL', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GEMINI_MODEL', 'GEMINI_FALLBACK_MODELS', 'GEMINI_REASONING_EFFORT', 'GEMINI_LOCAL_FALLBACK', 'GEMINI_FACTS_FALLBACK', 'GEMINI_MIN_INTERVAL_MS', 'GEMINI_TPM', 'GEMINI_MAX_503_RETRIES', 'GEMINI_503_BACKOFF_MS', 'NOTE_SYNTHESIS_CHARS', 'NOTE_BATCH_CHARS'];
let saved;
const headings = ['Presentation', 'Hospital Course', 'Diagnoses and Problems', 'Key Medications', 'Investigations', 'Follow-up / Open Items'];
const patient = {
  episodeId: 'test-local-1',
  episode: { id: 'test-local-1', startDate: '2026-11-02', visitType: 'outpatient' },
  complaints: [],
  problems: [{ problem: 'Coronary artery disease', status: 'ACTIVE', dateOnset: '2026-09-28' }],
  medications: [{ medication: 'Recorded medicine', startDate: '2026-11-03 16:12', status: 'PENDING', schedule: 'BID' }],
  allergies: { items: [{ allergy: 'Recorded allergen', symptoms: 'AGITATION' }] },
};

function selections(schema) {
  return { sections: Object.fromEntries(Object.entries(schema.properties.sections.properties).map(([title, section]) => [title,
    Object.fromEntries(Object.entries(section.properties).map(([slot, property], index) => [slot, index === 0 ? property.enum.find(Boolean) || '' : ''])),
  ])) };
}

function localResponse(body) {
  return { ok: true, json: async () => ({ done: true, done_reason: 'stop', message: { content: JSON.stringify(selections(body.format)) } }) };
}

beforeEach(() => {
  saved = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
  process.env.AI_PROVIDER = 'ollama';
  process.env.AI_CACHE_MS = '0';
  process.env.OLLAMA_MODEL = 'qwen2.5:7b';
  process.env.GEMINI_MODEL = 'gemini-3.5-flash-lite';
  delete process.env.GEMINI_FALLBACK_MODELS;
  process.env.GEMINI_MIN_INTERVAL_MS = '0';
  process.env.GEMINI_TPM = '0';
  process.env.GEMINI_MAX_503_RETRIES = '0';
  delete process.env.GEMINI_REASONING_EFFORT;
  process.env.GEMINI_LOCAL_FALLBACK = 'false';
  process.env.GEMINI_FACTS_FALLBACK = 'false';
  globalThis.fetch = async () => { throw new Error('Unexpected network request in provider test.'); };
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const key of envKeys) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

test('local mode calls only Ollama and renders source facts with the original dates', async () => {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push(String(url));
    assert.equal(url, 'http://127.0.0.1:11434/api/chat');
    const body = JSON.parse(options.body);
    assert.equal(body.model, 'qwen2.5:7b');
    assert.equal(body.stream, false);
    assert.equal(body.options.temperature, 0);
    return localResponse(body);
  };
  const result = await generateEpisodeSummary(patient);
  assert.equal(result.provider, 'ollama');
  assert.equal(result.summaryMode, 'evidence-selection');
  assert.equal(result.sections[0].items[0], 'Not recorded in supplied records.');
  assert.match(result.summary, /2026-11-03 16:12.*Recorded medicine/);
  assert.doesNotMatch(result.summary, /chest pain|AGITATION|Admitted for evaluation/);
  assert.equal(calls.length, 1);
});

test('local evidence validation rejects invented text and a problem misclassified as presentation', () => {
  const packet = buildLocalEvidence([patient], headings);
  const output = selections(packet.schema);
  output.sections.Presentation.item1 = 'Patient presented with chest pain.';
  assert.throws(() => packet.render(JSON.stringify(output)), /unsupported evidence/);
  output.sections.Presentation.item1 = output.sections['Diagnoses and Problems'].item1;
  assert.throws(() => packet.render(JSON.stringify(output)), /unsupported evidence/);
});

test('local inference is serialized even when separate requests arrive together', async () => {
  let active = 0;
  let maximum = 0;
  globalThis.fetch = async (_url, options) => {
    active += 1;
    maximum = Math.max(active, maximum);
    await new Promise((resolve) => setTimeout(resolve, 15));
    active -= 1;
    return localResponse(JSON.parse(options.body));
  };
  await Promise.all([generateEpisodeSummary(patient), generateEpisodeSummary({ ...patient, episodeId: 'second-local-test' })]);
  assert.equal(maximum, 1);
});

test('successful summaries are deduplicated, cached, and refreshed by Regenerate', async () => {
  process.env.AI_CACHE_MS = '30000';
  let calls = 0;
  globalThis.fetch = async (_url, options) => { calls += 1; return localResponse(JSON.parse(options.body)); };
  const source = { ...patient, episodeId: 'cache-local-test' };
  await Promise.all([generateEpisodeSummary(source), generateEpisodeSummary(source), generateEpisodeSummary(source)]);
  assert.equal(calls, 1);
  await generateEpisodeSummary(source);
  assert.equal(calls, 1);
  await generateEpisodeSummary(source, { regenerate: true });
  assert.equal(calls, 2);
  await generateEpisodeSummary({ ...source, complaints: [{ name: 'New recorded complaint', date: '2026-11-04' }] });
  assert.equal(calls, 3);
});

test('Gemini mode sends structured output to Google and never invokes a paid fallback', async () => {
  process.env.AI_PROVIDER = 'gemini';
  process.env.GEMINI_API_KEY = 'fixture-google-key';
  let calls = 0;
  globalThis.fetch = async (url, options) => {
    calls += 1;
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
    assert.equal(options.headers.Authorization, 'Bearer fixture-google-key');
    const body = JSON.parse(options.body);
    assert.equal(body.response_format.type, 'json_schema');
    assert.equal(body.reasoning_effort, 'minimal');
    const content = { sections: Object.fromEntries(headings.map((title) => [title, { item1: 'Not recorded in supplied records.', item2: '' }])) };
    return { ok: true, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(content) } }] }) };
  };
  const result = await generateEpisodeSummary(patient);
  assert.equal(result.provider, 'gemini');
  assert.equal(result.sections.length, 6);
  assert.equal(calls, 1);
  globalThis.fetch = async () => { calls += 1; return { ok: false, status: 429 }; };
  await assert.rejects(generateEpisodeSummary(patient), /quota exceeded/);
  assert.equal(calls, 2);
});

test('Gemini selection without a key fails clearly without contacting any provider', async () => {
  process.env.AI_PROVIDER = 'gemini';
  delete process.env.GEMINI_API_KEY;
  delete process.env.GOOGLE_API_KEY;
  await assert.rejects(generateEpisodeSummary(patient), (error) => error.status === 503 && /set GEMINI_API_KEY/.test(error.message));
});

test('Gemini Flash uses supported thinking effort and exposes array-shaped Google errors', async () => {
  process.env.AI_PROVIDER = 'gemini';
  process.env.GEMINI_API_KEY = 'fixture-google-key';
  process.env.GEMINI_MODEL = 'gemini-3.8-flash';
  globalThis.fetch = async (_url, options) => {
    assert.equal(JSON.parse(options.body).reasoning_effort, 'low');
    return { ok: false, status: 400, json: async () => [{ error: { message: 'Example unsupported option' } }] };
  };
  await assert.rejects(generateEpisodeSummary(patient), /Example unsupported option/);
});

test('Gemini corrects a source-date error once using the same provider', async () => {
  process.env.AI_PROVIDER = 'gemini';
  process.env.GEMINI_API_KEY = 'fixture-google-key';
  let calls = 0;
  const source = { ...patient, medications: [{ medication: 'AMARYL 1MG TAB', status: 'PENDING', startDate: '2026-11-03 16:12' }] };
  globalThis.fetch = async (url, options) => {
    assert.ok(String(url).includes('googleapis.com'));
    calls += 1;
    const body = JSON.parse(options.body);
    if (calls === 2) assert.match(body.messages[1].content, /Source-check feedback/);
    const content = { sections: Object.fromEntries(headings.map((title) => [title, { item1: title === 'Key Medications' ? `${calls === 1 ? '2026-11-02' : '2026-11-03'}: AMARYL 1MG TAB, PENDING order.` : 'Not recorded in supplied records.', item2: '' }])) };
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(content) } }] }) };
  };
  const result = await generateEpisodeSummary(source);
  assert.equal(calls, 2);
  assert.match(result.sections.find((item) => item.title === 'Key Medications').items[0], /^2026-11-03/);
});

test('optional Gemini outage fallback uses only local evidence and identifies the provider change', async () => {
  process.env.AI_PROVIDER = 'gemini';
  process.env.GEMINI_API_KEY = 'fixture-google-key';
  process.env.GEMINI_LOCAL_FALLBACK = 'true';
  const urls = [];
  globalThis.fetch = async (url, options) => {
    urls.push(String(url));
    if (String(url).includes('googleapis.com')) return { ok: false, status: 503, json: async () => ({ error: { message: 'High demand' } }) };
    assert.equal(url, 'http://127.0.0.1:11434/api/chat');
    return localResponse(JSON.parse(options.body));
  };
  const result = await generateEpisodeSummary(patient);
  assert.equal(result.provider, 'ollama');
  assert.equal(result.summaryMode, 'evidence-selection');
  assert.deepEqual(result.fallback, { from: 'gemini', reason: 'provider was unavailable' });
  assert.equal(urls.length, 2);
});

test('repeated unsupported Gemini claims fall back locally rather than reaching the rendered summary', async () => {
  process.env.AI_PROVIDER = 'gemini';
  process.env.GEMINI_API_KEY = 'fixture-google-key';
  process.env.GEMINI_LOCAL_FALLBACK = 'true';
  const source = { ...patient, medications: [{ medication: 'AMARYL 1MG TAB', status: 'PENDING', startDate: '2026-11-03 16:12' }] };
  let cloudCalls = 0;
  globalThis.fetch = async (url, options) => {
    if (String(url).includes('11434')) return localResponse(JSON.parse(options.body));
    assert.ok(String(url).includes('googleapis.com'));
    cloudCalls += 1;
    const content = { sections: Object.fromEntries(headings.map((title) => [title, { item1: title === 'Key Medications' ? '2026-11-02: AMARYL PENDING.' : 'Not recorded in supplied records.', item2: '' }])) };
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(content) } }] }) };
  };
  const result = await generateEpisodeSummary(source);
  assert.equal(cloudCalls, 2);
  assert.equal(result.provider, 'ollama');
  assert.equal(result.fallback.reason, 'source check rejected the narrative');
  assert.match(result.sections.find((item) => item.title === 'Key Medications').items[0], /^2026-11-03/);
});

test('hosted facts fallback needs neither paid credits nor an Ollama server and is not labelled AI', async () => {
  process.env.AI_PROVIDER = 'gemini';
  process.env.GEMINI_API_KEY = 'fixture-google-key';
  process.env.GEMINI_FACTS_FALLBACK = 'true';
  let calls = 0;
  globalThis.fetch = async (url) => {
    calls += 1;
    assert.ok(String(url).includes('googleapis.com'));
    return { ok: false, status: 503, json: async () => ({ error: { message: 'High demand' } }) };
  };
  const result = await generateEpisodeSummary(patient);
  assert.equal(calls, 1);
  assert.equal(result.provider, 'recorded');
  assert.equal(result.summaryMode, 'recorded-facts');
  assert.equal(result.sections.length, 6);
  assert.match(result.summary, /2026-11-03 16:12.*Recorded medicine/);
  assert.equal(result.sections[0].items[0], 'Not recorded in supplied records.');
});

test('hosted facts remain available if an optional local inference service cannot be reached', async () => {
  process.env.AI_PROVIDER = 'gemini';
  process.env.GEMINI_API_KEY = 'fixture-google-key';
  process.env.GEMINI_LOCAL_FALLBACK = 'true';
  process.env.GEMINI_FACTS_FALLBACK = 'true';
  globalThis.fetch = async (url) => {
    if (String(url).includes('11434')) throw new Error('Local inference unreachable');
    assert.ok(String(url).includes('googleapis.com'));
    return { ok: false, status: 503 };
  };
  assert.equal((await generateEpisodeSummary(patient)).provider, 'recorded');
});

test('Gemini keeps vital parameters out of investigation inputs and corrects a misclassified response', async () => {
  process.env.AI_PROVIDER = 'gemini';
  process.env.GEMINI_API_KEY = 'fixture-google-key';
  const source = { ...patient, labOrders: [{ name: 'Pulse', orderDateTime: '2026-07-01' }, { name: 'CBC', orderDateTime: '2026-07-01' }], vitals: [{ dateTime: '2026-07-01', measurements: [{ name: 'BLOOD PRESSURE', value: '120/80', unit: 'mmHg' }, { name: 'PULSE', value: '80', unit: '/min' }] }] };
  let calls = 0;
  globalThis.fetch = async (_url, options) => {
    calls += 1;
    const body = JSON.parse(options.body);
    if (calls === 1) {
      const input = JSON.parse(body.messages[1].content.split('\n\n').at(-1));
      assert.deepEqual(input.labOrders.map((order) => order.name), ['CBC']);
      assert.equal(input.vitals[0].measurements.length, 2);
    } else assert.match(body.messages[1].content, /Vital parameters must be kept out of investigations/);
    const content = { sections: Object.fromEntries(headings.map((title) => [title, { item1: title === 'Investigations' ? calls === 1 ? '2026-07-01: BP 120/80 mmHg; pulse 80/min.' : '2026-07-01: CBC ordered; result values not supplied.' : 'Not recorded in supplied records.', item2: '' }])) };
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(content) } }] }) };
  };
  const result = await generateEpisodeSummary(source);
  assert.equal(calls, 2);
  assert.doesNotMatch(result.sections.find((section) => section.title === 'Investigations').items.join(' '), /BP|pulse/i);
});

test('Gemini processes every large-corpus passage and synthesizes only validated source-linked evidence', async () => {
  process.env.AI_PROVIDER = 'gemini';
  process.env.GEMINI_API_KEY = 'fixture-google-key';
  process.env.NOTE_SYNTHESIS_CHARS = '10000';
  const source = { ...patient, notes: Array.from({ length: 40 }, (_, index) => ({
    noteIen: `source-${index}`, title: 'Clinical note', dateOfEntry: '2026-11-02',
    content: [index === 21 ? 'CEFTRIAXONE NOT ADMINISTERED; approval not given.' : 'Template field: Not entered. '.repeat(50)],
  })) };
  const submitted = new Set();
  let maps = 0;
  let syntheses = 0;
  globalThis.fetch = async (url, options) => {
    assert.ok(String(url).includes('googleapis.com'));
    const body = JSON.parse(options.body);
    let content;
    if (body.response_format.json_schema.name === 'note_evidence_selection') {
      maps += 1;
      const { passages } = JSON.parse(body.messages[1].content.split('\n\n').at(-1));
      passages.forEach((passage) => submitted.add(passage.id));
      content = { reviewedIds: passages.map((passage) => passage.id), selectedIds: passages.filter((passage) => passage.text.includes('NOT ADMINISTERED')).map((passage) => passage.id) };
    } else {
      syntheses += 1;
      const payload = JSON.parse(body.messages[1].content.split('\n\n').at(-1));
      assert.equal(payload.notes.length, 1);
      assert.equal(payload.notes[0].noteIen, 'source-21');
      assert.match(payload.notes[0].passages[0].text, /NOT ADMINISTERED/);
      content = { sections: Object.fromEntries(headings.map((title) => [title, { item1: title === 'Key Medications' ? `2026-11-02: CEFTRIAXONE NOT ADMINISTERED; approval not given. [${payload.notes[0].evidenceId}]` : 'Not recorded in supplied records.', item2: '' }])) };
    }
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(content) } }] }) };
  };
  const result = await generateEpisodeSummary(source);
  assert.equal(submitted.size, 40);
  assert.ok(maps >= 1);
  assert.equal(syntheses, 1);
  assert.equal(result.inputCoverage.notes.extractionComplete, true);
  assert.equal(result.inputCoverage.notes.passagesSubmitted, 40);
  assert.match(result.summary, /NOT ADMINISTERED/);
});

test('an extraction outage returns incomplete source highlights without synthesizing a partial narrative', async () => {
  process.env.AI_PROVIDER = 'gemini';
  process.env.GEMINI_API_KEY = 'fixture-google-key';
  process.env.GEMINI_FACTS_FALLBACK = 'true';
  process.env.NOTE_SYNTHESIS_CHARS = '10000';
  let calls = 0;
  globalThis.fetch = async (url, options) => {
    calls += 1;
    assert.ok(String(url).includes('googleapis.com'));
    assert.equal(JSON.parse(options.body).response_format.json_schema.name, 'note_evidence_selection');
    return { ok: false, status: 503 };
  };
  const result = await generateEpisodeSummary({ ...patient, notes: [{ noteIen: 'large-source', content: ['x'.repeat(60000)] }] });
  assert.equal(calls, 1);
  assert.equal(result.provider, 'recorded');
  assert.equal(result.summaryMode, 'recorded-facts');
  assert.equal(result.inputCoverage.notes.extractionComplete, false);
  assert.equal(result.inputCoverage.notes.extractionBatchesCompleted, 0);
  assert.match(result.fallback.reason, /high demand|processing did not complete/);
});

test('an invented note citation triggers bounded correction and only supplied IDs are accepted', async () => {
  process.env.AI_PROVIDER = 'gemini';
  process.env.GEMINI_API_KEY = 'fixture-google-key';
  let calls = 0;
  globalThis.fetch = async (_url, options) => {
    calls += 1;
    const payload = JSON.parse(JSON.parse(options.body).messages[1].content.split('\n\n').find((part) => part.startsWith('{"episode"')));
    const id = calls === 1 ? 'Ninvented' : payload.notes[0].evidenceId;
    const content = { sections: Object.fromEntries(headings.map((title) => [title, { item1: title === 'Hospital Course' ? `Recorded source observation. [${id}]` : 'Not recorded in supplied records.', item2: '' }])) };
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(content) } }] }) };
  };
  const result = await generateEpisodeSummary({ ...patient, notes: [{ noteIen: 'one', content: ['Recorded source observation.'] }] });
  assert.equal(calls, 2);
  assert.doesNotMatch(result.summary, /Ninvented/);
  assert.ok(result.summary.includes(result.noteEvidence[0].evidenceId));
});

test('Gemini sends all 219 notes in one synthesis request when the source fits', async () => {
  process.env.AI_PROVIDER = 'gemini';
  process.env.GEMINI_API_KEY = 'fixture-google-key';
  let calls = 0;
  globalThis.fetch = async (_url, options) => {
    calls += 1;
    const body = JSON.parse(options.body);
    assert.equal(body.response_format.json_schema.name, 'clinical_summary');
    const payload = JSON.parse(body.messages[1].content.split('\n\n').at(-1));
    assert.equal(payload.notes.length, 219);
    assert.match(payload.notes.at(-1).content, /NOT ADMINISTERED/);
    const content = { sections: Object.fromEntries(headings.map((title) => [title, { item1: 'Not recorded in supplied records.', item2: '' }])) };
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(content) } }], usage: { prompt_tokens: 154321, completion_tokens: 210 } }) };
  };
  const result = await generateEpisodeSummary({ ...patient, notes: Array.from({ length: 219 }, (_, index) => ({ noteIen: `${index}`, content: [index === 218 ? 'Medication NOT ADMINISTERED.' : 'Routine clinical observation. '.repeat(70)] })) });
  assert.equal(calls, 1);
  assert.equal(result.inputCoverage.notes.extractionBatchesTotal, 0);
  assert.equal(result.usage.inputTokens, 154321);
});

test('Gemini uses the selected higher-quota free-tier Flash-Lite model by default', async () => {
  process.env.AI_PROVIDER = 'gemini';
  process.env.GEMINI_API_KEY = 'fixture-google-key';
  delete process.env.GEMINI_MODEL;
  globalThis.fetch = async (_url, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.model, 'gemini-3.5-flash-lite');
    assert.equal(body.reasoning_effort, 'minimal');
    const content = { sections: Object.fromEntries(headings.map((title) => [title, { item1: 'Not recorded in supplied records.', item2: '' }])) };
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(content) } }] }) };
  };
  assert.equal((await generateEpisodeSummary(patient)).model, 'gemini-3.5-flash-lite');
});

test('Gemini waits for a per-minute quota reset and retries that request only', async () => {
  process.env.AI_PROVIDER = 'gemini';
  process.env.GEMINI_API_KEY = 'fixture-google-key';
  let calls = 0;
  const started = Date.now();
  globalThis.fetch = async () => {
    calls += 1;
    if (calls === 1) return { ok: false, status: 429, json: async () => ({ error: { message: 'Generate content requests per minute limit exceeded. Please retry in 0.001s.' } }) };
    const content = { sections: Object.fromEntries(headings.map((title) => [title, { item1: 'Not recorded in supplied records.', item2: '' }])) };
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(content) } }] }) };
  };
  const result = await generateEpisodeSummary(patient);
  assert.equal(result.provider, 'gemini');
  assert.equal(calls, 2);
  assert.ok(Date.now() - started >= 5000);
});

test('Gemini retries temporary high demand without resubmitting completed note batches', async () => {
  process.env.AI_PROVIDER = 'gemini';
  process.env.GEMINI_API_KEY = 'fixture-google-key';
  process.env.GEMINI_MAX_503_RETRIES = '1';
  process.env.GEMINI_503_BACKOFF_MS = '1';
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    if (calls === 1) return { ok: false, status: 503, json: async () => ({ error: { message: 'High demand' } }) };
    const content = { sections: Object.fromEntries(headings.map((title) => [title, { item1: 'Not recorded in supplied records.', item2: '' }])) };
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(content) } }] }) };
  };
  assert.equal((await generateEpisodeSummary(patient)).provider, 'gemini');
  assert.equal(calls, 2);
});

test('Gemini daily free-tier quota is reported without pointless minute-level retries', async () => {
  process.env.AI_PROVIDER = 'gemini';
  process.env.GEMINI_API_KEY = 'fixture-google-key';
  process.env.GEMINI_MAX_503_RETRIES = '2';
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return { ok: false, status: 429, json: async () => ({ error: { message: 'You exceeded your current quota. Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 20, model: gemini-3.6-flash, description: Generate content requests per day limit exceeded on Free Tier. Please retry in 15h21m11.2s.' } }) };
  };
  const started = Date.now();
  await assert.rejects(generateEpisodeSummary(patient), (error) => error.reason === 'daily_quota' && error.status === 429);
  assert.equal(calls, 1);
  assert.ok(Date.now() - started < 3000);
});

test('a quota-limited model switches to the next Gemini model and is skipped on subsequent requests', async () => {
  Object.assign(process.env, { AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'fixture-failover-quota-key', GEMINI_MODEL: 'gemini-3.1-flash-lite', GEMINI_FALLBACK_MODELS: 'gemini-3.1-flash-lite, gemini-3.5-flash-lite' });
  const calls = [];
  globalThis.fetch = async (url, options) => {
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
    const body = JSON.parse(options.body);
    calls.push(body);
    if (body.model === 'gemini-3.1-flash-lite') return { ok: false, status: 429, json: async () => ({ error: { message: 'Generate content requests per day limit exceeded. Please retry in 4h3m12s.' } }) };
    const content = { sections: Object.fromEntries(headings.map((title) => [title, { item1: 'Not recorded in supplied records.' }])) };
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(content) } }] }) };
  };
  assert.equal((await generateEpisodeSummary(patient)).model, 'gemini-3.5-flash-lite');
  assert.equal((await generateEpisodeSummary(patient)).model, 'gemini-3.5-flash-lite');
  assert.deepEqual(calls.map((call) => call.model), ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-3.5-flash-lite']);
  assert.deepEqual(calls[1].messages, calls[0].messages);
  assert.deepEqual(calls[1].response_format, calls[0].response_format);
});

test('unavailable Gemini models fall through to recorded facts, while auth errors stop rotation', async () => {
  Object.assign(process.env, { AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'fixture-failover-outage-key', GEMINI_FALLBACK_MODELS: 'gemini-3.5-flash', GEMINI_FACTS_FALLBACK: 'true' });
  const calls = [];
  globalThis.fetch = async (_url, options) => {
    calls.push(JSON.parse(options.body).model);
    return { ok: false, status: calls.length === 1 ? 503 : 404, json: async () => ({ error: { message: 'Model unavailable' } }) };
  };
  const result = await generateEpisodeSummary(patient);
  assert.equal(result.provider, 'recorded');
  assert.equal(result.summaryMode, 'recorded-facts');
  assert.deepEqual(calls, ['gemini-3.5-flash-lite', 'gemini-3.5-flash']);
  process.env.GEMINI_API_KEY = 'fixture-failover-auth-key';
  process.env.GEMINI_FACTS_FALLBACK = 'false';
  globalThis.fetch = async (_url, options) => {
    calls.push(JSON.parse(options.body).model);
    return { ok: false, status: 403, json: async () => ({ error: { message: 'Permission denied' } }) };
  };
  await assert.rejects(generateEpisodeSummary(patient), (error) => error.status === 403);
  assert.deepEqual(calls.slice(2), ['gemini-3.5-flash-lite']);
});

test('an oversized Gemini input is rejected before any quota-consuming request', async () => {
  process.env.AI_PROVIDER = 'gemini';
  process.env.GEMINI_API_KEY = 'fixture-google-key';
  process.env.GEMINI_TPM = '1000';
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; throw new Error('Provider should not receive an oversized input.'); };
  await assert.rejects(generateEpisodeSummary({ ...patient, notes: [{ noteIen: 'large', content: ['Recorded note. '.repeat(1000)] }] }), (error) => error.status === 413);
  assert.equal(calls, 0);
});

test('a later batch failure preserves earlier validated extraction for a retry', async () => {
  process.env.AI_PROVIDER = 'gemini';
  process.env.GEMINI_API_KEY = 'fixture-google-key';
  process.env.AI_CACHE_MS = '300000';
  process.env.NOTE_SYNTHESIS_CHARS = '1000';
  process.env.NOTE_BATCH_CHARS = '3000';
  const source = { ...patient, episode: { id: 'batch-cache-case' }, notes: Array.from({ length: 4 }, (_, index) => ({ noteIen: `note-${index}`, content: [`Evidence ${index}. ${'Recorded. '.repeat(200)}`] })) };
  const attempts = new Map();
  let failed = false;
  globalThis.fetch = async (_url, options) => {
    const body = JSON.parse(options.body);
    if (body.response_format.json_schema.name === 'clinical_summary') {
      const content = { sections: Object.fromEntries(headings.map((title) => [title, { item1: 'Not recorded in supplied records.', item2: '' }])) };
      return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(content) } }] }) };
    }
    const { passages } = JSON.parse(body.messages[1].content.split('\n\n').at(-1));
    const first = passages[0].id;
    attempts.set(first, (attempts.get(first) || 0) + 1);
    if (!failed && attempts.size === 2) { failed = true; return { ok: false, status: 503, json: async () => ({ error: { message: 'Temporary outage' } }) }; }
    const content = { reviewedIds: passages.map((passage) => passage.id), selectedIds: [] };
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(content) } }] }) };
  };
  await assert.rejects(generateEpisodeSummary(source), /Temporary outage/);
  const firstBatch = [...attempts.keys()][0];
  await generateEpisodeSummary(source, { regenerate: true });
  assert.equal(attempts.get(firstBatch), 1, 'The completed first batch should be reused rather than regenerated');
});
