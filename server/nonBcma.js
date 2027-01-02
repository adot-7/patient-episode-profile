import { isNonBcma, isStaffLine } from './noteText.js';

export function parseNonBcmaDate(value) {
  const match = String(value || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b(?:\s*(?:AT|&)\s*(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?)?/i);
  if (!match) return '';
  const [, day, month, rawYear, hour, minute = '00', period] = match;
  const year = rawYear.length === 2 ? 2000 + Number(rawYear) : Number(rawYear);
  const date = new Date(Date.UTC(year, Number(month) - 1, Number(day)));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() + 1 !== Number(month) || date.getUTCDate() !== Number(day)) return '';
  const key = date.toISOString().slice(0, 10);
  if (hour === undefined) return key;
  if (Number(minute) > 59 || Number(hour) > (period ? 12 : 23) || (period && Number(hour) < 1)) return key;
  const h = period ? Number(hour) % 12 + (/pm/i.test(period) ? 12 : 0) : Number(hour);
  return `${key}T${String(h).padStart(2, '0')}:${minute}:00`;
}

// A note can be listed under several visits; a dose belongs to the episode it was given in.
function doseEpisodes(date, noteEpisodeIds, episodes) {
  const candidates = episodes.filter((episode) => noteEpisodeIds.includes(episode.id) && episode.startDate && episode.startDate <= date)
    .sort((a, b) => b.startDate.localeCompare(a.startDate) || Number(b.visitType === 'inpatient') - Number(a.visitType === 'inpatient'));
  return candidates.length ? [candidates[0].id] : [...noteEpisodeIds];
}

export function nonBcmaFacts(notes = [], episodes = []) {
  return notes.filter(isNonBcma).flatMap((note) => {
    const facts = [];
    let offset = 0;
    for (const line of String(note.text || '').split('\n')) {
      const start = offset;
      offset += line.length + 1;
      const cells = line.split('|').map((cell) => cell.trim());
      if (cells.length < 3 || isStaffLine(line) || !/^\d+\.?$/.test(cells[0]) || !cells[1]) continue;
      const quote = cells[1];
      const quoteStart = start + line.indexOf('|') + 1 + line.slice(line.indexOf('|') + 1).indexOf(quote);
      const quoteEnd = quoteStart + quote.length;
      const drug = quote.replace(/^(?:(?:inj(?:ection)?|tab(?:let)?|cap(?:sule)?|syr(?:up)?)\.?\s+)+/i, '')
        .match(/^[\p{L}][\p{L}-]*/u)?.[0];
      if (!drug) continue;
      const name = drug.charAt(0).toUpperCase() + drug.slice(1).toLowerCase();
      const stated = parseNonBcmaDate(cells[2]);
      const dateTime = stated || note.dateTime || note.date || '';
      facts.push({ id: `nonbcma:${note.noteIen || note.id}:${quoteStart}`, category: 'medication', kind: 'medication',
        origin: 'note', nonBcma: true, noteId: note.id, noteTitle: note.title, noteDateTime: note.dateTime,
        name, generic: name.toLowerCase(), detail: quote, status: 'given', date: dateTime.slice(0, 10), dateTime,
        dateSource: stated ? 'stated' : 'note-entry', episodeIds: doseEpisodes(dateTime.slice(0, 10), note.episodeIds || [], episodes), quote, quoteStart, quoteEnd,
        source: { type: 'note', noteId: note.id, noteIen: note.noteIen, quote, quoteStart, quoteEnd } });
    }
    return facts;
  });
}
