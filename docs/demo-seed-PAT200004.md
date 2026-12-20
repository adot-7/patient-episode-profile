# Demo seed — PAT200004 (36 F)

Enter this in the dev EHR (https://ctehr.sansysinformatics.in). Every item is there to prove one
capability; the right-hand column says what the profile should show. Note text goes into any
free-text field of any note template — the template does not matter, the words do. Keep the
wording close to what is given: it was written so that the important facts are **buried inside
ordinary notes**, which is exactly the problem the app solves.

**Storyline.** A diabetic, hypertensive woman with a penicillin allergy is treated for a UTI as an
outpatient, is admitted with pyelonephritis and a kidney injury, gets ceftriaxone (a cephalosporin,
related to penicillin), reacts to it, and is switched to piperacillin‑tazobactam — which *is* a
penicillin. The reaction is written only in a progress note, the ceftriaxone order is still active,
and metformin is held in a note while its order stays active. Nobody would see all of that without
reading every note.

Dates below assume the admission runs 15–18 Dec 2026. If the EHR will not back-date, use today
and the following days; only the order matters.

## Visit A — Outpatient (around 10 Dec)

| EHR screen | Enter | The profile should show |
|---|---|---|
| Chief complaint | Burning micturition and fever, 3 days | Presentation |
| Diagnosis | Type 2 diabetes mellitus (E11.9) — **primary** | Diagnoses → treated with metformin, insulin |
| Diagnosis | Essential hypertension (I10) | Diagnoses → treated with amlodipine |
| Medication order | Metformin 500 mg tab, PO, BD | Order; later contradicted by a note |
| Medication order | Amlodipine 5 mg tab, PO, OD | Treatment for hypertension |
| **Allergy module** | **Penicillin** — reaction: angioedema, urticaria · observed · 2018 | Allergy list; "Severe reaction recorded" |
| Vitals | Temp 38.4 °C · HR 96 · BP 138/86 · RR 18 · SpO2 98 % | Timeline starts |
| Clinical note (free text) | see **Note A1** below | note-only allergy, note-only medication, lab values |

**Note A1 — OPD consultation**
> 36 year old lady, known diabetic for 4 years and hypertensive for 2 years, on metformin and
> amlodipine. Mother has type 2 diabetes. Non-smoker, no alcohol.
> c/o burning micturition, frequency and low grade fever for 3 days. No flank pain.
> Allergies: penicillin (on record). Also reports skin rash with sulfa drugs (co-trimoxazole) in 2019.
> Investigations: HbA1c 8.9% on 05 Dec 2026. Urine routine: pus cells 30-35/hpf, nitrite positive.
> Impression: acute cystitis.
> Plan: started nitrofurantoin 100 mg BD for 5 days. Increase fluids. Review in 1 week or earlier if fever persists.

## Visit B — Inpatient admission (15–18 Dec)

| EHR screen | Enter | The profile should show |
|---|---|---|
| Diagnosis | Acute pyelonephritis (N10) — **primary** | Diagnoses → treated with ceftriaxone, piperacillin-tazobactam |
| Medication orders | Ceftriaxone 1 g inj IV BD · Paracetamol 650 mg tab PO SOS · Insulin regular SC as per sliding scale · Piperacillin-tazobactam 4.5 g inj IV q8h (start 16 Dec) | **Do not stop the ceftriaxone order** — it must stay ACTIVE |
| Vitals | the series below, one entry per row | Timeline: fever, the reaction dip, recovery |
| Notes | B1, B2, B3 below | the buried facts |

**Vitals series** (enter each row as one vitals entry; times matter only roughly)

| When | Temp °C | HR | BP | RR | SpO2 % | Pain |
|---|---|---|---|---|---|---|
| 15 Dec 10:00 (admission) | 39.2 | 112 | 104/66 | 22 | 96 | 6 |
| 15 Dec 20:00 | 38.8 | 108 | 108/68 | 20 | 97 | 5 |
| 16 Dec 08:00 | 38.3 | 102 | 112/70 | 20 | 97 | 4 |
| 16 Dec 08:45 (reaction) | 37.9 | 124 | 92/58 | 24 | 95 | 4 |
| 16 Dec 18:00 | 37.8 | 96 | 114/72 | 18 | 98 | 3 |
| 17 Dec 08:00 | 37.2 | 88 | 120/76 | 16 | 98 | 2 |
| 18 Dec 08:00 | 36.9 | 82 | 122/78 | 16 | 99 | 1 |

**Note B1 — Admission note (15 Dec)**
> Admitted with fever with chills and right flank pain for 2 days despite oral nitrofurantoin.
> On examination: febrile, tachycardic, right renal angle tenderness.
> Creatinine 1.6 mg/dL (baseline 0.9), WBC 15,800 /cumm, CRP 96 mg/L. Urine culture sent.
> Impression: acute pyelonephritis with acute kidney injury.
> Plan: IV ceftriaxone 1 g BD after test dose — penicillin allergy noted, cephalosporin cross-reactivity
> risk discussed and accepted given severity. Insulin sliding scale. Monitor urine output.

**Note B2 — Progress note day 2 (16 Dec)**
> Fever settling. At 08:30, about 30 minutes after the second dose of ceftriaxone, the patient developed
> generalised urticaria and itching with lip swelling; BP dropped to 92/58, HR 124.
> Ceftriaxone stopped. Given inj pheniramine 22.75 mg IV and inj hydrocortisone 100 mg IV, settled
> within an hour.
> Switched to piperacillin-tazobactam 4.5 g IV every 8 hours.
> Urine culture: E. coli, sensitive to piperacillin-tazobactam and meropenem.

**Note B3 — Progress note day 4 (18 Dec)**
> Afebrile for 48 hours. Flank pain resolved. Creatinine improved to 1.1 mg/dL.
> Metformin held during admission because of the kidney injury; resume at discharge if creatinine is normal.
> Blood sugars 140–190 mg/dL on sliding scale.
> Plan: complete 7 days of antibiotics; review in OPD with renal function in 1 week.

## What a clinician should see

1. **Needs attention**
   - *Ceftriaxone*: reaction documented in a note but not on the allergy list · given despite the
     reaction · order still active.
   - *Penicillin*: piperacillin-tazobactam (a penicillin) given and ordered despite a recorded
     penicillin allergy with angioedema; ceftriaxone given (cephalosporin cross-reactivity).
   - *Sulfa*: allergy only in a note.
   - *Metformin*: order still active, but a note says it was held.
   - *Acute kidney injury*: diagnosis in a note but not coded.
   - Note-only medications: nitrofurantoin, pheniramine, hydrocortisone.
2. **Clinical course**: diabetic and hypertensive woman; cystitis treated with nitrofurantoin as
   an outpatient; admitted with pyelonephritis and AKI (creatinine 1.6); urticaria with hypotension
   after ceftriaxone; switched to piperacillin-tazobactam; afebrile, creatinine 1.1.
3. **Diagnoses**: pyelonephritis → ceftriaxone, piperacillin-tazobactam, nitrofurantoin;
   diabetes → metformin, insulin; hypertension → amlodipine; AKI (note only) with its note mentions.
4. **Allergies**: penicillin — severe reaction recorded; exposure: piperacillin-tazobactam (penicillin
   class) and ceftriaxone (cephalosporin cross-reactivity). Sulfa — note only, no exposure found.
5. **Predictive analysis**: further beta-lactam hypersensitivity; renal function and metformin/
   antibiotic dosing; glycaemic control during infection.
6. **Timeline**: the reaction marker on 16 Dec lines up with the blood-pressure dip and heart-rate
   spike; the fever falls after the switch; the medication bars show ceftriaxone overlapping the
   reaction and piperacillin-tazobactam starting after it.

## Live moment for the demo (optional)

Leave **Note B3** out when seeding. During the demo, add it in the EHR and press **Refresh from
EHR**: within about 30 seconds a new finding appears — metformin order active but held per the
note — and the creatinine recovery joins the clinical course. If Gemini is busy, the app keeps
showing the previous complete profile and says so.

When the data is in, tell me and I will run the profile and check every item above.
