# Patient Episode Profile

## What it is

A longitudinal patient profile for a referred or receiving doctor.
It brings together episodes, structured record sections, and clinical notes from
Sansys, then reconciles what the notes say against the structured record.
The doctor can review discrepancies, medication and allergy evidence, clinical
connections, and a cited clinical-course summary, and a predictive risk analysis in one view.

AI narrative sentences cite record facts. Note-derived facts carry verified
quotes and offsets into the note text; structured facts identify their source
endpoint and record. Connections also identify their evidence and basis.
This is a review aid, and does not write changes back to the EHR.

The implementation contract is in [the v2 design](docs/v2-design.md).
For a demonstration, use [the demo script](docs/demo-script.md) and
[the PAT200004 seed instructions](docs/demo-seed-PAT200004.md).

## How it works

Opening a patient loads the EHR record and deterministic reconciliation without
starting AI. The overview's **Generate overview** button starts the full pipeline;
an Episode's **Generate clinical course for this episode** button reads only that
Episode's notes. A cached AI overview appears immediately when reopening a patient.
Overview and Episode generation can run independently at the same time.

The server runs five stages when AI is requested:

1. **Record.** Fetch demographics, visit discovery, record sections, and note
   bodies into a `PatientRecord`. Normalize dates, deduplicate source records,
   retain episode assignments, and record retrieval failures or truncation.
   The UI can show this record before AI processing completes.
2. **Note facts with verified quotes.** Clean HTML into plain text lines before assigning quote offsets. Parse Non-BCMA medication tables deterministically, remove staff signature rows and author, and exclude these notes from AI extraction. Submit other note text in bounded batches.
   Check each returned fact's shape, note ID, quote, name support, and date
   format. Keep the exact source substring and its offsets for accepted facts.
3. **Deterministic reconciliation and findings.** Merge accepted note facts
   into clinical sections alongside structured rows. Identify discrepancies
   such as a note allergy absent from the allergy list, a medication absent
   from orders, an active order that a note says was held or stopped, an
   uncoded diagnosis, or an allergy/medication conflict.
   Treat Not released orders as unsigned and not given; keep inactive and removed problems separate from current diagnoses.
4. **ID-only connections.** Ask for relationships between existing fact IDs.
   Each link has a basis: `stated`, `temporal`, or `inferred`. Verify stated
   quotes; constrain temporal links to events within three days; allow
   inferred links only for treatment or monitoring relationships.
5. **Cited clinical course and predictive analysis.** Generate a headline, a
   story across episodes, and up to five anticipated risks (title, reasoning,
   what to watch, priority, and whether the record documents the risk or it is
   clinical reasoning). Verify each sentence and each risk separately against
   its cited facts; a "watch" line may not introduce dates or numbers. Drop
   failures individually and expose the removed text and reason for review.
   Episode course drafts use the same verification on episode-scoped facts.

An unrequested AI overview has `ai.requested: false`, a null narrative, and no
unavailability warning. When AI is requested and the Gemini key is absent or extraction fails, the profile reports a
`records-only` mode. Successfully verified earlier batches can survive a later
failure. Later-stage failures produce a `partial` profile with warnings rather
than silently claiming complete analysis.


Completed lab reports load from `GET /lab/results-list/:dfn` and
`GET /lab/report-view/:dfn/:accession`. Each measured test becomes a sourced
`lab_result` fact; Results & history groups tests by report and specimen date.
High/low/normal flags use only that report's reference range. Code does not infer
a diagnosis from those flags; abnormal results are available to cited AI analysis.

Non-BCMA tables record medicines given without a prior order. These medicines
appear as given with their note Source and a single timeline event, including
before AI generation. A matching order suppresses the absent-order finding.
Not released medication orders are not signed by a doctor and were not given:
an allergy match involving only these orders is a medium review, with a possible
deliberate decision to leave the order unsigned, rather than a high exposure
conflict. Given/active medicines retain high allergy conflicts.

Diagnosis groups use Active when any row is active (including coded diagnoses
without an inactive status), then Inactive / past, then a collapsed Removed group.
Original row statuses remain inspectable. Inactive problems are not current;
removed problems never support findings or AI analysis. Sentence and risk checks
reject unsupported current claims from past problem facts.

When available, the BCMA report is requested from the earliest Episode to today.
Its given/refused/held counts and last given time attach to medication rows;
actual administration with a recorded allergy raises a high finding, and two or
more refusals or holds raise a medium review. Reports are used as facts and
narrative Sources, rather than displayed as a grid.

## Provenance guarantees

- Structured clinical items retain their source endpoint and source record ID.
  Items without an upstream ID receive a deterministic content-based ID.
- Note facts must refer to a note in the submitted batch. Quotes must match its
  text after case and whitespace normalization; stored quotes are sliced from
  the cleaned note text using UTF-16 offsets.
- The fact name must have significant text in the quote. Explicit dates must
  be valid ISO calendar dates. When no date is supplied, note-entry date is
  used and marked as such.
- Quote verification proves that text exists in the cleaned source text. It does not fully
  validate the model's interpretation of status, detail, ingredient, or date.
- Reconciliation findings cite participating facts. A missing structured row
  means a documentation discrepancy within the retrieved record, not proof that
  the clinical event did not occur.
- Connection endpoints must be existing fact IDs. Stated links need a verified
  quote from a participating note, or any record note when both facts are
  structured. An unverified stated link may become temporal if dates qualify;
  otherwise it is dropped.
- Temporal links describe possible associations, not causality. Inferred
  treatment or monitoring links express model knowledge, not a documented
  rationale. Their basis is visible in the UI.
- Each AI narrative sentence must have valid fact IDs and mention a cited
  subject. Unrelated citations are removed. Dates and digit sequences must
  occur in the supporting facts, with age/sex available as patient context.
- These are mechanical checks, not a complete semantic entailment proof.
  A sentence can pass while still needing clinical correction.
- Rejected fact/link counts, sentence removals, endpoint failures, and note
  coverage remain visible. Incomplete retrieval is not presented as absence
  of disease, medication, allergy, or documentation.
- Prompts use selected record fields and flattened note text rather than raw
  demographics or note metadata. Free-text notes can still contain identifiers;
  quote verification is not an anonymization guarantee.

## Sansys API notes

Visit filters differ by endpoint and can return overlapping history rather than
separate visit partitions. The adapter deduplicates rows and uses dates and
inpatient context where needed. Medication and radiology lists are paginated;
clinical notes use limit/offset and require a separate detail request.

Allergy assessment flags can disagree with actual allergy rows. Real rows take
precedence over placeholders or a top-level assessment label. Medication dose
and route often exist only in the order tooltip.

See [Sansys API quirks](docs/sansys-api-quirks.md) for observed response shapes,
identifier rules, date formats, pagination, and remaining uncertainties.

## Running locally

Use Node.js 20 with npm. From the repository root:

```sh
npm ci
cp .env.example .env
```

Set `GEMINI_API_KEY` in `.env` and ensure `SANSYS_BASE_URL` is reachable from the
server. The key stays on the server. For development:

```sh
npm run dev
```

Vite serves the React UI and proxies API requests to Express on port 3002 by
default. Open the Vite URL with `?dfn=PAT200005` to load a test record.
For a built UI served by Express:

```sh
npm run build
npm start
```

Run the offline fixture and mock-based checks:

```sh
npm test
```

To exercise Gemini against the saved record fixture, explicitly run:

```sh
npm run live:profile
npm run live:profile -- path/to/record.json
```

This optional script calls Gemini, uses the configured key, and prints the
result. It does not fetch a fresh Sansys record. Do not run it as an offline test.
Local startup reloads `.env` values over inherited variables; production
preserves environment variables supplied by the host.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `GEMINI_API_KEY` | empty | Enables Gemini; absent key produces a records-only view |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Primary model |
| `GEMINI_FALLBACK_MODELS` | empty | Comma-separated ordered fallback models, deduplicated |
| `GEMINI_MIN_INTERVAL_MS` | `4500` | Minimum interval between Gemini requests |
| `GEMINI_TIMEOUT_MS` | `180000` | Timeout for each Gemini request |
| `GEMINI_REASONING_EFFORT` | `low` | Reasoning effort sent to Gemini |
| `SANSYS_BASE_URL` | `https://ctehr.sansysinformatics.in/api` | Sansys API base URL |
| `SANSYS_MED_ADMIN_PATH` | `/coversheet/reports/medication-administration` | Optional BCMA administration report path; HTTP 404 marks it unavailable without a warning |
| `SANSYS_TIMEOUT_MS` | `30000` | Timeout for each Sansys request attempt |
| `APP_BASE_PATH` | `/` | UI and API mount path; use the same value at build and runtime |
| `PORT` | `3002` | Express port and Vite API proxy target port |

`NODE_ENV=production` controls hosted environment precedence. Health reports the
host-provided `RENDER_GIT_COMMIT`, or `APP_REVISION`, when available; otherwise
revision is null. These are runtime metadata rather than AI pipeline settings.

## API routes

Paths below are relative to `APP_BASE_PATH`:

| Method | Route | Result |
| --- | --- | --- |
| GET | `/api/health` | Service status, revision, configured models, Sansys host, key-configured boolean |
| GET | `/api/patients/:dfn/record` | Normalized record without AI; `?fresh=true` bypasses cached responses |
| POST | `/api/patients/:dfn/profile` | `{ "ai": false }`: records-only profile or cached AI overview; otherwise generate AI overview |
| POST | `/api/patients/:dfn/episodes/:episodeId/draft` | Episode profile: narrative, facts, sections, findings, links, clinicalMap, AI usage and coverage |
| GET | `/api/summary-jobs/:id` | Progress, result, or failure of an asynchronous generation job |

POST requests accept `{ "async": true }` to return HTTP 202 with a job ID.
Profile requests also accept `{ "fresh": true }` to refresh source data.
On open, send `{ "ai": false }`: it never starts AI, even with `async: true`.
It returns a cached completed AI overview if available, otherwise reconciles the
record with no AI. `{ "ai": false, "fresh": true }` always returns fresh records
without AI; an explicit `{ "async": true }` generates the overview. The frontend's
Refresh action regenerates AI only if the displayed overview previously requested it.
Without `async`, the POST returns the completed result directly.
Episode generation reuses an existing AI profile's facts when available; otherwise
it extracts only notes assigned to that Episode, reconciles against the full
structured record, and scopes later stages to the Episode and relevant safety
context. Supporting Sources from other Episodes remain available for conflicts.
Verified note extractions are cached per AI client by note ID, SHA-256 of text,
and extraction prompt version (500 notes, six-hour expiry, least recently used
entries evicted first). Changing a note's text invalidates its extraction;
incomplete oversized notes are never cached. Overview and Episode runs share these
facts regardless of batch boundaries. Jobs, note facts and recent profiles are held
in process memory and are lost on restart.
Health reports configuration without probing Sansys or sending patient data.
The built UI and SPA routes are served under the same application prefix.

## Embedding in the EHR

The EHR integration is described in [docs/ehr-integration.md](docs/ehr-integration.md): the backend mounts inside the EHR's Express backend with `app.use('/api/patient-profile', auth, createProfileRouter())` (or runs as its own process), and the frontend is copied in as `src/features/patientProfile/`, rendering `<PatientProfile dfn episodeId />`.

## Deployment on Render

`render.yaml` builds the Docker image on the free plan from branch `profile-v2`.
Create the Blueprint service and supply `GEMINI_API_KEY` as a secret.
The current deployment primary model is `gemini-3.5-flash-lite`, with
`gemini-3.5-flash,gemini-3.1-flash-lite` as ordered fallbacks.

The free service sleeps when idle; waking it adds latency and clears in-memory
jobs and caches. Use `/api/health` for the root deployment health check. If using
a subpath, update the health-check path and pass the matching `APP_BASE_PATH`
at image build and runtime. Keep the service behind the deployment's clinical
access controls. See [deployment notes](DEPLOYMENT.md) for Docker and subpaths.

## Known limits

- Radiology report text is still unavailable. Imaging orders and availability flags do not establish a measured result.
- The live BCMA administration route is not yet confirmed. Set `SANSYS_MED_ADMIN_PATH` when the EHR team supplies it; a 404 is normal and marks coverage unavailable. No administration history is inferred from medication orders.
- Lab lists are capped at 100 rows per response. Status partitioning can recover
  additional orders, but saturated partitions remain marked as truncated.
- OP visits have no notes via the observed API. Empty responses do not establish
  that outpatient documentation does not exist elsewhere in the EHR.
- Large records can take about 35 seconds on a cold run in observed demos;
  startup, upstream latency, request pacing, and model retries can take longer.
- Brand-to-ingredient mapping uses model knowledge and is labelled as such.
  Ambiguous names and catalog noise can affect reconciliation findings.
- Date windows and overlapping visit filters limit episode attribution.
  Undated or unassigned rows remain available at patient level.
- AI output is a clinical review aid. The receiving doctor must check source
  text, medication status, chronology, and proposed relationships before use.

## Project layout

- `server/index.js`, `app.js`, `environment.js`: startup, routes, configuration.
- `server/patientRecord.js`, `sansysClient.js`: record normalization and retrieval.
- `server/noteText.js`, `nonBcma.js`: HTML cleanup and deterministic emergency medication facts.
- `server/labResults.js`, `medAdministration.js`: completed results and BCMA history readers.
- `server/llm.js`, `noteFacts.js`: Gemini requests and quote-verified extraction.
- `server/reconcile.js`, `salience.js`: reconciled sections, findings, fact selection.
- `server/connections.js`, `narrative.js`, `profile.js`, `episodeScope.js`: relationships, clinical course and predictive risks.
- `server/summaryJobs.js`: asynchronous progress and transient results.
- `client/src/main.jsx`, `client/src/v2/`: React application and evidence views.
- `test/v2.*`, `test/ui.*`, environment/job tests: offline verification.
- `test/fixtures/`: record, UI, and raw endpoint fixtures used by those tests.
- `scripts/live-profile.mjs`: optional live Gemini run on a saved record.
- `docs/`: design, API observations, and demo preparation.
