import { shortDate } from './profileData.js';

export function displayClinicalText(value, episodeNumbers = new Map()) {
  let text = String(value || '').replace(/\b\d{4}-\d{2}-\d{2}\b/g, (date) => shortDate(date))
    .replace(/\bstartDate\b/g, 'order start').replace(/\bstopDate\b/g, 'order end');
  for (const [id, number] of episodeNumbers) {
    const escaped = String(id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    text = text.replace(new RegExp(`\\b(?:visit|episode)\\s+${escaped}(?![\\w-])`, 'gi'), `Episode ${number}`);
  }
  return text;
}
