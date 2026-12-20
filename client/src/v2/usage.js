export function compactNumber(value = 0) {
  const number = Math.max(0, Number(value) || 0);
  return number >= 1e6 ? `${Number((number / 1e6).toFixed(1))}m` : number >= 1000 ? `${Number((number / 1000).toFixed(1))}k` : String(number);
}
export function profileUsage(usage) {
  return usage ? `${usage.calls ?? 0} AI calls · ${compactNumber(usage.inputTokens)} input / ${compactNumber(usage.outputTokens)} output tokens` : '';
}
export function dailyUsage(usage, model) {
  const models = usage?.models || [];
  const selected = models.find((item) => item.model === model) || models[0];
  return selected ? `Today: ${selected.today?.requests ?? 0} requests on ${selected.model}${selected.limits?.rpd != null ? ` of ${selected.limits.rpd}` : ''}` : '';
}
export function cooldownSeconds(until, now = Date.now()) {
  const time = typeof until === 'number' ? until : Date.parse(until);
  return Number.isFinite(time) ? Math.max(0, Math.ceil((time - now) / 1000)) : 0;
}
