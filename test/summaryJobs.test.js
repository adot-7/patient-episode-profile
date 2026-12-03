import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSummaryJobs } from '../server/summaryJobs.js';

test('background jobs deduplicate in-flight work, serialize preparation, expose progress, and surface failures', async () => {
  const jobs = createSummaryJobs();
  let release;
  let started = 0;
  const gate = new Promise((resolve) => { release = resolve; });
  const first = jobs.start('same-patient', async (progress) => {
    started += 1;
    progress({ stage: 'retrieving-notes', completed: 17, total: 219 });
    await gate;
    return { summary: 'Recorded source facts.' };
  });
  const duplicate = jobs.start('same-patient', () => { throw new Error('Duplicate must not run'); });
  const queued = jobs.start('other-patient', async () => { started += 1; throw new Error('Source service unavailable.'); });
  assert.equal(duplicate.jobId, first.jobId);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(started, 1);
  assert.deepEqual(jobs.get(first.jobId).progress, { stage: 'retrieving-notes', completed: 17, total: 219 });
  assert.equal(jobs.get(queued.jobId).status, 'queued');
  release();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(started, 2);
  assert.equal(jobs.get(first.jobId).status, 'completed');
  assert.equal(jobs.get(queued.jobId).status, 'failed');
  assert.equal(jobs.get(queued.jobId).error, 'Source service unavailable.');
  assert.equal(jobs.get(first.jobId).key, undefined);
});

test('canceling a job prevents further stages and removes queued work', async () => {
  const jobs = createSummaryJobs();
  let release;
  let laterStages = 0;
  const gate = new Promise((resolve) => { release = resolve; });
  const running = jobs.start('running', async (progress) => { await gate; progress({ stage: 'extracting-note-evidence' }); laterStages += 1; });
  const queued = jobs.start('queued', async () => { laterStages += 1; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(jobs.cancel(running.jobId), true);
  assert.equal(jobs.cancel(queued.jobId), true);
  release();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(laterStages, 0);
  assert.equal(jobs.get(running.jobId).status, 'canceled');
  assert.equal(jobs.get(queued.jobId).status, 'canceled');
});
