# Wednesday demo — script and pitch

## The one-sentence pitch

When a patient is referred, the receiving doctor gets one page that tells the patient's
story across every episode, and points out what the chart disagrees with itself about,
for example an allergy written in a progress note that never made it onto the allergy
list. Every sentence links to the exact line in the chart it came from.

## Why it matters (for functional stakeholders)

- Clinical notes hold facts that never reach the structured sections. On our dev data,
  a paracetamol dose and a paracetamol allergy exist **only** in procedure notes, so a
  referred doctor reading the medication and allergy tabs would miss both.
- A referred doctor cannot read hundreds of notes. Today they either skim or trust the
  structured tabs. This page reads every note and cross-checks it against the tabs.
- Safety is the selling point, more than summarisation: the findings ("allergy not on
  allergy list", "order active but note says held", "drug given that has no order") are
  computed by deterministic rules, not by the AI.

## Why it can be trusted (for technical stakeholders)

1. **The AI never writes a clinical fact without a quote.** It extracts facts from
   notes together with a verbatim quote, and the server rejects any fact whose quote is
   not literally in the note.
2. **Findings are plain code.** Comparing note facts with the structured endpoints is
   deterministic and testable (194 automated tests).
3. **Every narrative sentence must cite facts and mention them.** Any date or number in
   a sentence must exist in the cited facts. A sentence that fails is removed on its own
   (not the whole summary), and the page shows what was removed and why.
4. **Connections are labelled by strength**: "Stated in note" (quote-verified),
   "Same day · possible association", or "Typical use · not stated in chart".
5. **Free tier, small footprint**: about 4–7 Gemini Flash-Lite calls per patient, cached
   by content hash, so regenerating with unchanged notes costs nothing.
6. **Read-only**: it never writes to Sansys. Patient identifiers and contact details are
   stripped before anything is sent to the model.

## Live demo (about 6 minutes)

Before the meeting: open the Render URL once about 2 minutes early (the free tier sleeps),
and load PAT200005 and PAT200004 so their caches are warm.

1. **Open PAT200005.** Point at the allergy strip: Dacarbazine (recorded) and
   **Paracetamol — note only**.
2. **Needs attention.** Read the first finding aloud. Click the chip, and the source
   drawer opens on the procedure note with the sentence highlighted. *"This is the
   provenance: not the AI's words, the chart's words."*
3. **Clinical course** (the summary at the top). Read the headline. Click a citation number, which goes to the same kind
   of evidence. Mention the footer: notes read, facts extracted, sentences removed.
4. **Predictive analysis.** Point out that each risk cites its facts and is labelled either
   "Documented in chart" (e.g. a recorded VTE risk assessment) or "Clinical reasoning · not
   stated in chart". On PAT123456: reduced consciousness → airway/neuro watch, and VTE risk
   with prophylaxis withheld → confirm the prevention plan.
5. **Connections.** "Paracetamol 1000mg · given → reaction to → Allergy · Paracetamol",
   with the badge *Stated in note*.
6. **Medications.** The paracetamol row is highlighted as *note only*: a medication
   in its proper section even though no order exists.
7. **The live moment.** In the Sansys EHR, add a progress note to PAT200004 (for
   example the ceftriaxone urticaria note from `demo-seed-PAT200004.md`), then press
   **Refresh from EHR**. Within about 20 seconds a new red finding appears: the reaction
   is not on the allergy list and the ceftriaxone order is still active.
8. **Scale (optional).** Open PAT123456: 5 episodes, about 400 medication orders and 38
   notes. The clinical course surfaces a GCS of E2 V1 M1 and a VTE prophylaxis decision that
   exist only in nursing and VTE notes.

## Honest limits (say them before someone asks)

- The Sansys API returns no lab result values; results are only available when they are
  written in notes. Lab orders cap at 100 per query (we work around it by splitting on
  status and flag the list when it is still partial).
- Outpatient visits return no notes through the API today.
- The AI draft is a review aid, not a signed document; the page says so.
- Matching a brand name to an ingredient uses model knowledge and is labelled as such.

## What we would need from Sansys next

1. A lab results endpoint (values, units, reference ranges), which would enable trends.
2. Notes for outpatient visits, and clarity on `visit_id` semantics across endpoints.
3. A single patient-level endpoint so the profile does not page through 50+ calls for
   large charts (PAT123456 takes about 35 s on a cold cache).
