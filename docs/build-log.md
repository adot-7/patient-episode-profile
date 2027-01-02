# Patient Episode Profile: build log

A running record of what was built, why, and what we found along the way. Newest
round at the bottom. Each round lists what changed, the problems found, and the
evidence (tests, live checks). Use it for the stakeholder story: "this is what I did".

Branch: `profile-v2` (Render deploys from it; `main` still holds v1, so rolling back
means switching the branch back on Render).

---

## Highlights worth showing

| Feature | Why a doctor cares | How it stays trustworthy |
|---|---|---|
| **Facts pulled out of clinical notes** | Allergies, doses and assessments that exist only in notes are no longer missed (PAT200005: a paracetamol dose and a paracetamol allergy that appear only in procedure notes). | The AI must copy an exact quote for every fact; the server rejects any quote that is not literally in the note. |
| **Needs attention** (reconciliation findings) | "Allergy in a note but not on the allergy list", "Given despite a documented allergy", "Given per a note with no matching order", "Order active but note says held". | Plain code, not AI. Deterministic and unit-tested. |
| **Cross-reactive drug check** | Flags a drug from a related class given to an allergic patient, e.g. a penicillin-allergic patient given a cephalosporin or piperacillin-tazobactam. | Same-drug matches are found by code from the active ingredient. Related-drug matches use AI drug knowledge and are labelled as such. Only drugs actually given, active or ordered raise an alert. |
| **Diagnoses linked to the medicines that treat them** | A problem-oriented view: each diagnosis shows the medicines in this record that treat it, their status and dates, and the notes that mention it. | Each link is tagged "Stated in note" (quote-verified) or "Typical use · not stated in record". The AI only picks from this patient's own medicines; unknown references are dropped. |
| **Clinical course with sources** | One paragraph across all episodes; every sentence links to the exact record entry or note line. | Each sentence must cite facts and mention them; every number and date must exist in the cited facts. A failing sentence is removed on its own and the page says why. |
| **Predictive analysis** | Forward-looking risks from combining facts (e.g. low GCS → airway risk; VTE risk with prophylaxis withheld). | Each risk cites its facts, has a "Watch" line, and is labelled "Clinical reasoning · not stated in record". The AI is told never to claim something is absent. |
| **Timeline** | Episodes, diagnoses, medicines, note events and vitals on one time axis; a cursor shows what was active and the nearest vitals at any moment. | No AI. Typical adult ranges are shaded and labelled "not patient-specific". |
| **Free-tier aware** | Works on Gemini's free tier; shows calls and tokens per profile, daily usage, and a countdown when a model is at its limit. | Paces to the real AI Studio limits, switches to a backup Gemini model when one is exhausted, and keeps showing the last complete profile if the AI is unavailable. |
| **Read-only, no identifiers sent** | Safe to point at a real EHR. | Only Sansys read endpoints are used; names, IDs and contact details are stripped before anything reaches the AI (age and sex only). |

---

## Round 1: Audit of v1 (2026-12-20)

**Question:** why does the AI sometimes catch a fact in a note and sometimes not?

**Finding:** it was not Gemini. PAT200005 contains the exact scenario (a note says
"we gave 1000mg paracetamol", a later note says "the patient has developed an allergy to
paracetamol medication"). Over four runs, Gemini found both facts every time, but in three
of them a regex validator (about 180 lines in `server/sourceChecks.js`) rejected the whole
answer, because the risk line mentioned an allergy not on the structured list. The run that
passed differed only in wording ("allergic reaction" vs "allergy"). The prompts also carried
about 40 "never…" rules that forbade linking a drug to an allergy.

**Data-layer bugs found (no AI involved):**

| Bug | Effect |
|---|---|
| Medication date-window dropped undated/unreleased orders | All 6 current orders hidden for PAT200005, including the active one |
| Dose and route only in the API's `tooltip` field, which was ignored | "2.25gm PO BID, after meals" lost |
| Vitals retry fell back to the inpatient admission | Inpatient vitals shown under an outpatient visit |
| I/O-chart template rows treated as vitals | "INSULIN 75" reached the AI, which invented a hypoglycaemia risk |
| Radiology `hasNextPage` ignored | Only the first 50 radiology orders seen |
| `/med/list` ignores `visit_id` for some patients | Same 40 orders for all 5 visits |
| Allergy status NO_ASSESSMENT while an allergy is listed | Contradictory allergy display |

Details of API behaviour: `docs/sansys-api-quirks.md`.

## Round 2: v2 rebuild (2026-12-20)

Replaced the AI core with "provenance by construction" (`docs/v2-design.md`):

1. Record built deterministically from Sansys endpoints (with the fixes above).
2. Note facts extracted by the AI with verbatim quotes, verified by the server.
3. Reconciliation and findings in plain code.
4. Connections between facts (AI returns fact IDs only; labelled stated / same-day / typical use).
5. Clinical course: sentences cite fact IDs, verified one by one.

New clinician UI, fixtures scrubbed of realistic phone numbers, addresses and an
Aadhaar-format ID before pushing (the GitHub repo is public). v1 pipeline removed and the
README rewritten.

Commits: `2c90e37`, `f41912c`.

## Round 3: Clinician feedback, layout (2026-12-20)

- One scrolling page instead of tabs. Order: clinical course, needs attention,
  connections, medications, diagnoses, allergies, predictive analysis, vitals.
- "Handover" renamed "Clinical course"; no section heading above it.
- Fixed duplicate "Needs attention" blocks and repeated connections when switching episodes
  (a React key collision left the previous episode's block on screen).
- Findings grouped per drug: three paracetamol cards became one card with three issues.
- Sidebar: current episode first; each episode shows primary diagnosis, presentation and
  course; whole item highlighted instead of a coloured bar. Less rounding.
- Bullet points replaced by **Predictive analysis**.
- Vitals restored; the same vital stored under different unit spellings is merged.

**Problems found and fixed:**
- The AI sometimes shortened fact IDs it cited, so correct sentences were rejected. The
  server now accepts a shortened ID only when it matches exactly one fact.
- Gemini returned "overloaded" (503) on every call during testing. Backup models are now
  always configured, errors read as plain English, and the last complete profile is kept
  on screen (labelled with its time) instead of a records-only view.
- A summary sentence repeating the headline is dropped.
- The AI cache key ignored the system prompt; fixed.

Commit: `7af3f9e`.

## Round 4: Clinical map, timeline, usage (2026-12-20)

- **Diagnoses → medicines** and **allergies → exposures** (new `clinical_map` AI call,
  `server/clinicalMap.js`). The AI sees short aliases (D1, A1, M1), never internal IDs;
  it must give a short mechanism for each link (this cut wrong matches); unknown aliases are
  dropped and counted. On PAT123456 every link was clinically correct (diabetes → Actrapid,
  Glycomet, Jardiance Met, Amaryl; CAD → 5 Mono, Rosave C; AF → Cardivas, Aten; Parkinson's → Brom).
- **Cross-reactivity finding** (`allergy-cross-reactivity`): raised only when the related drug
  was given, is active or ordered, not when it was discontinued.
- **Timeline** replaces the vitals section (no AI cost).
- **Usage metering:** per-profile calls and tokens, daily requests per model (resets at
  midnight Pacific, as Google does), cooldowns, `GET /api/usage`.
- **Narrative input trimmed** from 28.5k to about 13k tokens for PAT123456 (the
  pending-orders finding was sending 714 IDs).
- The word "chart" removed from the UI (ambiguous between "patient record" and "graph").

Measured cost per profile (live):

| | Calls | Input tokens | Output tokens |
|---|---|---|---|
| PAT200005 (small) | 5 | ~4.5k | ~1.2k |
| PAT123456 (large) | 7 | ~32k | ~6k |
| Episode clinical course | +1 | 2–7k | ~1k |

Tests: 139 passing. Commit: `46d06ff`.

## Round 5: Readability, terms, real limits (2026-12-20)

- Free-tier limits read from AI Studio and set on Render (`GEMINI_LIMITS`). Gemini 3.5
  Flash Lite and 3.1 Flash Lite each allow 15 requests/min, 250k tokens/min and 500
  requests/day; the Flash models allow only 20 requests/day. So the backup order is now
  3.5 Flash Lite → 3.1 Flash Lite → 3.6 Flash. With about 6 calls per profile that is
  roughly 80 fresh profiles a day per model, more with caching.
- Per-call timeout cut from 180 s to 60 s so a slow Gemini response fails over sooner
  (an episode draft looked stuck while Google was slow).
- Timeline compressed: diagnoses and their medicines on one row, one episode row,
  shorter vitals, one readings inspector instead of eight.
- Clearer separation between sections.
- "Presentation & complaints" removed from the overview (kept per episode, newest first).
- One vocabulary across the UI (see below), enforced by a test that fails if banned
  words appear in rendered pages.
- Blood pressure no longer uses purple: systolic filled dots, diastolic hollow dots;
  red always means outside the typical adult range.
- Drafting shows elapsed seconds and a "Gemini is responding slowly" notice after 20 s.
- Footer shows today's requests per Gemini model against its daily limit, and says when
  results came from cache instead of "0 AI calls".

Timeline height for PAT123456 went from about 2,500 px to about 1,000 px. Tests: 154 passing. Commit: `1af3278`.

## Round 6: Ready for EHR integration (2026-12-23)

- **Embeddable component:** `<PatientProfile dfn episodeId apiBaseUrl />`
  (`client/src/v2/PatientProfile.jsx`). It has no header or patient search (the EHR
  passes the patient), its API address is configurable for the EHR's proxy, and auth
  headers are optional.
- **Styles scoped** under `.pep-root`, so embedding cannot restyle the rest of the EHR.
- **Integration guide** for the EHR team: `docs/ehr-integration.md` (architecture, files
  to copy, proxy setup, API reference with the job flow, configuration, privacy, checklist).
- **Sansys address** switched to `https://ctehr.sansysinformatics.in/api`. Same API and
  same speed (a full PAT123456 record takes about 36 s on either address).
- **Lab results found:** `GET /lab/results-list/:dfn` lists reports, and
  `GET /lab/report-view/:dfn/:accession` returns each test's value, unit and reference
  range. PAT123456 has a blood count with Hb 10.8 (13–17), low MCV/MCH and high RDW.
  Not used by the app yet.

## Round 7: Backend inside the EHR backend (2026-12-30)

- The EHR team asked whether the profile backend could live inside the EHR's own
  Express backend instead of running as a second process. It can now:
  `server/app.js` exports `createProfileRouter()`, an Express router with all API
  routes, and the EHR mounts it with
  `app.use('/api/patient-profile', auth, createProfileRouter())`, the same pattern as
  the discharge summary's `/api/discharge`.
- No new dependencies (only `express`). The copied folder carries a one-line
  `package.json` (`"type": "module"`), so it loads in an EHR backend that uses
  `require` as well as one that uses `import`. Checked by mounting the copied files in
  a CommonJS test backend: health, record, job start and job polling all worked, and
  the host's own routes were untouched.
- The standalone server (Render) mounts the same router, so there is one code path.
- `docs/ehr-integration.md` now leads with option A (mount inside the EHR backend, 7
  steps) and keeps option B (separate process behind a proxy).
- Caveat written into the guide: jobs live in process memory, so the EHR should run
  one backend instance for this route, or use sticky sessions.
- First EHR test run: the profile renders inside the EHR page at
  `/ai-patient-profile/:dfn` once the backend runs `profile-v2` with the Gemini key in
  the backend's `.env`.

---

## Vocabulary

| Use | Not |
|---|---|
| AI (the generator); "AI: Gemini 3.5 Flash Lite" only in the technical footer | model, LLM |
| Episode; Inpatient / Outpatient | visit, encounter |
| Clinical course | handover, summary |
| Source | evidence, citation, reference |
| Record (the patient's data), EHR (the system) | chart |
| Trend (a graph) | chart |
| Not released | pending, UNRELEASED |
| Note only | note-derived |
| Stated in note / Typical use · not stated in record | inferred |
| Typical adult range | normal range |

## Known limitations (say these up front)

- Lab result values are not shown yet (the endpoints exist; see Round 6). Outpatient visits return no notes.
- Some lab orders arrive through the medication API, so a few appear as medicines.
- Free-tier quota is per Google project and shared with anything else using that project;
  the app only counts its own calls, and the usage counter resets when the Render instance restarts.
- Linking diagnoses to medicines uses AI drug knowledge; links are labelled, and it
  occasionally misses one (e.g. verapamil → hypertension on PAT200005).
- Large patients load in about 30 s from cold (50+ paged API calls plus AI calls).

## Round 8: Nothing runs until clicked (2027-01-02)

- Opening a patient, including embedded mode, loads reconciled EHR sections,
  deterministic findings and connections without AI. The profile route accepts
  `{ "ai": false }`; unrequested AI has a neutral state, not a service-failure notice.
  An existing cached AI overview is returned immediately.
- **Generate overview** explicitly starts the existing async pipeline. Refresh
  re-reads the EHR; it regenerates an overview only after AI was requested for it.
- **Generate clinical course for this episode** reads only that Episode's notes,
  reconciles against the full structured record, and scopes the clinical map,
  connections and narrative to the Episode and relevant safety context. Conflict
  Sources in other Episodes remain accessible. An existing AI profile supplies
  reusable facts for a cheaper narrative-only run.
- Verified note extractions are cached individually using note ID, a text hash,
  and the extraction prompt version. The memory cache holds at most 500 notes
  per AI client with six-hour expiry. Changed text invalidates the entry; incomplete
  oversized notes are never cached. Quote checks and UTF-16 offsets are unchanged.
- Episode and overview jobs can progress together, sharing the existing AI pacing.
  Their usage totals stay separate. Switching between Episode and Overview retains
  in-flight progress and completed Episode results; elapsed time, cooldown notices,
  source checks, and the usage footer remain available.
- Offline checks cover zero AI calls on open, cached overview reopening, scoped
  extraction and cross-Episode conflicts, cache reuse/invalidation/eviction,
  concurrent jobs and usage, and both generation buttons. The Express integration
  test uses in-process requests, without opening a network listener.

Validation: 167 tests passed across 16 test files; `npm run build` succeeded.
All checks used local fixtures and fakes; no external services were called.
