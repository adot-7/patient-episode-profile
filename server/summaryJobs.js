import { randomUUID } from 'node:crypto';

export function createSummaryJobs({ concurrency = 1 } = {}) {
  const jobs = new Map();
  const queue = [];
  let active = 0;
  const prune = () => {
    for (const [id, job] of jobs) if (job.finishedAt && Date.now() - job.finishedAt > 600000) jobs.delete(id);
  };
  const pump = () => {
    if (active >= concurrency || !queue.length) return;
    active += 1;
    const { job, task } = queue.shift();
    job.status = 'running';
    queueMicrotask(pump);
    Promise.resolve().then(() => task((progress) => {
      if (job.canceled) throw Object.assign(new Error('Summary preparation canceled.'), { name: 'AbortError' });
      job.progress = progress;
    })).then((result) => {
      if (job.canceled) return;
      job.result = result;
      job.status = 'completed';
      job.progress = { stage: 'completed', completed: 1, total: 1 };
    }).catch((error) => {
      if (job.canceled) return;
      job.status = 'failed';
      job.error = error.message || 'Summary preparation failed.';
    }).finally(() => { job.finishedAt = Date.now(); active -= 1; pump(); });
  };
  return {
    start(key, task) {
      prune();
      const existing = [...jobs.values()].find((job) => job.key === key && !job.finishedAt);
      if (existing) return { jobId: existing.id, status: existing.status, progress: existing.progress };
      if (queue.length >= 8) throw Object.assign(new Error('Summary preparation queue is full; try again shortly.'), { status: 503 });
      while (jobs.size >= 16) {
        const completed = [...jobs.values()].find((job) => job.finishedAt);
        if (!completed) break;
        jobs.delete(completed.id);
      }
      const job = { id: randomUUID(), key, status: 'queued', progress: { stage: 'queued', completed: 0, total: 1 } };
      jobs.set(job.id, job);
      queue.push({ job, task });
      queueMicrotask(pump);
      return { jobId: job.id, status: job.status, progress: job.progress };
    },
    get(id) {
      prune();
      const job = jobs.get(id);
      return job ? { jobId: job.id, status: job.status, progress: job.progress, ...(job.result ? { result: job.result } : {}), ...(job.error ? { error: job.error } : {}) } : null;
    },
    cancel(id) {
      const job = jobs.get(id);
      if (!job || job.finishedAt) return false;
      job.canceled = true;
      job.status = 'canceled';
      job.finishedAt = Date.now();
      job.progress = { stage: 'canceled', completed: 0, total: 1 };
      const queued = queue.findIndex((entry) => entry.job === job);
      if (queued >= 0) queue.splice(queued, 1);
      return true;
    },
  };
}
