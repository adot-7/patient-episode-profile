# Patient Episode Profile

A read-only, episode-by-episode patient overview for clinicians. The overview puts a short factual synthesis, episode timeline, medication history, allergies, and vital trends first. Each episode can also produce a bounded AI draft for clinician review. The app does not edit, approve, or write back clinical data.

## Prerequisites

- Node.js 20 or later
- Network access to the Sansys read API (defaults to `http://182.70.249.137:5050`)

This application talks directly to Sansys through its own server adapter. It does not require the discharge-summary application to be running. Each episode can also request an AI-generated factual summary from the server; the API key never reaches the browser.

## Run locally

```sh
npm install
npm run dev
```

Copy `.env.example` to `.env` first if the Sansys endpoint, URL base path, or local port differs from the defaults. The single development command starts both the profile API and Vite; open the Vite URL, typically `http://localhost:5173`.

Run checks with:

```sh
npm test
```

`GET /api/health` checks the local server; `GET /api/health/sansys` checks the configured Sansys service without returning patient details.

## Production

```sh
npm run build
npm start
```

The included Express server serves the production UI and reads Sansys directly. Set `PORT`, `APP_BASE_PATH`, `SANSYS_BASE_URL`, and `SANSYS_TIMEOUT_MS` in `.env` as needed. The profile keeps data in browser memory and a short-lived in-process cache only; it does not persist patient information or call write endpoints.

## Deploy

Container deployment files are included. See [DEPLOYMENT.md](./DEPLOYMENT.md) for Docker Compose, same-host URL-prefix mounting, and Oracle/Nginx instructions.

## Clinical presentation

- Use the side navigation to open the patient overview or any recorded episode.
- The patient overview leads with the longitudinal story, followed by episode-grouped records, allergies, dated investigations, and vital trends.
- Episode pages put a concise episode brief and vitals before diagnoses, problems, medication records, and investigation orders.
- Laboratory orders and their supplied measured values are distinguished; imaging orders are not treated as results. This feed does not validate clinical interpretation.
- Long clinical-note text is tucked into a collapsed note index; provenance is in a separate collapsed appendix at the end.
- A clinical-review notice explains that this record summary does not replace source-chart verification.

The application has its own read-only Sansys adapter and does not require the discharge-summary server.

Open the app with `?dfn=<patient-id>` to prefill a patient from an EHR link, for example `?dfn=081070175`. Pass `&episodeId=<episode-id>` when the EHR already knows the selected episode, for example `?dfn=081070175&episodeId=1-19337733`. The app does not contain a patient-specific default.

### Synthetic UI demo

Open `https://patient-episode-profile.onrender.com/?dfn=DEMO-INPATIENT` to inspect the inpatient-first overview using a clearly labeled, entirely fictional patient with two inpatient visits and one outpatient follow-up. It includes date-stamped diagnoses, medication orders, a NOT ADMINISTERED note, lab/vital trends, and a dated allergy/history record. The demo route is served locally by the application and does not call Sansys. Summary generation, if the free-tier provider is available, uses only these synthetic records.

The second demo visit has a **note-only presentation and diagnosis**: “Chest tightness” is written as an explicit `Chief complaint:` line in the synthetic return-visit assessment; “Bronchospasm” is in that note's structured `patientObjects.diagnoses` and written in its text. Neither appears in the demo's complaint/diagnosis endpoint arrays. They appear after full note retrieval in the visit's presentation and diagnosis context. The collapsed note-evidence and provenance areas retain the note title, date, source path and exact text. The lightweight first screen may load before these note-derived facts; the background overview job adds them when note retrieval completes.

**AI versus source formatting:** API diagnoses, problems, allergies, orders, results and vitals are normalized and grouped deterministically. Explicitly labelled chief-complaint and history lines, plus structured note patient objects, are extracted from note details with their provenance; a generic assessment sentence is not automatically converted into a confirmed diagnosis. AI synthesizes the overall clinical story, condition/investigation and medication narratives, and tentative risk outlook from those records and source-linked note text. For large note sets it selects source passages before synthesis. AI output remains a draft; opaque evidence IDs stay in the collapsed source areas rather than the reading text.

When the supplied chart contains only visit labels, empty notes, or note metadata such as a `Date of Surgery` field without a documented procedure or clinical findings, the app does not ask a model to invent a story or risk outlook. It labels the evidence insufficient, retains the source-note coverage, and shows recorded visit facts instead. `No Allergy Assessment` and similar endpoint placeholders remain assessment statuses, not allergens. An empty medication response is not evidence that no treatment was prescribed or given.

## AI episode summaries

### Local, no API credits

Install/run Ollama and pull `qwen2.5:7b`. For local Node development, set:

```dotenv
AI_PROVIDER=ollama
OLLAMA_BASE_URL=http://127.0.0.1:11434
OLLAMA_MODEL=qwen2.5:7b
OLLAMA_TIMEOUT_MS=300000
OLLAMA_NUM_CTX=16384
AI_CACHE_MS=300000
```

Local mode never calls BharatCode, Anthropic, or Gemini, even if their keys are present. It serializes inference and uses bounded input. Because the tested small local models invented clinical claims when asked for free-form prose, local mode asks the model to select evidence IDs, then renders the exact dated source excerpts. Unsupported selections are rejected. This is an AI-selected extractive draft, not the same narrative synthesis as cloud mode, and it is labelled accordingly in the UI.

Successful summaries and extraction batches are cached in memory for five minutes (maximum 256 entries), with concurrent identical requests deduplicated. A source/provider change invalidates the cache key; **Regenerate** bypasses the completed final summary while reusing unchanged extraction batches. No summaries or API keys are persisted by the cache.

### Gemini free-tier option

Create a Gemini API key in [Google AI Studio](https://aistudio.google.com/api-keys) and use an eligible free-tier project. Then set:

```dotenv
AI_PROVIDER=gemini
GEMINI_API_KEY=<server-only-key>
GEMINI_MODEL=gemini-3.5-flash-lite
GEMINI_TIMEOUT_MS=180000
```

Gemini mode uses structured cloud narrative synthesis and never falls through to a paid Anthropic/BharatCode account. Google controls project quotas, model eligibility, and billing; selecting Gemini does not itself guarantee the project is free. Google's [pricing](https://ai.google.dev/gemini-api/docs/pricing) lists free-tier content as used to improve its products. Use synthetic or de-identified demo records on that tier. View actual project limits in [AI Studio](https://aistudio.google.com/rate-limit).

The default is `gemini-3.5-flash-lite`. We changed from Flash 3.6 after the project encountered its 20-request/day free-tier quota; the owner reports Flash-Lite has 500 requests/day in this project. The replacement key is already configured in Render and matches local config. Google applies quota per project (not per API key), and AI Studio shows the authoritative current model/project limit. The app's default uses Flash-Lite's minimal reasoning setting for quicker, lower-compute extraction/synthesis.

Model choice uses a small synthetic benchmark (`node test/benchmarkFreeGemini.js --out=/tmp/opencode/gemini-free-benchmark.json`): Flash-Lite and Flash 3.6 both passed repeated buried non-administration, dated-lab/history and long-note cases; Flash-Lite once omitted a valid note citation on its first run, then passed the repeat and the long case. Flash 3.8 timed out/returned 503; Gemini 4 Hydrogen returned 503 on one case. This is not a clinical gold-standard benchmark. Both Flash-Lite and Flash 3.6 omitted a non-administration caveat on a separate real-visit run, so summaries still require clinician review. The benchmark uses synthetic notes only and saves owner-only reports. Official [pricing/model specs](https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite) confirm Flash-Lite supports text output, structured output, and a 1M-token input context; published free-tier model access and the active project quota can change. [Rate limits](https://ai.google.dev/gemini-api/docs/rate-limits) are project-specific.

Thinking effort defaults to `minimal` for Flash-Lite and `low` for other Gemini models; `GEMINI_REASONING_EFFORT` can override it. Models can reject unsupported effort levels even when they appear in the available-model list.

Source checks reject known date/status contradictions, invented laboratory values, mismatched complaint remarks, and vital dates borrowed from order dates. Gemini gets at most one correction attempt for invalid output. In single-model mode, per-minute 429s with a retry hint get a bounded wait/retry, while daily quota/authentication failures are not retried. These checks cover specific failure patterns, not arbitrary clinical semantics. With `GEMINI_LOCAL_FALLBACK=true` and a reachable Ollama instance, outages or repeatedly rejected narratives produce a clearly labelled local evidence-selection response instead. The flag defaults to `false` for deployments without local inference.

The Render blueprint uses Gemini 3.1 Flash-Lite first and configures Gemini 3.5 Flash-Lite and 3.5 Flash in the comma-separated `GEMINI_FALLBACK_MODELS` list. For Google quota/rate-limit (429), model-unavailable (404), or high-demand (503) responses, the current request tries the next available configured Gemini model and briefly skips the failing model on subsequent requests. All models use the same project/API key and source checks; shared project limits can still affect all candidates. Without a fallback model list, the single model uses the existing bounded retries. If generation still fails, `GEMINI_FACTS_FALLBACK=true` returns dated recorded-source highlights with `provider: "recorded"` and `summaryMode: "recorded-facts"`. They are explicitly labelled as not AI-generated.

### Reproducible live checks

`npm test` uses fixtures and does not call live AI providers. The optional `test/liveModels.js` audit can capture a source snapshot, compare explicit providers against the same data, and exercise separate, labelled platelet/history fixtures:

```sh
node test/liveModels.js --provider=capture --dfn=<test-patient-id> --out=/tmp/opencode/model-source.json
node test/liveModels.js --provider=gemini --source=/tmp/opencode/model-source.json --out=/tmp/opencode/gemini-audit.json
node test/liveModels.js --provider=ollama --source=/tmp/opencode/model-source.json --out=/tmp/opencode/local-audit.json
```

Audit files contain clinical source data/output and are written with owner-only permissions. Keep them outside the repository. `--case=<regex>` limits live cases; `--review=<prior-report>` reruns checks on saved outputs without new generation. Audits test the named provider alone by default; `--fallback=true` includes the application fallback and identifies it through response metadata.

### Existing cloud providers

`AI_PROVIDER=auto` preserves the original BharatCode → Anthropic fallback. `AI_PROVIDER=bharatcode` or `AI_PROVIDER=anthropic` selects only that provider. There is no automatic cloud fallback from local mode.

Set these variables on the server process, never in client code:

During local development, `.env` values override inherited shell values so edited API keys take effect after restarting the server. With `NODE_ENV=production`, hosted environment variables retain precedence.

```sh
BHARATCODE_API_KEY=<server-only-key>
BHARATCODE_MODEL=qwen-3.8-27b
BHARATCODE_BASE_URL=https://bharatcode.ai/api/model/v1
BHARATCODE_TIMEOUT_MS=180000
ANTHROPIC_API_KEY=<server-only-fallback-key>
ANTHROPIC_MODEL=claude-haiku-4-5-20251001
ANTHROPIC_BASE_URL=https://api.anthropic.com
ANTHROPIC_TIMEOUT_MS=60000
```

The episode page's AI summary action calls `POST /api/patients/:dfn/episode-summary`. In `auto` mode, BharatCode is tried first; if it is missing or fails, the server uses Anthropic Haiku when `ANTHROPIC_API_KEY` is configured. The model receives bounded episode notes plus normalized diagnoses, problems, medications, investigations, allergies, complaints, and vitals. The result is a draft for clinician review; the app does not write it back to Sansys.

AI responses must contain every expected section (six for an individual episode, five for the longitudinal overview). Anthropic requests use constrained JSON output with fixed short item slots. Truncated or malformed responses are rejected instead of being displayed as complete summaries. Provider billing failures are reported separately from authentication errors. Prompt serialization omits repetitive provenance metadata while retaining clinical facts and dates; full provenance remains in the source view.

The patient overview generates a separate cross-visit synthesis through `POST /api/patients/:dfn/longitudinal-summary`. The server fetches the selected visit records itself, orders them chronologically, and processes all available in-scope note details (up to 30 selected visits). The model-facing prompt uses friendly chronological Episode 1…N labels instead of raw Sansys visit IDs; the source records retain technical IDs for provenance. The AI's overall clinical story is displayed as a connected paragraph, with investigation and medication sections still scannable. The complete source-driven diagnoses-by-episode card is rendered once, outside the AI narrative. UI dates use day–month-name–year presentation and laboratory unit exponents as superscripts while source dates and units remain unchanged for validation. AI monitoring considerations may discuss evidence-linked **possible** risks for clinician review, explicitly uncertain and never a calibrated individual prediction; the recorded-facts fallback is labelled separately. Missing inputs and partial source coverage remain visible.

The overview replaces the redundant dated event timeline with **Diagnoses by episode**: all inpatient and outpatient visits are visible together in one chronological list, diagnoses/problems are grouped under friendly Episode 1…N numbers, and selecting a diagnosis opens that visit, expands detailed records and focuses the matching diagnosis. Inpatient visits are visually marked; outpatient visits remain visible as follow-up context without a collapsed section. Orders are shown as visit-window records, not confirmed administration or diagnosis-specific treatment; only an explicit source indication establishes that link. The compact navigation omits raw Sansys visit IDs from ordinary labels. The separate “latest recorded visit” banner is removed; latest-visit badges stay on the corresponding numbered rows. History and allergy records show their dates, where supplied. Laboratory charts support date ranges, unit selection, keyboard/hover inspection and full results tables while retaining recorded flags and reference ranges.

Medication coverage distinguishes orders returned by Sansys from orders overlapping the visit context, dated orders left unassigned, and undated orders. **Outpatient medication context is the encounter day** (including courses explicitly spanning that day); it does not run until the next outpatient visit. The existing source/visit fallback still applies to outpatient diagnoses, laboratory orders and note retrieval until Sansys supplies authoritative encounter bounds. Inpatient medication context uses this visit through the day before the next later inpatient visit when one is known; for an open-ended inpatient visit, later-dated orders are unassigned because the stay boundary is unknown. These are fallback date associations, not verified admissions, actual administration or diagnosis indications. Older visits can receive the same rows from the upstream API; unassigned rows remain discoverable without being counted as orders for that visit. An empty outpatient response is not proof of no medication history; the UI links to other visits that returned orders.

Opening the overview queues **one** automatic cross-visit summary, not an additional hidden latest-visit summary. If an EHR link opens a specific visit, that visit's summary is queued instead; historical visit selection otherwise displays source facts and **Generate summary** opts in. Initial source previews remain lightweight (up to 200 headers; an optional first-eight-body preview), but summary jobs exhaust the note index and request every in-scope body, with bounded concurrent detail requests, shared in-flight work and an in-memory note-detail cache. A 10,000-header/offset operational guard and repeated-page/total-mismatch detection prevent runaway pagination; hitting a guard is disclosed as incomplete coverage. Empty, failed and not-requested note details are distinct. Failed detail retrieval is retried on the next request rather than cached as a successful empty note.

### Complete-note evidence pipeline

1. Deduplicate only identical source-note IDs, metadata and text, retaining all retrieval associations. Different IDs or conflicting versions remain separate.
2. Include full fetched note text when its serialized evidence fits `NOTE_SYNTHESIS_CHARS` (default 600,000 characters). There is no per-note 2,500-character prefix cap or four/eight-note summary sample. The 219-note live case measured ~434,000 serialized note characters / **146,290 tokens** with Gemini `countTokens`, below that model's reported **1,048,576-token input limit**; it can therefore use one synthesis request rather than the former 21 extraction batches.
3. For larger corpora, split **all text**, including note tails, into overlapping source-linked passages (up to 2,400 characters with 256-character overlap). Submit every passage in batches controlled by `NOTE_BATCH_CHARS` (default 500,000 serialized passage characters, at most 256 passages per request). The model selects IDs of clinically informative source passages; the server validates each selected ID against the submitted batch and records how many passages were submitted. It renders exact original text, not model-written intermediate clinical claims. We do not claim that an ID list proves the model understood every passage.
4. If selected evidence still exceeds the synthesis budget, repeat content-based evidence selection over those results until they fit. Coverage discloses reduction rounds, passages submitted, batches completed, final represented notes/characters and unselected notes. Passage submission/accounting does not prove semantic completeness or successful clinical review.
5. Synthesize from that source-linked evidence plus normalized structured records. Prompt instructions require note-based claims to cite the supplied `[N…]` IDs; unknown note IDs are rejected. The UI exposes those IDs, original source-note IDs/dates, exact supplied passages and source character offsets. This is not universal claim-level entailment verification.

These are configurable **batch/prompt budgets**, not a claim that a long-context model will catch every clinically important fact. The patient overview with 19 visit records returned 1,016 note headers / 545 distinct non-empty note bodies; the full note evidence alone measured **714,194 input tokens**. Although this fits the model's 1,048,576-token context, this project's Gemini 3.6 Flash free-tier **input-token-per-minute limit is 250,000**; sending all notes in one request returned HTTP 429. The overview therefore uses several larger source-linked batches under that throughput limit, while a single 219-note visit still fits in one request. Gemini rejected the previous note-selection JSON schema with hundreds of enumerated source IDs (HTTP 400); the schema now requests only selected IDs and the server validates them. A subsequent false positive in the source check treated a sodium laboratory value as a sodium chloride medication reference; medication matching now requires both words of such generic drug names. Successful extraction batches are cached for 30 minutes (up to 256 entries), even if a later batch hits a temporary quota or a final summary is regenerated; final summaries remain cached for five minutes. Gemini calls are serialized at a configurable minimum spacing (`GEMINI_MIN_INTERVAL_MS`, default 4,500 ms), and approximate input-token reservations pace requests against `GEMINI_TPM` (default 250,000); actual provider 429s with a per-minute retry hint are retried at most twice after waiting. Temporary 503 high-demand responses receive up to two delayed retries; daily/billing quota failures are not retried. Per-attempt timeout defaults to 180 seconds. Successful Gemini responses include reported input/output token usage when provided by the API. In a fresh 19-visit local run, six extraction requests and one final synthesis request completed and returned all six overview sections; quota waits made the run take roughly five minutes. A live full-text request for the 219-note visit used **158,351 input tokens** and completed in one call, yet its short summary still omitted a documented medication non-administration caveat: source access is not a substitute for clinical review. An interrupted extraction never becomes a complete narrative: with the hosted facts fallback enabled it yields explicitly labelled source highlights and incomplete processing coverage. Local Ollama mode remains separately labelled extractive selection, rather than this cloud narrative pipeline.

This combines complete-corpus hierarchical summarization with patient/visit-scoped lexical retrieval. `GET /api/patients/:dfn/note-search` ranks passages with BM25 for source inspection; a whole-course summary is **not** made from just the top search hits. The index, jobs, text and evidence caches are in process memory, with no vector database or persisted clinical corpus. API/server restarts lose active jobs; completed job results expire after ten minutes. A clinician-reviewed reference set is still required to evaluate clinical omission/contradiction rates.

`node test/liveNotePipeline.js` is an explicit live Gemini check using synthetic notes only. It forces batch extraction and checks that a medication non-administration statement outside the former sample positions survives with a valid source citation. It contacts the configured Gemini model, disables fallbacks, and fails clearly on provider outages; normal `npm test` remains offline. Canceling a browser summary request cancels its background job; an already-running source/provider request can finish, but cancellation stops later processing stages.

### HTTPie: inspect visit timing and note coverage

```sh
PROFILE=https://patient-episode-profile.onrender.com
SANSYS=http://182.70.249.137:5050
DFN=081070175

# The app's visit labels/types and computed date windows. admissionId is only
# derived from the visit ID suffix; it is not a verified admission/transfer key.
http --body GET "$PROFILE/api/patients/$DFN/shell" | jq -r '.episodes[] | [.id,.visitType,.label,.startDate,(.dateTo // "open"),.admissionId] | @tsv'

# Compare the app's attributed meds and explain the inferred window for two visits.
for VISIT in 1-19337733 1-19470351; do
  http --body GET "$PROFILE/api/patients/$DFN" episodeId=="$VISIT" includeNoteDetails==false \
    | jq '{episode:{id:.episode.id,type:.episode.visitType,start:.episode.dateFrom,end:.episode.dateTo},medicationCoverage,medications:[.medications[]?|{medication,startDate,stopDate,status}]}'
done

# Ask Sansys directly for each visit's medication rows, independently of our
# attribution window. Compare the same order dates against the visit dates above.
for VISIT in 1-19337733 1-19470351; do
  http --body POST "$SANSYS/med/list?dfn=$DFN" dfn="$DFN" status=0 schedule_type=0 \
    visit_id="$VISIT" from_date="" to_date="" \
    | jq '{count:(.data.orders|length),orders:[.data.orders[]?|{medication_name,start_date,stop_date,status}]}'
done

# Sansys note index: total_records is the source total; limit/offset shows pages.
VISIT=1-19470351
http --body POST "$SANSYS/clinical-notes/list" patient_dfn="$DFN" duz:=1 \
  limit:=25 offset:=0 date_from=2026-06-22 date_to="" search_text="" \
  status_filter="" visit_id="$VISIT" \
  | jq '{total_records,headers:[.data[]?|{note_ien,note_title,date_of_entry}]}'

# Page 2 demonstrates source headers beyond the app's lightweight 200-header preview.
http --body POST "$SANSYS/clinical-notes/list" patient_dfn="$DFN" duz:=1 \
  limit:=25 offset:=200 date_from=2026-06-22 date_to="" search_text="" \
  status_filter="" visit_id="$VISIT" \
  | jq '{total_records,headers:[.data[]?|{note_ien,note_title,date_of_entry}]}'

# Open a body using a note_ien from the index response (does not call Gemini).
http --body GET "$SANSYS/clinical-notes/view/NOTE_IEN" \
  | jq '{content:.data.content,patient_objects:.data.patient_objects}'
```

The profile visit window is an inferred fallback (`dateFrom` through the day before the next later same-type visit), not verified admission/discharge grouping. `medicationCoverage.association` discloses that limit. On the sampled `081070175` data, Sansys returned the same 15 med orders for both visits: 12 dated November and 3 undated. The June 3 visit window excluded the 12 November rows, while the June 22 visit was open-ended and retained them. That output does not prove either visit equals a whole hospitalization.

For `PAT123456`, check note totals without generating a summary:

```sh
http --body GET "$PROFILE/api/patients/PAT123456/shell" \
  | jq -r '.episodes[] | [.id,.visitType,.label,.startDate] | @tsv'
http --body GET "$PROFILE/api/patients/PAT123456" episodeId==1-9013 \
  includeNoteDetails==true noteDetailLimit==all \
  | jq '{episodeId,noteCoverage,headers:(.notes|length),nonEmptyBodies:([.notes[]|select((.content|length)>0)]|length),bodyCharacters:([.notes[].content[]?]|join(" ")|length)}'
```

### HTTPie: start a job, inspect progress, search sources

With the profile server running at its default local address:

```sh
http POST http://localhost:3002/api/patients/081070175/episode-summary \
  episodeId=1-19470351 async:=true

# Substitute the jobId returned by the POST:
http GET http://localhost:3002/api/summary-jobs/JOB_ID

http GET http://localhost:3002/api/patients/081070175/note-search \
  episodeId==1-19470351 q=='approval administered'

# Inspect all retrieved source bodies without an AI call:
http GET http://localhost:3002/api/patients/081070175 \
  episodeId==1-19470351 includeNoteDetails==true noteDetailLimit==all
```

The browser starts jobs with `async: true`, receives HTTP 202, and polls the job endpoint for retrieval/extraction/synthesis progress. Omitting `async` retains the synchronous summary response for compatible API clients; large summaries should use background jobs. A job response's `inputCoverage.notes` distinguishes source retrieval completeness from extraction completion and final synthesis evidence selection. Source-search/all-body requests can be slow on a cold cache and do not call a model.

Episode pages retain the separate **Vital parameters** block, one parameter per row with its timestamp. Overview vital-sign graphs remain. Dense graphs deduplicate identical dated readings returned by overlapping visits, split units, and render a time-bucket envelope of at most 200 original points that retains minima/maxima and first/last observations. No outlier or zero is silently discarded, no mean is substituted. Date-range controls, keyboard/pointer inspection of the full series, and a paginated raw-reading table are available. Lines do not bridge gaps over seven days. Laboratory/imaging investigations continue to exclude vital measurements and recognised vital-measurement orders.

Social and family history are extracted only from explicitly labelled, non-empty clinical-note answers, with note date/title and episode attribution. Missing history is shown as undocumented in the retrieved details.

Laboratory result values, units, reference ranges, flags and result timestamps are preserved when included in order or note data. Exact numeric, dated results can be graphed by test and unit; order timestamps are never substituted for result timestamps. The clinical-focus filter highlights haematology, glucose, renal or liver results without assigning a diagnosis. The current PAT123456 `/lab/list` feed supplies order metadata and `isResult` flags but no actual values. A working Sansys result/report endpoint is still required to retrieve those missing reports; a result flag alone cannot produce a platelet trend.
