import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { loadServerEnvironment } from '../server/environment.js';
import { createLlmFromEnv } from '../server/llm.js';
import { buildProfile } from '../server/profile.js';

loadServerEnvironment();
const path = process.argv[2] ? resolve(process.argv[2]) : new URL('../test/fixtures/pat200005.record.json', import.meta.url);
try {
  const record = JSON.parse(await readFile(path, 'utf8'));
  const profile = await buildProfile(record, { llm: createLlmFromEnv(),
    onProgress: (progress) => process.stderr.write(`${JSON.stringify(progress)}\n`) });
  console.log(JSON.stringify({ ai: profile.ai, findings: profile.findings, links: profile.links,
    narrative: profile.narrative, coverage: profile.coverage }, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
