# Sansys test EHR read API - quirks reference

Base: set by `SANSYS_BASE_URL` (default https://ctehr.sansysinformatics.in/api). Test patients: PAT200005, PAT200004, PAT123456.
Tags: VERIFIED-LIVE (probed 2026-12-20 by me or present in raw dumps), FROM-DOCS (/home/adot/projects/testing/sansys docs), UNVERIFIED.
Only GET and POST-list calls were made. Probe helpers: scratchpad/bin/g.sh, po.sh, pg.py.

## 0. Cross-cutting

- Identifiers are not interchangeable (FROM-DOCS, VERIFIED-LIVE). Patient: `dfn` (PAT...) works in every path/body, including the endpoints that call it `patientIen`. Visit: full id `1-9013` (IP) / `2-4` (OP) = `visit_id` for body-based endpoints; numeric suffix `9013` = `admissionId` (vitals) / `admissionIen` (complaints). The suffix is NOT globally unique across IP/OP (OP `2-3` and IP `1-3`-style ids share suffix space).
- Response wrappers differ per endpoint (VERIFIED-LIVE). The docs' "everything under data" is wrong for several:
  - lists under `data.<list>`: med (`data.orders`), rad (`data.orders`), diagnosis (`data.diagnoses`), complaints (`data.complaints`), notes list (`data` is the array itself), demographics (`data` object).
  - lists at TOP level (no `data`): lab (`orders`), problems (`problems`), vitals (`vitals`, `admissions`, `visits`).
  - allergies: `data` is the array, sibling top-level `status`, `message`, `total_records`.
- Visit lists appear in `visits.ipVisits/opVisits` (top level for lab/problems/vitals; `data.visits` for diagnosis; `data.dropdowns.visits` for med/rad/notes; `data.dropdowns.visit_dates` for complaints). First entry is a placeholder `{id:"0"|"1"|"2", name:"Select ..."/"-- IP Visits --"}`; skip it.
- Date formats vary per endpoint (VERIFIED-LIVE): `23 JUL, 2026 19:12` (lab, diag, problems), `23 JUL 2026 16:11` (notes, med, rad), `14 Dec 2026 @ 10:18` (vitals), `12/20/2026, 4:48:00 AM` (allergies, US M/D), `22/08/1984` (demographics dob, D/M), `01 JAN 1970 05:30` (rad/results = epoch 0 placeholder). `Invalid date` literal appears in demographics. Request-side `from_date/to_date` accept `2026-12-01` and `01 DEC 2026` (lab, notes, med verified).
- Time zone skew: the same visit is labeled `23 JUL, 2026 10:41` (UTC-ish, in `name`/`label`) and `23 JUL 2026 16:11` (IST, in `raw_date`/notes dropdown). Differs by 5h30 between endpoints (VERIFIED-LIVE). Do not date-bucket on these strings without normalizing.
- Silent truncation is the norm: lab caps at 100 with no flag; rad/med page at 50/40 and expose `hasNextPage` (VERIFIED-LIVE).
- Visit filtering is NOT uniform and often not a true partition (see per-endpoint). OP visit ids are frequently ignored or collapse to one shared result.
- Only ORDERS exist for lab/rad. There is no endpoint returning lab result values or radiology report text (see section on results).

## 1. Demographics  GET /patientHome/load-demographics/:dfn?userId=1
- Identifier: dfn in path (VERIFIED-LIVE). Response `data` object; keys include `lfname,llname,lsex,dob,lage,cpPID,cpIPNo,ward,admdt,pphy,DisDate` plus address/relatives/`lmobno`/`lemailid`/`lpatAadhar`/`Passport` (PII, do not send to an LLM).
- Quirks: `dob` is `DD/MM/YYYY` (docs show ISO); `lage` is `"42 Years 3 Months"` string, numeric in `intAge`; `Invalid date` literal in at least one date field on all three patients.
- Adapter must: blank `Invalid date`; parse dob as D/M/Y; strip PII before prompting.

## 2. Clinical notes list  POST /clinical-notes/list
- Body: `{patient_dfn, duz:1, limit, offset, date_from, date_to, search_text, status_filter, visit_id}`. List in `data[]`. Envelope: `total_records`, `fetched_records`, `default_visit`, `dropdowns`.
- Pagination: `limit` + `offset` WORK; `total_records` is the true total (limit 10 -> total 38, fetched 10; offset 35 -> 3 rows). `page` ignored. (VERIFIED-LIVE)
- visit_id: REAL filter (VERIFIED-LIVE). PAT123456: `1-9013` -> 38, `1-1` -> 0, every OP id (`2-3`,`2-4`,`2-509013`) -> 0. PAT200005: `1-19556254` -> 4, OP `2-60357231` -> 0.
  BLANK or `"0"` visit_id = default (current IP) visit, NOT "all visits" (blank -> same 38 as `1-9013`). All notes seen are attached to the IP visit with ward-location of the IP ward; no note has ever appeared under an OP visit (UNVERIFIED whether OP notes can exist; user can create one to test).
- date_from/date_to work with `2026-12-16` and `16 DEC 2026` (10 rows in that window). `search_text` is a real filter (`ENT` -> 20). `status_filter:"1"` returned 0 (value semantics unknown; leave blank).
- Item fields: `note_ien,note_title,date_of_entry,status_id,status_name(UNSIGNED...),author_name,location_name,location_department,can_*,is_acknowledged,has_images,addendums[]`. Metadata only, no body.
- Adapter must: always loop limit/offset until `fetched >= total_records`; send explicit visit_id for each episode; to get notes outside current visit you must query each visit id (blank is not a union); never treat 0 notes for an OP visit as "no notes exist" without also checking the IP window.

## 3. Clinical note detail  GET /clinical-notes/view/:note_ien
- Identifier: note_ien only. Shape (VERIFIED-LIVE, 38 notes of PAT123456 + 4 of PAT200005): `data.{metadata, content[], addendums[], patient_objects}`.
- `metadata`: ~70 fields incl. `template_name, department_name, status_id (all 1 seen), notes_type (1,4,6 seen; meaning UNVERIFIED), addendum_type (null), author_name, entered_datetime, signed_by/signature_date_time, current_admission_ip, admission_date, ward_name`. Contains patient PII (mobile, address, dob).
- `content[]` = groups `{groupId,groupName,groupType,isHorizontal,questions[]}`; a question = `{id, question, answer, answerType, selected_options[]}`. 29 of 38 PAT123456 notes had EMPTY `content` (template notes with nothing filled). An empty `content` with non-empty title (e.g. "VTE Risk Assessment and Prophylaxis") is normal; the checklist text may simply not exist in the API.
- answerType (observed; mapping inferred from data, no docs): `"6"` = date (`answer` "2026-12-07"); `"7"` = free text (the clinically important one: "we gave 1000mg paracetamol", "patient has developed an allergy to paracetamol medication"); `"3"` = single-select (answer is option label; `selected_options[0].option_label`); `"4"` = multi-select (answer is comma-joined labels; options can nest `children` -> sub-questions with their own `answer`/`selected_options`, 3+ levels deep e.g. GCS Score > Motor Response); `"8"` = single-select/coded (Diet Order "Normal Diet"); `"15"` = short numeric/text with `question` label (answer "1"). The flattened `answer` of type 4 LOSES the nested child answers - recurse `selected_options[].children[]` to read them. (inference: VERIFIED-LIVE for shape, UNVERIFIED for official meaning)
- Question text can be empty string (`question:""`) for select types - label comes from the template/group, not provided.
- `addendums`: always `[]` in all 42 notes; the list item also has `addendums:[]` and `can_addendum`. Addendum text structure is UNVERIFIED (no sample). Create one on the dev UI to see it; `metadata.addendum_type` is the likely discriminator.
- `patient_objects` = {vitals, allergies, problems, radiology, diagnoses, labs, medications, complaints}. Non-empty in only 3 of 42 notes (a Neonatal Hearing Screening Report and a Dermatology Progress Note). These are SNAPSHOTS of existing chart items embedded in the note, not new facts:
  vitals `{vital_name,vital_value,vital_unit,entry_datetime,vital_context}`; allergies `{allergy_name,nature,entry_datetime}` (no symptoms); problems `{problem_name_with_icd,date_of_onset}`; labs `{lab_name,entry_datetime:null}` (NO values); medications `{medication_name,schedule,route,status}` (no dates/dose); complaints `{complaint_name,entry_datetime}`. Field names differ from the endpoint equivalents.
- Adapter must: flatten ALL `content` (incl. recursion into children and selected_options) to text with question + answer, keep note_ien/question id as provenance; treat patient_objects as references already in the chart (dedupe vs endpoints) rather than new events; fetch detail for every note in the episode (detail is the only place free text lives).

## 4. Lab orders  POST /lab/list
- Body: `{dfn, status:"0", visit_id, from_date, to_date}`. Items at top-level `orders[]`. Envelope: `patientIen, totalOrders, availableStatuses, default_visit, visits`.
- NO pagination (VERIFIED-LIVE): `page,pageNo,currentPage,offset,limit,pageSize` all ignored. Hard cap of exactly 100 newest-first; `totalOrders` just equals rows returned (it is NOT the true total). PAT123456 `1-1` and OP ids hit the 100 cap; truncated silently.
- Work-around that works (VERIFIED-LIVE): partition by `status` id (6 ACTIVE, 13 CANCELLED, 1 DISCONTINUED, 3 HOLD, 5 PENDING, 11 UNRELEASED): union of partitions for `1-1` = 133 distinct orders vs 100 unfiltered (33 recovered). Or by date: `from_date/to_date` (ISO works) e.g. Jul-2026 window returned exactly 100 (still capped) so shrink windows until < 100.
- visit_id: filters partially. PAT123456: `1-9013` -> 90, blank -> 90 (default visit), `1-1` -> 100+, OP ids -> 100+ (OP ids behave like a wide "history" window). PAT200005/4: 0 orders. Not a clean partition; dedupe by `orderIen`.
- Item: `orderIen, section (CHEMISTRY...), itemOrdered, sample, orderDateTime, startDate, stopDate, status{id,name}, providerIen, isDiscontinued, discontinuedBy/DateTime/Reason, canSign, isResult (bool), actions{...}`. Status is an object (docs correct).
- `isResult:true` appears only on HOLD orders in PAT123456 (e.g. 1470 COMPLETE BLOOD COUNT, 1471 Pulse) - but no value fields exist on the row.
- 463 of 580 orders seen are UNRELEASED and 101 PENDING: i.e. orders drafted but not released. Do not present UNRELEASED as performed/ordered-active.
- Adapter must: pull per-status (and/or date-sliced) until each slice < 100; dedupe on orderIen; record `status` and flag `UNRELEASED/PENDING` as "not released"; never imply results exist.

## 5. Radiology orders  POST /rad/cpoe-list
- Body as lab. List at `data.orders[]`; `data.pagination = {currentPage, hasNextPage}`; `data.dropdowns`.
- Pagination: body param **`page`** (1-based) WORKS (VERIFIED-LIVE). `pageNo,currentPage,pageNumber,offset,skip,start,limit,pageSize,page_size,per_page,perPage` all ignored. Page size fixed 50. PAT123456 `1-1`: 50+50+27 = 127 distinct; `2-4`: 131; `1-9013`: 25 (one page).
- visit_id filters (differently from meds): `1-1`=127, `1-9013`=25, `2-4`=131.
- Item: `order_ien, imaging_procedure, imaging_type, exam_date, start_date_time, stop_date_time, provider, status (string), location, is_discontinued..., actions.result (bool), actions.complete`. `status` is a STRING (lab's is an object).
- `actions.result:true` rows (status COMPLETE or ACTIVE) = a result exists in the EHR but no endpoint here returns it; the report text is unreachable.
- Adapter must: loop `page` while `hasNextPage`; dedupe by `order_ien`; set `start_date_time` fallback to `exam_date` (often empty).

## 6. Results: is there any lab/rad result-VALUE endpoint?  (answer: NO)
- No lab results/report/cumulative endpoint found (VERIFIED-LIVE): GET `/lab/{result,results,view,order,report,reports,cumulative,dash,dash-list,result-list,lab-results,all-results}/...` and POST `/lab/{results,result,result-list,cumulative,report}` all 404 ("Cannot GET/POST"). Docs list only the 11 endpoints; nothing about lab/rad results (FROM-DOCS).
- Only discovered extra route: **GET /rad/results/:dfn** (VERIFIED-LIVE, 200). Returns `{success,total_records,data:[{orderIen,orderDate("01 JAN 1970 05:30" = bogus),procedureName,imagTyp,status,statusId,isCompleted}]}` for PAT123456 (7 rows). It is a completed/active imaging status index, NOT report text. `/rad/results/PAT200005` -> `{message:"No Radiology Results Found for this Patient", data:[]}`. `/rad/results/<orderIen>` returns the empty message (takes patient id, not order id). `?visit_id=` is ignored. Useful only to learn which rad orders are complete.
- Therefore lab values and imaging impressions only exist if a clinician typed them into a clinical-note free text field (answerType 7) or as a note `patient_objects.labs` (name only). Plan the product around "orders + note text", not results.
- Not tried (low odds, outside lab/rad-prefix): other module prefixes (`/pathology`, `/investigation`, `/cpoe`). UNVERIFIED.

## 7. Medications  POST /med/list?dfn=<dfn>
- Body `{dfn, status:"0", schedule_type:"0", visit_id, from_date, to_date}`; dfn required in BOTH query string and body (FROM-DOCS). List `data.orders[]`; `data.pagination={currentPage,hasNextPage}`; `data.dropdowns.statuses`.
- Pagination: **`page`** WORKS (VERIFIED-LIVE), fixed page size 40. Without it you only ever see the first 40 (the earlier "every visit returns the same 40" is exactly this: all visit ids share the same newest 40 on page 1).
- visit_id DOES filter, but not as a partition (VERIFIED-LIVE, PAT123456 full crawl, distinct medication_ien): `1-1` -> 394 (superset), `1-9013` -> 246, blank -> 246 (default visit), every OP id (`2-3`,`2-4`,`2-509013`) -> an identical 226. `1-9013 ∩ OP = 90`; OP set is a subset of the `1-1` set. So OP visit id is ignored (all OP ids give one set), and IP `1-1` returns everything. PAT200005: `1-19556254` 6, `2-60357231` 0, blank 6.
- Filters: `status` (id, e.g. `6`=ACTIVE -> 9 rows for 1-9013) works; `from_date/to_date` works in ISO, `DD MON YYYY` and `MM/DD/YYYY` (Dec-2026 window -> 3 rows).
- Item: `medication_ien, medication_name, tooltip, start_date, stop_date, status, ordered_by, service, medicationDay, duration, schedule_type (code S/R/P), schedule, is_discontinued, discontinued_by/datetime/reason, actions{}`. There is NO dose/route/frequency field: they exist only inside `tooltip` ("BICALPRO TAB 2.25gm PO BID(08&20HRS) Take after meals"). `route` is not a field.
- Status mix PAT123456 (blank visit): UNRELEASED 198, PENDING 37, ACTIVE 9, HOLD 2. `start_date` is empty for UNRELEASED orders. `service`: `Inpt. Meds`, `Infusion`.
- `medication_name` can be a non-drug (e.g. "ARBOVIRUS EEE TITER", "ALOE VERA ... SOAP") - catalog is noisy; do not assume pharmacology.
- Adapter must: loop `page` while `hasNextPage`; dedupe on medication_ien; parse tooltip for dose/route; only treat `ACTIVE` as active, label UNRELEASED/PENDING as "ordered, not released"; for an episode, prefer date-window filtering (from_date/to_date) over visit_id; to cross-check note-mentioned meds use the unfiltered/IP `1-1` set.

## 8. Vitals  GET /vitals/dash/load/:dfn?fromDate=&toDate=&admissionId=&range=1
- Top-level `vitals[]`, `admissions[]`, `visits`, `default_visit` (numeric), `currentAdmissionId`.
- With NO admissionId -> `vitals: []` always (VERIFIED-LIVE, PAT123456); you must pass admissionId.
- `admissionId` semantics (VERIFIED-LIVE, PAT123456): numeric IP ids `9013` -> 19, `1` -> 47; `1-9013` (full id) is accepted and equals `9013` (19). **OP ids return a large overlapping superset, not their own vitals**: `2-4` -> 64 (includes all 19 of 9013 and 45 of 1's 47), `2-3` -> 66, `2-509013` -> 5. Numeric suffix of an OP id (`4`, `509013`) -> 0 (the old dump used suffix `4` and got 0 rows for OP). `3` (nonexistent IP) -> 29. So OP visits do NOT get distinct vitals; every row carries the IP ward as `location`.
  Conclusion: key vitals on the IP admission id only; treat OP vitals as "none recorded" unless dates match. For OP, filter client-side by date.
- Date params: `fromDate/toDate` (ISO and `01 DEC 2026`) and `range` 0/2 did NOT change the count (19) with admissionId=9013 (VERIFIED-LIVE: apparently ignored). Filter client-side.
- Item: `{date_time ("14 Dec 2026 @ 10:18"), location, entered_by, is_template_data, template_name ("I/O Chart"), measurements{NAME:{vital_id,value,unit,bgColor,textColor,toolTipId}}}`. Newest first.
- No `is_abnormal` in these responses; `bgColor/textColor` were null on all vitals in all 3 patients (0 flagged) - abnormality cannot be derived from the API. `value:"Not Entered"` is common (drop). `unit` may be junk in template charts (I/O Chart: INSULIN unit "10"). Wrong-looking values exist (WEIGHT 45.6 kg vs "196.21 lb" in a note snapshot).
- Adapter must: always pass the IP numeric admission id; compute abnormality itself (reference ranges) or omit; drop "Not Entered"; keep `template_name` to separate I/O charts from bedside vitals.

## 9. Chief complaints  GET /chiefcomplaint/dash-list/:dfn?status=1&admissionIen=<n>
- `data.complaints[]`, `data.filters_applied`, `data.dropdowns`.
- admissionIen is parsed as an INTEGER (VERIFIED-LIVE via `filters_applied.active_admission_ien`): `9013`->9013 (20 rows), `1`->1 (41), full `1-9013`->**1** (wrong episode, 41), `2-4`->**2**, unknown numerics (`3`,`4`,`509013`) -> NO match filter, return all 61 (=20+41 union). Blank/`0` -> default visit 9013.
  So for OP visits there is no own complaint set: passing an OP id gives the patient-wide union (or the wrong IP via prefix parsing). Pass ONLY the numeric IP admission id. PAT200005: IP 19556254 -> 0 complaints (both status 1 and 0), OP 60357231 -> 0.
- `status=1` ACTIVE (41 of 49 for adm 1), `status=0` all (49). Item: `complaint_name (leading space), complaint_type, date, status_id, remark, entered_by, parent_ien, child_ien`.
- Adapter must: numeric admissionIen only; trim names; treat the unknown-ien fallback as patient-wide and do not attribute to an OP episode; use status=0 for history.

## 10. Problems  POST /problems/dash-list   and  11. Diagnosis  POST /diagnosis/dash/list
- Problems body `{dfn,status:"",visit_id}`; list at top-level `problems[]`; fields `ien, problem, status(ACTIVE/INACTIVE), statusCode, dateEntered, dateOnset, comorbidity ("0"/"1" string), immediacy`. `totalProblems`. No pagination param tried beyond base (UNVERIFIED; totals 34 < any cap seen).
- visit_id behaviour (VERIFIED-LIVE, PAT123456): `1-9013` 8, `1-1` 24 (superset: 24 contains the 8), `2-3`/`2-4` = same 24, `2-509013` = same 8 as `1-9013`. Looks like OP ids map to an IP window by date; not a partition. Dedupe by `ien` and attribute by `dateOnset/dateEntered`.
- Diagnosis body `{dfn,visit_id,duz:1}`; `data.diagnoses[]` with `ien,type,diagnosis (with ICD in parentheses),isPrimary,dateEntered,provider,comment`. `1-1`: 26 and `1-9013`: 2 (disjoint, TRUE per-visit partition), all OP visits 0. `data.permissions` at top.
- Adapter must: dedupe problems by ien; diagnoses are per-IP-visit only (OP visits have none: use IP/problem list for OP context).

## 12. Allergies  GET /allergies/dashboard-list/:dfn
- Top-level `status, message, total_records`, `data[]` items `{id, allergy, natureOfReaction, symptoms, observedHistorical (Observed/Historical), originator, date ("12/20/2026, 4:48:00 AM" or ""), canCancel, canView}`. No episode param; patient-level.
- Top-level `status` is UNRELIABLE (VERIFIED-LIVE): PAT123456 `status:"NKA"` (No Known Allergies) but `total_records:6` and 6 real allergies (MALTOSE, AMOXICILLIN, ...). PAT200005 `status:"NO_ASSESSMENT"` with 1 real allergy (DACARBAZINE, entered 12/20/2026). PAT200004 `status:"NO_ASSESSMENT"`, `total_records:0`, and `data` still contains ONE PLACEHOLDER row `{id:0, allergy:"No Allergy Assessment", ...canView:false}`.
- Trust the data: real allergies = `data[]` rows where `id` is non-zero/truthy (placeholder id is numeric `0`; real ids are strings). Use `total_records` as a check. NKA/NO_ASSESSMENT is a documentation state, not a count.
- Adapter must: drop the id 0 placeholder; if any real rows exist, ignore `status`; surface mismatch ("status says NKA but N allergies on file") to the clinician rather than silently trusting; parse `date` as M/D/Y.

## Summary table: which id each endpoint wants (VERIFIED-LIVE)
| Endpoint | Patient | Visit param | Works for OP? |
|---|---|---|---|
| clinical-notes/list | patient_dfn | visit_id full | filter real; OP returns 0 |
| lab/list | dfn | visit_id full | OP = wide history, 100-cap |
| rad/cpoe-list | dfn | visit_id full | filter real, `page` |
| med/list | dfn (query+body) | visit_id full | all OP ids identical, `page` |
| problems/dash-list | dfn | visit_id full | OP maps to an IP window |
| diagnosis/dash/list | dfn | visit_id full | OP = empty |
| vitals/dash/load | dfn path | admissionId numeric (full id ok) | OP = superset, not own |
| chiefcomplaint | dfn path | admissionIen numeric ONLY | OP = patient-wide union |
| allergies | dfn path | none | patient-level |

## Adapter must-do (priority)
1. Paginate: rad + med via `page` until `hasNextPage` false; notes via limit/offset against `total_records`; lab via status-partition / date-slicing (cap 100, silent).
2. Use a per-endpoint episode key (full id vs numeric IP admission); never send an OP id or full `1-xxxx` to complaints/vitals; do not claim OP vitals/complaints exist.
3. Dedupe everything by its ien (`orderIen`, `order_ien`, `medication_ien`, problem `ien`, `note_ien`); visit filters overlap.
4. Fetch every note detail; flatten `content` recursively (children); show addendums when present (shape UNVERIFIED); treat `patient_objects` as snapshots.
5. Parse dose/route from med `tooltip`; classify UNRELEASED/PENDING as not-active.
6. Allergies: drop id 0 placeholder; trust rows over `status`.
7. Normalize date formats and the 5h30 TZ skew; blank `Invalid date`.
8. No lab/rad result values exist in the API: pipeline and UI copy must not imply them; `isResult`/`actions.result` only mean a result exists elsewhere.
9. Remove PII (demographics + note metadata) before LLM calls.
