# Patient Profile: EHR integration guide

How to add the Patient Profile to EHR 5.0, following the same pattern as the AI
Discharge Summary (`src/features/aiDischarge/`).

In one paragraph: the **backend** (`server/`) runs on the EHR server as its own Node
process. The **frontend** is copied into the EHR as `src/features/patientProfile/` and
shown when the doctor clicks "Patient Profile" on the dashboard. The browser calls the
EHR's own origin (`/api/patient-profile/...`), and the EHR server forwards those calls
to the backend process. The Gemini key exists only in the backend's `.env`.

---

## 1. Architecture

```text
Doctor's browser
  └─ EHR 5.0 React app
       └─ Dashboard → "Patient Profile" button → <PatientProfile dfn episodeId />
             │  same-origin: /api/patient-profile/...
             ▼
       EHR web server / gateway (nginx or Node)   — checks the user is logged in, forwards
             │  internal: http://127.0.0.1:3002/api/...
             ▼
       Patient Profile backend (Node 20 + Express, this repo's server/)
             ├─ Sansys read API   https://ctehr.sansysinformatics.in/api   (read-only)
             └─ Google Gemini     (free tier; key in backend .env only)
```

Why two parts:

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

## 3. Backend: running it on the EHR server

Requirements: Node 20 or newer. The backend needs outbound HTTPS to
`ctehr.sansysinformatics.in` and `generativelanguage.googleapis.com`.

```bash
git clone <this repo>  &&  cd patient-episode-profile
git checkout profile-v2
npm ci
cp .env.example .env        # then fill in GEMINI_API_KEY (section 6)
npm start                   # listens on PORT (default 3002)
```

`npm run build` is only needed for the standalone page. The EHR uses its own frontend,
so the backend only has to answer `/api`.

Keep it running with whatever the server already uses (pm2, systemd or Docker; a
`Dockerfile` is included). Example with pm2:

```bash
pm2 start server/index.js --name patient-profile && pm2 save
```

**Do not expose port 3002 to the internet.** The backend has no login of its own; the
EHR in front of it handles that. Bind it to localhost or the internal network only.

Health check: `GET http://127.0.0.1:3002/api/health` → `{ "ok": true, ... }`.

## 4. Forwarding `/api/patient-profile/*` to the backend

Do it the same way as `/api/discharge/*`. If the EHR is served by **nginx**:

```nginx
location /api/patient-profile/ {
    # (same auth check as the other EHR API routes)
    proxy_pass http://127.0.0.1:3002/api/;
    proxy_set_header Host $host;
    proxy_read_timeout 120s;
}
```

If it is a **Node/Express** gateway:

```js
import { createProxyMiddleware } from 'http-proxy-middleware';
app.use('/api/patient-profile', requireLogin, createProxyMiddleware({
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
| `GET /patients/:dfn/record` | The structured record only (no AI): episodes, allergies, diagnoses, medications, orders, vitals, notes | 1–40 s (first load), then cached |
| `POST /patients/:dfn/profile` | The full AI profile | 5–40 s, run as a job |
| `POST /patients/:dfn/episodes/:episodeId/draft` | Clinical course for one episode | 3–15 s, run as a job |
| `GET /summary-jobs/:jobId` | Progress or result of a job | instant |
| `GET /usage` | Today's Gemini use per model against the free-tier limits | instant |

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
  record:      { dfn, demographics, episodes[], allergies, diagnoses, medications, labOrders, radOrders, vitals, notes, coverage },
  facts:       [ every fact with an id; record entries and verified note quotes ],
  sections:    { medications, allergies, diagnoses, presentation, procedures, results, plans, history },
  findings:    [ { id, kind, severity, subject, title, detail, factIds[] } ],   // "Needs attention"; plain code, not AI
  links:       [ connections between facts, each with a basis ],
  narrative:   { headline, story[], risks[], removed[] },  // each sentence: { text, factIds[] }
  clinicalMap: { diagnoses[] (with treatments), allergies[] (with exposures) },
  ai:          { provider, model, calls, usage, cooldowns?, stale? },
  coverage:    { notesRead, factsExtracted, factsRejected, … },
  generatedAt: ISO time
}
```

The full contract, with every field, is in `docs/v2-design.md`.

## 6. Configuration (`.env` on the backend only)

| Variable | Value |
|---|---|
| `GEMINI_API_KEY` | Google AI Studio key. **Backend only, never in the frontend or the EHR repo.** |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` |
| `GEMINI_FALLBACK_MODELS` | `gemini-3.1-flash-lite,gemini-3.6-flash` (used when the first is busy or out of quota) |
| `GEMINI_LIMITS` | Free-tier limits per model, `model=perMinute/tokensPerMinute/perDay`, e.g. `gemini-3.5-flash-lite=15/250000/500` |
| `GEMINI_TIMEOUT_MS` | `60000` |
| `SANSYS_BASE_URL` | `https://ctehr.sansysinformatics.in/api`. On the EHR server this can be the internal address of the same API. |
| `PORT` | `3002` |

Cost per patient: 5–7 Gemini calls (about 5k tokens for a small record, about 32k for a
large one), plus 1 call per episode clinical course. Results are cached for a few
minutes, so reopening the same patient costs nothing.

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
- [ ] Progress steps advance, and the page fills in within about 40 s for PAT123456.
- [ ] Clicking a source number or chip opens the source panel with the record entry or note quote.
- [ ] "Refresh from EHR" re-reads Sansys (e.g. after a new note is added).
- [ ] Stopping the backend shows a readable error inside the profile; the rest of the EHR is unaffected.
- [ ] No EHR styles changed outside the profile (check the dashboard and orders pages).
- [ ] The browser network tab shows calls only to `/api/patient-profile/...`, never to Google.

Test patients: PAT200005 (paracetamol allergy found only in a note), PAT123456 (large
record), PAT200004 (demo seed).
