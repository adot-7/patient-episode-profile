import { shortDate } from './profileData.js';

export function formatUnitExponent(value) {
  const superscript = { '-': '⁻', '+': '⁺', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
  return String(value ?? '').replace(/\^([+-]?\d+)/g, (_, exponent) => [...exponent].map((character) => superscript[character]).join(''));
}

export function clinicalReadingText(value) {
  return String(value ?? '').replace(/\s*\[N[a-f0-9]{12}\]/gi, '')
    .replace(/\s*\(([A-Z]\d{2}(?:\.[A-Z0-9]{1,4})?)\)/gi, '')
    .replace(/\s{2,}/g, ' ').trim();
}

export function allergyAssessmentText(value) {
  const status = String(value ?? '').trim();
  return /^(?:NO_ASSESSMENT|NO ALLERGY ASSESSMENT|NOT ASSESSED)$/i.test(status)
    ? 'Allergy assessment not recorded; absence of allergy is not established.'
    : status || 'No allergy items returned.';
}

export function displayClinicalText(value, episodeNumbers = new Map()) {
  let text = clinicalReadingText(value).replace(/\b\d{4}-\d{2}-\d{2}\b/g, (date) => shortDate(date))
    .replace(/\bstartDate\b/g, 'order start').replace(/\bstopDate\b/g, 'order end');
  for (const [id, number] of episodeNumbers) {
    const escaped = String(id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    text = text.replace(new RegExp(`\\b(?:visit|episode)\\s+${escaped}(?![\\w-])`, 'gi'), `Episode ${number}`);
  }
  return formatUnitExponent(text);
}
