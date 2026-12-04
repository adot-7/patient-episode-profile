const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

export function episodeStartDateTime(episode) {
  const supplied = clean(episode?.startDateTime);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(supplied)) return supplied.slice(0, 16);
  const label = clean(episode?.label || episode?.name);
  const match = label.match(/^(\d{1,2})\s+([A-Z]{3,4})[ ,]+(\d{4})\s+(\d{1,2}):(\d{2})/i);
  if (!match) return '';
  const months = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', SEPT: '09', OCT: '10', NOV: '11', DEC: '12' };
  const month = months[match[2].toUpperCase()];
  if (!month || Number(match[4]) > 23 || Number(match[5]) > 59) return '';
  return `${match[3]}-${month}-${match[1].padStart(2, '0')}T${match[4].padStart(2, '0')}:${match[5]}`;
}

export function episodeSortKey(episode) {
  return episodeStartDateTime(episode) || clean(episode?.startDate);
}

export function compareEpisodes(left, right) {
  return episodeSortKey(left).localeCompare(episodeSortKey(right));
}

export function latestEpisodeIds(episodes) {
  if (!episodes?.length) return [];
  const latest = [...episodes].sort(compareEpisodes).at(-1);
  const key = episodeSortKey(latest);
  return episodes.filter((episode) => episodeSortKey(episode) === key).map((episode) => episode.id);
}

export function latestEpisodeId(episodes, preferredId = '') {
  const ids = latestEpisodeIds(episodes);
  // A source default chooses the summary target among tied timestamps, not a later visit.
  return ids.includes(preferredId) ? preferredId : ids.slice().sort()[0] || '';
}

export function episodeNumbers(episodes) {
  return new Map([...(episodes || [])]
    .sort((left, right) => {
      const leftKey = episodeSortKey(left);
      const rightKey = episodeSortKey(right);
      if (!leftKey && rightKey) return 1;
      if (leftKey && !rightKey) return -1;
      return leftKey.localeCompare(rightKey) || clean(left?.id).localeCompare(clean(right?.id));
    })
    .map((episode, index) => [episode.id, index + 1]));
}
