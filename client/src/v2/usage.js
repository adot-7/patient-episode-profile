import { prettifyModelId } from './format.js';

export function compactNumber(value = 0) {
  const number = Math.max(0, Number(value) || 0);
  return number >= 1e6 ? `${Number((number / 1e6).toFixed(1))}m` : number >= 1000 ? `${Number((number / 1000).toFixed(1))}k` : String(number);
}
export function profileUsage(usage) {
  if (!usage) return '';
  if (!usage.calls) return 'Reused cached AI results (no new AI calls)';
  return `${usage.calls} AI ${usage.calls === 1 ? 'call' : 'calls'} · ${compactNumber(usage.inputTokens)} input / ${compactNumber(usage.outputTokens)} output tokens`;
}
export function dailyUsage(usage, model) {
  const used = (usage?.models || []).filter((item) => item.today?.requests || item.model === model);
  if (!used.length) return '';
  const parts = used.map((item) => `${prettifyModelId(item.model)} ${item.today?.requests ?? 0}${item.limits?.rpd != null ? `/${item.limits.rpd}` : ''}`);
  return `Today: ${parts.join(', ')} requests`;
}
export function cooldownSeconds(until, now = Date.now()) {
  const time = typeof until === 'number' ? until : Date.parse(until);
  return Number.isFinite(time) ? Math.max(0, Math.ceil((time - now) / 1000)) : 0;
}
