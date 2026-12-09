import assert from 'node:assert/strict';
import { test } from 'node:test';
import { allergyAssessmentText, displayClinicalText } from '../client/src/displayData.js';
import { shortDate, shortTimestamp } from '../client/src/profileData.js';

test('clinical display uses readable dates and episode labels while keeping citation IDs for source access only', () => {
  const numbers = new Map([['1-1', 1], ['2-509013', 5]]);
  const display = displayClinicalText('Inpatient visit 1-1 began 2025-05-25; Episode 2-509013 had stopDate 2026-11-02 [Naa11bb22cc33].', numbers);
  assert.match(display, /Episode 1 began 25 May 2025/);
  assert.match(display, /Episode 5 had order end 2 Nov 2026/);
  assert.doesNotMatch(display, /\[Naa11bb22cc33\]/);
  assert.doesNotMatch(display, /\b1-1\b|2-509013|2025-05-25|stopDate/);
  assert.match(shortTimestamp('2026-03-05 09:30'), /5 Mar 2026.*09:30/);
  assert.equal(shortDate('2026-03-25'), '25 Mar 2026');
});

test('an unassessed allergy status is not displayed as a negative allergy finding', () => {
  assert.equal(allergyAssessmentText('NO_ASSESSMENT'), 'Allergy assessment not recorded; absence of allergy is not established.');
  assert.equal(allergyAssessmentText('No Allergy Assessment'), 'Allergy assessment not recorded; absence of allergy is not established.');
  assert.equal(allergyAssessmentText('Known allergy record'), 'Known allergy record');
});
