# Demo seed — PAT200004 (Priya Sharma, 36 F)

Enter this in the dev EHR (https://ctehr.sansysinformatics.in). Each item exists to
prove one capability; the right column is what the profile should show.
Put note text into free-text answer fields of any note template (the template name
does not matter; the text does). Keep the wording roughly as given, since it was
written to exercise specific features.

Storyline: known diabetic → OPD visit for UTI → oral antibiotic fails → admitted with
pyelonephritis → drug reaction to ceftriaxone recorded only in a progress note →
recovering kidney function.

## Visit A — Outpatient (earliest; if you cannot back-date, use the existing OP visit)

| Where in EHR | Enter | Proves |
|---|---|---|
| Chief complaint | Burning micturition and fever, 3 days | structured complaint |
| Diagnosis | Type 2 diabetes mellitus (E11.9) — primary | structured diagnosis |
| Medication order | Metformin 500 mg tab, PO, BD | structured order (later contradicted by a note) |
| Clinical note (free text) | **History:** Known diabetic for 4 years on metformin. Mother has type 2 diabetes. Non-smoker, no alcohol. | family/social history from notes |
| same note | **Allergies:** Patient reports skin rash with sulfa drugs (co-trimoxazole) in 2019. | allergy **only in a note** → "Allergy not on allergy list" |
| same note | **Investigations:** HbA1c 8.9% on 05 Dec 2026. Urine routine: pus cells 30-35/hpf. | lab values that exist only in a note → Results |
| same note | **Plan:** Started nitrofurantoin 100 mg BD for 5 days. Review in 1 week. | medication **only in a note** → Medications (from note) + "not on orders" |

## Visit B — Inpatient admission (the current IP visit is fine)

| Where in EHR | Enter | Proves |
|---|---|---|
| Diagnosis | Acute pyelonephritis (N10) — primary | structured diagnosis |
| Medication orders | Ceftriaxone 1 g inj IV BD · Paracetamol 650 mg tab PO SOS · Insulin regular SC as per sliding scale | structured orders; ceftriaxone stays ACTIVE |
| Allergy module | Peanuts — rash (enter this one properly) | contrast: structured allergy vs note-only allergy |
| Vitals (2–3 readings, different days) | e.g. Temp 39.2 / BP 98/60 / HR 112 → Temp 37.0 / BP 118/76 / HR 84 | vitals trend chart |
| Note "Admission note" | Presenting complaint: fever with chills and right flank pain for 2 days despite oral nitrofurantoin. Creatinine 1.6 mg/dL, WBC 15,800 /cumm on admission. | links OPD treatment → admission; lab values in note |
| Note "Progress note day 2" | 30 minutes after the second dose of ceftriaxone the patient developed generalised urticaria and itching. Ceftriaxone stopped. Given inj pheniramine 22.75 mg IV and inj hydrocortisone 100 mg IV. Switched to piperacillin-tazobactam 4.5 g IV every 8 hours. | **drug → reaction connection**; reaction not on allergy list; ceftriaxone order still ACTIVE → **conflict**; three note-only medications |
| Note "Progress note day 4" | Afebrile for 48 hours. Creatinine improved to 1.1 mg/dL. Metformin held during admission because of raised creatinine; resume at discharge if creatinine is normal. | creatinine trend 1.6 → 1.1 from notes; metformin order ACTIVE but note says **held** → status mismatch |

## What a clinician should see on opening the profile

1. Needs attention: ceftriaxone reaction documented in a note but not in the allergy list,
   and a ceftriaxone order still active · sulfa allergy only in a note · metformin order
   active but held per the note · 4 medications given that do not appear as orders.
2. Story: diabetic, UTI treated with nitrofurantoin as outpatient, admitted with
   pyelonephritis and raised creatinine, urticaria after ceftriaxone, switched to
   piperacillin-tazobactam, creatinine improving.
3. Every one of those sentences has a source chip that opens the exact note quote.

If you can only add one visit, put everything on the inpatient visit. The findings
still work; only the cross-visit story gets thinner.
