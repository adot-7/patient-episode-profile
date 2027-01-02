# Patient Profile: EHR integration guide

How to add the Patient Profile to EHR 5.0, following the same pattern as the AI
Discharge Summary (`src/features/aiDischarge/`).

In one paragraph: the **frontend** is copied into the EHR as `src/features/patientProfile/`
and shown when the doctor clicks "Patient Profile" on the dashboard. The **backend**
(`server/`) is copied into the EHR's Express backend and mounted at
`/api/patient-profile`, the same way the discharge summary is mounted at
`/api/discharge`. The browser only ever calls the EHR's own origin. The Gemini key exists
only in the EHR backend's `.env`. (Running the backend as its own process is also
supported; see section 3, option B.)

---

## 1. Architecture

```text
Doctor's browser
  └─ EHR 5.0 React app
       └─ Dashboard → "Patient Profile" button → <PatientProfile dfn episodeId />
             │  same-origin: /api/patient-profile/...
             ▼
       EHR Node/Express backend (src/app.js)
         app.use('/api/patient-profile', auth, createProfileRouter())
             │  profile code copied into src/services/patientProfile/
             ├─ Sansys read API   https://ctehr.sansysinformatics.in/api   (read-only)
             └─ Google Gemini     (free tier; key in the backend .env only)
```

Why there is backend code at all (and not only React):

- The React app runs in the doctor's browser, so it cannot keep the Gemini key secret.
- The quote checks, safety findings and sentence checks must run where they cannot be
  skipped.
- The backend makes 50–100 Sansys calls and 5–7 Gemini calls per patient, which takes
  5–40 seconds. That work belongs on a server.

## 2. Frontend: what to copy and where

Copy `client/src/v2/` from this repo into the EHR as:

```text
src/features/patientProfile/
├── PatientProfile.jsx   ← the component the EHR renders (entry point)
├── App.jsx              (contains PatientWorkspace; its default export is the standalone app and is not used)
├── api.js               the only file that calls the backend (configurable base URL)
├── *.jsx                one component per section (Timeline, ClinicalMap, Findings, …)
├── *.js                 pure helpers (formatting, timeline maths, data shaping)
└── styles.css           all rules scoped under .pep-root
```

The code is plain JavaScript (`.jsx`), like `aiDischarge`. It uses no TypeScript, no
Tailwind, no Redux and no extra libraries: only `react` and `react-dom`. It works with
React 19.

### Rendering it

Load it lazily, as `aiDischarge` is loaded:

```jsx
import { lazy, Suspense } from 'react';
const PatientProfile = lazy(() => import('@/features/patientProfile/PatientProfile.jsx'));

// In the page or modal opened by the dashboard's "Patient Profile" button:
<Suspense fallback={<div>Loading patient profile…</div>}>
  <PatientProfile
    dfn={dfn}                         // patient ID, e.g. "PAT123456" (required)
    episodeId={visitId}               // optional: Sansys visit_id, e.g. "1-9013"; omit for all episodes
    apiBaseUrl="/api/patient-profile" // where the EHR forwards to the backend (section 4)
    stickyTop={64}                    // height in px of the EHR's fixed top bar, if any
  />
</Suspense>
```

| Prop | Required | Meaning |
|---|---|---|
| `dfn` | yes | Patient ID (UHID), e.g. `PAT123456`. Changing it loads that patient. |
| `episodeId` | no | Episode to open first. Use the Sansys `visit_id` the EHR already has for the selected admission or visit (`1-9013` for an inpatient stay, `2-509013` for an outpatient visit). Omit it to open the all-episodes overview. |
| `apiBaseUrl` | no | Base URL of the backend API as seen from the browser. Default is `/api` on the same origin. |
| `getHeaders` | no | Function (may be async) returning extra headers for each request, e.g. `() => ({ Authorization: \`Bearer ${token}\` })`. Not needed if the EHR session cookie is enough. |
| `credentials` | no | `fetch` credentials mode; default `same-origin`. |
| `showBanner` | no | Show our patient name/age banner. Default `false`, since the EHR shows its own. |
| `stickyTop` | no | Our allergy strip and episode list stick to the top while scrolling; this offsets them below the EHR's fixed header. |

The doctor never types the patient ID. The EHR passes it in.

### Styling

- Every style rule is scoped under `.pep-root`, so it cannot change the rest of the EHR,
  and the keyframe name is prefixed (`pep-draft-spin`).
- The EHR's Tailwind base styles may still reset some elements inside the component.
  Check the screen once after integrating.
- Light theme only for now. Dark mode is a later step: colours are mostly CSS variables
  at the top of `styles.css`.
- Restyling with the EHR's shadcn/ui components is optional. If you do it, keep the
  behaviour: every "source" chip opens the source panel showing the exact record entry
  or note quote. That traceability is the point of the feature.

## 3. Backend: adding it to the EHR backend

### Option A (recommended): mount it inside the EHR's Express backend

This is the discharge-summary pattern. No new process, port or proxy.

**Step 1. Copy the code.** Copy these files from this repo's `server/` into the EHR
backend, for example as `src/services/patientProfile/` (or wherever the EHR keeps
code that calls external services):

```text
app.js            exports createProfileRouter(), the only thing the EHR imports
profile.js        the pipeline: record → note facts → findings → links → narrative
patientRecord.js  reads Sansys and builds one normalized patient record
sansysClient.js   HTTP client for the Sansys read API (retries, timeouts)
llm.js            Gemini client: fallbacks, free-tier limits, usage counts
noteFacts.js  noteText.js  nonBcma.js  diagnosisStatus.js
labResults.js  medAdministration.js  reconcile.js  clinicalMap.js  connections.js  narrative.js
salience.js   summaryJobs.js   episodeScope.js
```

Do **not** copy `index.js` (standalone server start) or `environment.js` (loads
`.env`); the EHR has its own `app.js` and its own `.env` loading.

**Step 2. Dependencies.** None to add. The code uses only `express` (the EHR already has
it) and built-in Node modules. Node 20 or newer is required.

**Step 3. Module format.** The files use `import`/`export` (ES modules). Put a one-line
`package.json` in the copied folder so Node treats them that way whatever the rest of
the backend uses:

```json
{ "type": "module" }
```

**Step 4. Mount the router in `src/app.js`**, after the EHR's login middleware and
before its 404 and error handlers.

If the EHR backend uses `import`:

```js
import { createProfileRouter } from './services/patientProfile/app.js';

app.use('/api/patient-profile', authenticationMiddleware, createProfileRouter());
```

If it uses `require` (CommonJS), load it with `import()` and keep the route in place:

```js
const profileRouter = import('./services/patientProfile/app.js')
  .then(({ createProfileRouter }) => createProfileRouter());

app.use('/api/patient-profile', authenticationMiddleware,
  (req, res, next) => profileRouter.then((router) => router(req, res, next), next));
```

Use the same middleware names the `/api/discharge` mount uses. Do not add
`/api/patient-profile` again inside the routes; the router's paths are relative
(`/health`, `/patients/:dfn/profile`, and so on). The router brings its own JSON body
parser and error handler, and its errors come back as `{ "error": "..." }`.

**Step 5. Configuration.** Add the variables from section 6 to the EHR backend's
`.env`. The code reads them when a request arrives, so the EHR's existing `.env`
loading is enough.

**Step 6. Run one backend instance (or use sticky sessions).** Profile jobs and the
short-lived cache are kept in that process's memory. The browser starts a job and
then polls it. If the EHR runs several copies of the backend (pm2 cluster mode,
several containers) and a poll reaches a different copy, it gets "Summary job
expired". One instance is enough for this feature, or route each user to the same
instance.

**Step 7. Check it.**

```text
GET /api/patient-profile/health   →  { "ok": true, "geminiKeyConfigured": true, ... }
```

Then open the profile from the dashboard for PAT200005.

**When this repo changes:** copy the `server/` files again (same list as Step 1). The
API paths and the frontend do not change.

### Option B: run it as its own process

Use this if the profile should not share a process with the EHR backend.

```bash
git clone <this repo>  &&  cd patient-episode-profile
git checkout profile-v2
npm ci
cp .env.example .env        # then fill in GEMINI_API_KEY (section 6)
npm start                   # listens on PORT (default 3002)
pm2 start server/index.js --name patient-profile && pm2 save   # or systemd / Docker
```

The backend needs outbound HTTPS to `ctehr.sansysinformatics.in` and
`generativelanguage.googleapis.com`. **Do not expose port 3002 to the internet.** It
has no login of its own, so bind it to localhost and let the EHR forward to it.

## 4. Forwarding `/api/patient-profile/*` (option B only)

With option A there is nothing to forward. With option B, forward the same way as any
other internal service. **nginx**:

```nginx
location /api/patient-profile/ {
    # (same auth check as the other EHR API routes)
    proxy_pass http://127.0.0.1:3002/api/;
    proxy_set_header Host $host;
    proxy_read_timeout 120s;
}
```

**Express** (`http-proxy-middleware`):

```js
app.use('/api/patient-profile', authenticationMiddleware, createProxyMiddleware({
  target: 'http://127.0.0.1:3002', changeOrigin: true,
  pathRewrite: { '^/api/patient-profile': '/api' },
}));
```

Long AI work runs as background jobs (section 5), so no single request stays open
for long, and ordinary proxy timeouts are fine.

## 5. API reference

All paths below are relative to `apiBaseUrl`, e.g. `/api/patient-profile/health`.
Responses are JSON. Errors come back as `{ "error": "<readable message>" }` with an
HTTP 4xx/5xx status. The backend only reads from Sansys and never writes to it.

| Method & path | Purpose | Speed |
|---|---|---|
| `GET /health` | Service status, AI model in use | instant |
| `GET /patients/:dfn/record` | The structured record only (no AI): episodes, allergies, diagnoses, medications, orders, lab results, administration history, vitals, notes | 1–40 s (first load), then cached |
| `POST /patients/:dfn/profile` | `{ "ai": false }`: reconciled EHR records or cached overview; `{ "async": true }`: generate AI overview | EHR retrieval on open; AI only on click |
| `POST /patients/:dfn/episodes/:episodeId/draft` | Clinical course for one episode | 3–15 s, run as a job |
| `GET /summary-jobs/:jobId` | Progress or result of a job | instant |
| `GET /usage` | Today's Gemini use per model against the free-tier limits | instant |

On open (including embedded mode), send `{ "ai": false }` to the profile route.
This returns a completed cached AI overview if one exists; otherwise it returns
records-only sections, findings and deterministic connections, `narrative: null`,
and `ai.requested: false` with no failure notice. Selecting an Episode starts no AI.
**Generate overview** and **Generate clinical course for this episode** start
separate async jobs; switching views keeps their progress and results available.
Refresh re-reads the EHR and regenerates an overview only when AI was previously
requested for it. Add `fresh: true` to `ai: false` for a records-only refresh.

The Episode draft result now has the same envelope as a profile: `narrative`,
`facts`, `sections`, `findings`, `links`, `clinicalMap`, `coverage` and `ai`.
Consumers must read `result.narrative` rather than `result.headline`. Without a
cached AI profile, only that Episode's notes are extracted. Full structured data
still participates in reconciliation; conflict Sources from other Episodes remain
available. Verified note facts are shared between Episode and overview runs in a
bounded per-note cache (ID + text hash + extraction prompt version; 500 notes,
six-hour expiry). Two generation jobs may progress together; AI calls remain paced
by the shared client. Each result's usage counts only its own AI calls.

### How a job works

```text
POST /patients/PAT123456/profile        body: { "async": true }          ( add "fresh": true to re-read Sansys )
→ 202 { "jobId": "7ed2…", "status": "queued", "progress": { "stage": "queued" } }

GET /summary-jobs/7ed2…                  (every ~1.5 s)
→ { "jobId": "7ed2…", "status": "running", "progress": { "stage": "note-details", "completed": 12, "total": 40 } }
→ { "jobId": "7ed2…", "status": "completed", "result": { …profile… } }
→ { "jobId": "7ed2…", "status": "failed", "error": "…" }
```

Progress stages, in order: `fetching-record`, `note-details`, `extraction`,
`ingredients`, `reconcile`, `clinical-map`, `connections`, `narrative`, `completed`.
Jobs live in memory. After a backend restart, `GET /summary-jobs/:id` returns 404, and
the frontend shows "generate again". `api.js` already implements all of this.

### Profile result (top level)

```text
{
  record:      { dfn, demographics, episodes[], allergies, diagnoses, medications, labOrders, labResults, medicationAdministrations, radOrders, vitals, notes, coverage },
  facts:       [ every fact with an id; record entries and verified note quotes ],
  sections:    { medications, allergies, diagnoses, presentation, procedures, results, plans, history },
  findings:    [ { id, kind, severity, subject, title, detail, factIds[] } ],   // "Needs attention"; plain code, not AI
  links:       [ connections between facts, each with a basis ],
  narrative:   { headline, story[], risks[], removed[] },  // each sentence: { text, factIds[] }
  clinicalMap: { diagnoses[] (with treatments), allergies[] (with exposures) },
  ai:          { requested, mode, provider, model, calls, usage, cooldowns?, stale? },
  coverage:    { notesRead, factsExtracted, factsRejected, … },
  generatedAt: ISO time
}
```

The full contract, with every field, is in `docs/v2-design.md`.

### Record normalization and clinical status

The record now includes `labResults[]` (completed reports with `tests[]`, panel,
specimen date and report Source) and `medicationAdministrations[]` (per-medicine
BCMA events, counts and `lastGiven`). Lab retrieval uses
`GET /lab/results-list/:dfn` followed by
`GET /lab/report-view/:dfn/:accession`; an empty report list is normal.
Each test becomes a sourced `lab_result` fact. Flags come only from the report's
range; the server makes no deterministic diagnostic interpretation. Results &
history groups tests by report, and the timeline includes result markers.

Administration retrieval posts `{ from_date, to_date, dfn }` from the earliest
Episode start through today to `SANSYS_MED_ADMIN_PATH`. Preserve this optional
route when copying the backend. A 404 produces `coverage.perEndpoint[path]`
with `available: false`, `ok: true` and no error. Other failures retain normal
coverage warnings. Counts and last dose attach to medication rows and are
available to the clinical course; given doses matching an allergy raise a high
finding, while repeated refusals or holds (at least two) raise a medium review.
No administration grid is rendered.

HTML note bodies become plain text lines before quote verification: one line per
table row, cells separated by ` | `, decoded entities, no empty rows, collapsed
whitespace. Quote offsets refer to this cleaned `note.text`. Non-BCMA medication
tables are parsed without AI, retain exact drug-cell quotes, and are excluded
from AI extraction. Their staff signature rows and author are removed from the
returned note. They appear as given medicines, labelled “Given without an order
(Non-BCMA record)”; a matching order suppresses the absent-order finding.

UNRELEASED/PENDING medication orders mean “Not released · not signed by a doctor”
and were not given. Allergy matches involving only these orders raise a medium
unsigned-order review; given or active medicine conflicts remain high. Diagnosis
groups prefer ACTIVE, then INACTIVE, then REMOVED, retaining individual row
statuses. Inactive / past problems are labelled no longer active; removed groups
start collapsed and cannot support analysis. AI prompts receive status, and
sentence/risk and connection checks prevent past problems from being used as
current disease. These deterministic behaviors run before either AI button.

## 6. Configuration (the backend `.env` only)

| Variable | Value |
|---|---|
| `GEMINI_API_KEY` | Google AI Studio key. **Backend only, never in the frontend or the EHR repo.** |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` |
| `GEMINI_FALLBACK_MODELS` | `gemini-3.1-flash-lite,gemini-3.6-flash` (used when the first is busy or out of quota) |
| `GEMINI_LIMITS` | Free-tier limits per model, `model=perMinute/tokensPerMinute/perDay`, e.g. `gemini-3.5-flash-lite=15/250000/500` |
| `GEMINI_TIMEOUT_MS` | `60000` |
| `SANSYS_MED_ADMIN_PATH` | Optional BCMA report path, default `/reports/medication-administration/coversheet`. The live route is not confirmed; HTTP 404 is recorded as unavailable without an error banner. |
| `SANSYS_BASE_URL` | `https://ctehr.sansysinformatics.in/api`. On the EHR server this can be the internal address of the same API. |
| `PORT` | `3002` (option B only; with option A the EHR's own port is used) |

Opening a patient makes zero AI calls. An explicitly generated overview typically
uses 5–7 Gemini calls before caching. An Episode run reads only its own notes and
runs the scoped stages, or uses one narrative call when an AI profile already
exists. Cached note facts reduce later extraction calls in either direction;
reopening a cached overview costs no AI calls.

## 7. Patient data and privacy

- The backend sends Gemini only clinical facts plus age and sex. Names, IDs, addresses
  and phone numbers are removed first.
- Nothing is stored on disk. Profiles and jobs are held in memory for minutes.
- Gemini's free tier may use prompts to improve Google's products. Before real patient
  data goes through it, Sansys should decide whether that is acceptable, or move to a
  paid or self-hosted model. The code switches models through `.env`.

## 8. Checklist after integrating

- [ ] Dashboard → "Patient Profile" opens the profile for the patient already selected, without typing an ID.
- [ ] With an admission selected, the profile opens on that episode; the "Overview" item shows all episodes.
- [ ] Opening a patient shows EHR records without starting AI; the two generation buttons start their respective jobs.
- [ ] Progress steps and elapsed time appear after generation is requested; Episode and overview jobs work independently.
- [ ] Clicking a source number or chip opens the source panel with the record entry or note quote.
- [ ] "Refresh from EHR" re-reads Sansys (e.g. after a new note is added).
- [ ] `GET /api/patient-profile/health` shows `"geminiKeyConfigured": true`.
- [ ] An unrequested AI overview shows a neutral explanation. If requested AI fails, EHR records remain visible with an amber notice; the rest of the EHR is unaffected.
- [ ] No EHR styles changed outside the profile (check the dashboard and orders pages).
- [ ] The browser network tab shows calls only to `/api/patient-profile/...`, never to Google.

Test patients: PAT200005 (paracetamol allergy found only in a note), PAT123456 (large
record), PAT200004 (demo seed).
