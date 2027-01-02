// Normalize at retrieval, before quote offsets are assigned. Never render note HTML.
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ensp: ' ', emsp: ' ',
  ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', bull: '•', middot: '·',
  deg: '°', plusmn: '±', times: '×', micro: 'µ', le: '≤', ge: '≥', hellip: '…' };
export function decodeEntities(value) {
  return String(value ?? '').replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity, key) => {
    if (key[0] !== '#') return ENTITIES[key.toLowerCase()] ?? entity;
    const point = key[1].toLowerCase() === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1));
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : '';
  });
}
// Staff names and employee IDs are not clinical facts: drop them before the text reaches the AI or the UI.
// "AS PER DR ANITA SHARMA ORDER" → "AS PER DR [name] ORDER"; "S/N RIYA B012345" → "S/N [name] [staff ID]".
const NOT_A_NAME = /^(order|orders|ordered|advice|advised|adviced|instruction|instructions|round|rounds|visit|on|call|called|notified|informed|and|team|to|for|in|at|of|the|was|is|has|mam|sir|sahab)$/i;
export function redactStaffNames(line) {
  let current = String(line).replace(/\b[Bb]\d{6}\b/g, '[staff ID]');
  // A match can swallow the start of the next title ("DR A AND DR B"), so repeat until stable.
  for (let pass = 0; pass < 4; pass += 1) {
    const next = redactPass(current);
    if (next === current) break;
    current = next;
  }
  return current;
}
function redactPass(line) {
  return line
    .replace(/\b(dr|s\/n|sister)\b(\.?)([ \t]*)((?:[a-z][a-z'’-]*)(?:[ \t]+[a-z][a-z'’-]*){0,2})/gi, (match, title, dot, space, words) => {
      const parts = words.split(/[ \t]+/);
      const name = [];
      for (const part of parts) { if (NOT_A_NAME.test(part)) break; name.push(part); }
      if (!name.length || /^\[/.test(words)) return match;
      const rest = parts.slice(name.length).join(' ');
      return `${title}${dot}${space || ' '}[name]${rest ? ` ${rest}` : ''}`;
    });
}
const collapse = (value) => redactStaffNames(decodeEntities(value).replace(/\s+/g, ' ').trim());
export function noteTextLines(value) {
  const raw = String(value ?? '');
  if (!/<\/?[a-z][^>]*>/i.test(raw)) return raw.split(/\r?\n/).map(collapse).filter(Boolean);
  const html = raw.replace(/<!--[^]*?-->/g, '').replace(/<(script|style)\b[^>]*>[^]*?<\/\1\s*>/gi, '');
  const stripMarkup = (value) => value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const strip = (value) => collapse(stripMarkup(value));
  const withRows = html.replace(/<tr\b[^>]*>([^]*?)<\/tr\s*>/gi, (_row, body) => {
    const cells = [...body.matchAll(/<t[dh]\b[^>]*>([^]*?)<\/t[dh]\s*>/gi)].map((match) => stripMarkup(match[1]));
    return cells.some((cell) => collapse(cell)) ? `\n${cells.join(' | ')}\n` : '\n';
  });
  return withRows.replace(/<br\b[^>]*>|<\/?(?:p|div|li|h[1-6]|table|caption|ul|ol)\b[^>]*>/gi, '\n')
    .split(/\r?\n/).map(strip).filter(Boolean);
}
export const isNonBcma = (note) => /non[\s-]*bcma/i.test(`${note.title || ''}\n${note.text || ''}`);
export const isStaffLine = (line) => /\b(?:(?:counter\s*)?checked|administered|advi[cs]ed|order(?:ed)?)\s+by\b/i.test(line);
export const withoutStaffLines = (lines) => lines.filter((line) => !isStaffLine(line));
