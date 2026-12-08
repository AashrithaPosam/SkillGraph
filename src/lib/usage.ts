/** Token accounting and cost, from the usage numbers DeepSeek returns. */
import type { Usage } from './types';

/** deepseek-flash list prices, USD per 1M tokens (peak hours; off-peak is half). */
export const PRICE = { cacheHit: 0.006, cacheMiss: 0.3, output: 1.2 };

export const emptyUsage = (): Usage => ({ prompt: 0, cacheHit: 0, cacheMiss: 0, completion: 0, reasoning: 0, calls: 0 });

export function addUsage(a: Usage | undefined, b: Usage | undefined): Usage {
  const x = a ?? emptyUsage();
  if (!b) return x;
  return {
    prompt: x.prompt + b.prompt,
    cacheHit: x.cacheHit + b.cacheHit,
    cacheMiss: x.cacheMiss + b.cacheMiss,
    completion: x.completion + b.completion,
    reasoning: x.reasoning + b.reasoning,
    calls: x.calls + b.calls,
  };
}

export function costOf(u: Usage | undefined): number {
  if (!u) return 0;
  return (u.cacheHit * PRICE.cacheHit + u.cacheMiss * PRICE.cacheMiss + u.completion * PRICE.output) / 1_000_000;
}

export function cacheRate(u: Usage | undefined): number {
  return u && u.prompt ? u.cacheHit / u.prompt : 0;
}

export function fmtNum(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${(n / 1000).toFixed(1)}k`;
  return Math.round(n).toLocaleString('en-US');
}

export function fmtCost(usd: number) {
  return usd < 0.01 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(2)}`;
}

export function fmtDuration(ms: number) {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

export function fmtDay(ms: number) {
  return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}
