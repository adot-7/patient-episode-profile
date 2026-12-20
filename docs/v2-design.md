# Patient Profile v2 — design contract

Goal: a referred doctor opens one page and, within a minute, knows the patient:
what happened across episodes, what they are on, what they react to, and what the
chart **disagrees with itself about** — with every statement traceable to an exact
source (an endpoint record or a verbatim clinical-note quote).

Principle: **provenance by construction, not by regex.** The model may only
(a) copy facts out of notes with a verbatim quote the server verifies, and
(b) write sentences that cite fact IDs the server verifies. Anything that fails
verification is dropped individually; one bad sentence never discards the whole
summary.

```
Sansys endpoints ──► PatientRecord (deterministic, server/patientRecord.js)
                         │ notes
                         ▼
                  Note fact extraction (LLM, per note batch, cached by text hash)
                         │ verified facts (quote ⊂ note text)
                         ▼
                  Reconciliation (deterministic, server/reconcile.js)
                    - merge note facts into their proper sections
                    - findings: allergy not on list, med not on orders,
                      allergy↔medication conflict, diagnosis not coded
                         │
                         ▼
                  Connections (LLM, IDs only, verified)  ─┐
                  Narrative   (LLM, sentences cite IDs)  ─┴► ProfileResult
```

## 1. PatientRecord (output of the data layer)

`fetchPatientRecord(dfn, { fresh = false, onProgress })` in `server/patientRecord.js`.
Fetches every visit once, dedupes by Sansys record id, tags each item with the
episodes it belongs to. `fresh: true` bypasses every Sansys cache (used by
Regenerate so a note added in the EHR a moment ago is seen).

```js
{
  dfn, retrievedAt,
  demographics: { name, sex, age, dob, uhid, ipNo, ward, admitDate, status },
  episodes: [{ id, visitType: 'inpatient'|'outpatient', label, startDate /*YYYY-MM-DD*/, startDateTime, location, number /*1..N chronological*/, isCurrent }],
  allergies: { assessment: 'recorded'|'nka'|'not-assessed', items: [Allergy] },
  diagnoses: [Item], problems: [Item], complaints: [Item],
  medications: [Medication], labOrders: [Item], radOrders: [Item], vitals: [Vital],
  notes: [Note],
  coverage: { perEndpoint: { [endpoint]: { ok, rows, truncated, error? } }, notes: { headers, bodies, empty, failed } },
}
```

Every clinical item has:

```js
{
  id: 'med:2726',                 // `${kind}:${sansysRecordId}` (fallback: hash of content)
  episodeIds: ['1-19556254'],     // may be [] = patient-level / unassigned
  source: { type: 'endpoint', endpoint: '/med/list', recordId: '2726' },
  ...kind-specific fields
}
```

- **Medication**: `{ name, sig /* 'tooltip' minus the name: dose route schedule instructions */, status, startDate, stopDate, schedule, scheduleType, service, orderedBy, duration }`
- **Allergy**: `{ allergen, reactionType, symptoms, observedHistorical, date }`
- **Diagnosis/Problem**: `{ name, code /* ICD inside parentheses */, isPrimary, status, date /* entered or onset */, dateKind: 'entered'|'onset' }`
- **Vital**: `{ dateTime, name, value, unit, abnormal }` — one row per measurement; I/O-chart / fluid template rows are excluded.
- **Note**: `{ id: 'note:46950581', noteIen, title, dateTime, author, status, episodeIds, lines: ['Procedure: we gave 1000mg paracetamol.'], text /* lines joined with \n */ }`

Episode assignment rules (data layer):
1. If an endpoint returns a *different* set of records per `visit_id`, trust it.
2. If it returns the *same* set for every visit (e.g. `/med/list` for PAT123456),
   the filter is not honoured: assign by date (record date within
   [visit start, next visit of any type start)); undated pending/unreleased
   orders go to the current admission (`isCurrent`), else unassigned.
3. Never hide a record because its date is missing. Unassigned records still
   appear at patient level.

## 2. Note fact extraction (LLM)

One call per batch of notes (batch ≤ ~60k chars; demo patients fit in one call).
Prompt version string is part of the cache key; cache key = sha256(version, model, note ids + texts).

Output schema (strict JSON schema with enums):

```js
{ facts: [{
  noteId: 'note:46950582',
  category: 'medication'|'allergy'|'diagnosis'|'symptom'|'procedure'|'lab_result'|'vital'|'plan'|'history',
  name: 'paracetamol',              // as written (short)
  generic: 'paracetamol',           // ingredient name if a medication/allergen drug, else ''
  detail: '1000 mg',                // dose/route/frequency, value+unit, reaction — as written, may be ''
  status: 'given'|'prescribed'|'started'|'continued'|'stopped'|'held'|'not_given'|'present'|'resolved'|'suspected'|'denied'|'planned'|'reported',
  date: '2026-12-07' | '',          // only if explicitly written in the text
  quote: 'we gave 1000mg paracetamol' // verbatim, ≤ 200 chars, copied exactly
}] }
```

Server verification (each fact independently; failures counted in coverage, not fatal):
- `noteId` exists in the batch.
- `quote` is found in that note's `text` after normalising whitespace and case.
  Store `quoteStart/quoteEnd` offsets into `text`.
- At least one significant token (≥ 4 letters) of `name` occurs in the quote
  (prevents a correct quote with an invented name).
- `date` empty → `date = note.dateTime` date part with `dateSource: 'note-entry'`;
  otherwise `dateSource: 'stated'`.
- Fact id: `nf:${noteIen}:${quoteStart}:${category}`.

Prompt intent (positive, short): extract every clinically meaningful statement a
doctor taking over care would need — especially medications given/stopped,
reactions/allergies, diagnoses, procedures, results with values, plans. Copy the
quote exactly. Use `denied` for negated findings ("no allergy"). Do not extract
template labels with empty answers or administrative metadata.

## 3. Reconciliation (deterministic) — `server/reconcile.js`

Drug key: `generic` when available (note facts; structured names mapped by one
cached LLM "ingredient lookup" call, labelled as model knowledge), else a
normalised name (lowercase, strip strengths `\d+(\.\d+)?\s*(mg|gm|g|ml|mcg|%|iu|units?)`,
form words tab/tablet/cap/inj/syrup/lotion/btl/soap/cream/ointment/drops, punctuation;
first token). Small static synonym map (paracetamol=acetaminophen=pcm=dolo=crocin=calpol, …).

Sections (each row carries `sources: [endpoint | note-quote]` and `origin: 'record'|'note'|'both'`):
- `medications`: structured orders; a note medication fact matching an order (same
  drug key) is attached to that order as extra evidence; otherwise it becomes its own
  row `origin: 'note'`.
- `allergies`: structured items + note allergy facts (status not `denied`).
- `diagnoses`: structured diagnoses/problems + note diagnosis facts.
- `procedures`, `results` (lab_result + vital facts from notes), `plans`, `history`: from notes.

Findings (`findings[]`, each `{ id, kind, severity: 'high'|'medium'|'info', title, detail, factIds[] }`):
- `allergy-not-on-list` (high): note allergy fact with no structured allergy of the same drug key.
- `allergy-medication-conflict` (high): any medication (order or note, any status
  except denied/not_given) whose drug key matches an allergen (structured or note).
  Detail states the order of events with dates, e.g. "given 07 Dec (note) · allergy
  documented 07 Dec (note)".
- `medication-not-on-orders` (medium): note medication with status
  given/prescribed/started/continued and no matching order.
- `diagnosis-not-coded` (medium): note diagnosis not matching any structured
  diagnosis/problem name (token overlap).
- `pending-orders` (info): UNRELEASED/PENDING orders, listed so they are not
  mistaken for current treatment.

## 4. Connections (LLM) — IDs only

Input: compact list of facts (structured + note) with ids, dates, episode numbers.
Output: `{ links: [{ from, to, relation, basis, rationale, quote }] }`
- relation: `adverse_reaction_to` | `treats` | `led_to` | `monitors` | `contraindicated_by` | `follows_up`
- basis: `stated` (the note says so; `quote` required and verified against a cited note) | `temporal` (same/adjacent dates only; UI says "possible association")
- `from`/`to` must be existing ids; rationale ≤ 160 chars. Unverified links are dropped.
Deterministic `allergy-medication-conflict` findings are also emitted as links.

## 5. Narrative (LLM) — sentences cite ids

Output:
```js
{ headline: { text, factIds },               // one line: who, what now
  story:    [{ text, factIds }],             // 3–7 sentences, chronological
  attention:[{ text, factIds }] }            // ≤ 4 things to check first
```
Verification per sentence: ≥1 factId, all ids exist; every date and every number
in the text appears in the cited facts' serialised data (dates compared after
normalising to YYYY-MM-DD; numbers as digit strings). Failing sentences are dropped
and counted. If the headline fails, show a deterministic headline.

Episode drafts use the same narrative call scoped to one episode's facts.

## 6. API

- `POST /api/patients/:dfn/profile` `{ async: true, fresh?: boolean }` → job → `ProfileResult`
- `POST /api/patients/:dfn/episodes/:episodeId/draft` → job → narrative scoped to episode
- `GET  /api/patients/:dfn/record` → PatientRecord (no AI) for the instant first paint

```js
ProfileResult = {
  record: PatientRecord,
  facts: [Fact],              // structured items + verified note facts, one id space
  sections: { medications, allergies, diagnoses, procedures, results, plans, history },
  findings: [Finding], links: [Link], narrative,
  ai: { provider, model, calls, mode: 'full'|'records-only', error? },
  coverage: { notesRead, notesWithText, factsExtracted, factsRejected, sentencesDropped, linksDropped }
}
```

If the model is unavailable, `mode: 'records-only'`: sections and the deterministic
findings that need no note facts are still returned; the UI says the notes were not
read by AI rather than pretending there is nothing in them.

## 7. Model budget (free tier)

Per patient: extraction (1 per ~60k chars of notes) + ingredient lookup (1) +
connections (1) + narrative (1) ≈ 4 calls; all cached by input hash, so Regenerate
with unchanged notes re-runs only what changed.

## Addendum (2026-12-20): clinical map, usage

### `profile.clinicalMap`
One LLM call (`clinical_map`) after reconciliation maps the patient's own diagnoses, allergies and
medications to each other using short aliases (D1, A1, M1) that the server resolves; unknown aliases
are dropped. Matches come from model knowledge of typical drug use unless a quote-verified
connection states them.

```
clinicalMap: {
  basisNote: string,
  diagnoses: [{ id: 'dxg:<key>', name, primary, coded, noteOnly, factIds, episodeIds, firstDate, lastDate,
    treatments: [{ medKey, name, factIds, statuses, firstDate, lastDate, episodeIds,
                   origin: 'record'|'note'|'both', basis: 'stated'|'typical-use', sameEpisode }],
    noteFactIds,      // note facts that mention this diagnosis (deterministic token match)
    findingIds }],
  allergies: [{ id: 'alg:<key>', name, reactions, severe, sources: ['list'|'note'], factIds, firstDate,
    exposures: [{ medKey, name, factIds, statuses, firstDate, lastDate,
                  relation: 'same-drug'|'cross-reactive', drugClass, basis: 'ingredient-match'|'model-knowledge' }],
    findingIds }],
}
```
New finding kind `allergy-cross-reactivity` (medium, subject = allergen key) when a cross-reactive
drug was given or is active/ordered.

### Usage
`profile.ai.usage = { calls, inputTokens, outputTokens, byStage: { [callName]: { calls, inputTokens, outputTokens } } }`
`profile.ai.cooldowns = [{ model, until, reason }]`
`GET /api/usage → { resetsAt, models: [{ model, today: { requests, inputTokens, outputTokens },
  lastMinute: { requests, inputTokens }, limits: { rpm, tpm, rpd } | null, cooldownUntil }] }`
Limits come from `GEMINI_LIMITS` (e.g. `gemini-3.5-flash-lite=15/250000/1000`), read off the
project's AI Studio rate-limit page; the server paces to them and skips a model whose daily quota
is spent.
