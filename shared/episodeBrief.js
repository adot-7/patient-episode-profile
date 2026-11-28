const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
function dateTime(value) { const time = Date.parse(clean(value).replace(/\s*@\s*/, ' ').replace(/,/g, '')); return Number.isFinite(time) ? time : Infinity; }
function day(value) { const match = clean(value).match(/^\d{4}-\d{2}-\d{2}/); if (match) return match[0]; const time = dateTime(value); if (!Number.isFinite(time)) return ''; const date = new Date(time); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; }

export function episodeBrief(patient) {
  const primary = (patient.diagnoses || []).filter((item) => item.isPrimary).map((item) => clean(item.diagnosis)).filter(Boolean);
  const complaints = [...new Set((patient.complaints || []).slice().sort((a, b) => dateTime(a.date) - dateTime(b.date)).map((item) => clean(item.name)).filter((name) => name && !/^(test|good one|dummy|n\/?a)$/i.test(name)))];
  const courseNote = (patient.notes || []).flatMap((note) => (note.content || []).filter((line) => /^(assessment|progress|course|plan|discharge)\s*:/i.test(line)).map((text) => ({ date: note.dateOfEntry, text })))[0];
  const started = (patient.medications || []).map((item) => day(item.startDate)).filter(Boolean).sort();
  return {
    primary: primary.slice(0, 2).join('; ') || 'Not marked in source',
    presentation: complaints.slice(0, 2).join('; ') || 'Not recorded',
    course: courseNote ? `${clean(courseNote.text).slice(0, 170)}${clean(courseNote.text).length > 170 ? '…' : ''}` : started.length ? `Medication orders from ${started[0]}${started.at(-1) !== started[0] ? ` to ${started.at(-1)}` : ''}` : 'No dated course recorded',
    date: courseNote?.date || started[0] || '',
    courseSource: courseNote ? 'note' : started.length ? 'orders' : 'none',
  };
}
