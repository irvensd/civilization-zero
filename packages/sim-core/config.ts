import { MASSIVE, FOUNDERS, MAX_LIVING, MAX_TICK } from './model.ts';
import type { WorldConfig } from './model.ts';

export function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} must be an object`);
  }
  return value as Record<string, unknown>;
}

export function integer(value: unknown, min: number, max: number, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${label} must be an integer from ${min} to ${max}`);
  }
  return value === 0 ? 0 : value;
}

export const DEFAULT_CONFIG: Readonly<WorldConfig> = Object.freeze({
  socialAfter: 0, populationLimit: 512, seed: 42, size: 128, ruggedness: 50, foodAbundance: 75, waterDensity: 70, replenishment: 100,
});

export function resolveConfig(input: unknown = {}): WorldConfig {
  const settings = object(input, 'config');
  for (const key of Object.keys(settings)) {
    if (key !== 'villagesAfter' && !Object.hasOwn(DEFAULT_CONFIG, key)) throw new Error(`Unknown config field: ${key}`);
  }
  function read(key: keyof WorldConfig, min: number, max: number) {
    return integer(Object.hasOwn(settings, key) ? settings[key] : DEFAULT_CONFIG[key], min, max, key);
  }
  const size = read('size', 128, MASSIVE);
  if (size !== 128 && size !== 256 && size !== 512 && size!==MASSIVE) throw new Error('Unsupported world size');
  return {
    ...(Object.hasOwn(settings,'villagesAfter') ? { villagesAfter:integer(settings.villagesAfter,0,MAX_TICK,'villagesAfter') } : {}),
    socialAfter: read('socialAfter', 0, MAX_TICK), populationLimit: read('populationLimit', FOUNDERS, MAX_LIVING), seed: read('seed', 0, 0xffffffff), size, ruggedness: read('ruggedness', 0, 100),
    foodAbundance: read('foodAbundance', 0, 100), waterDensity: read('waterDensity', 0, 100),
    replenishment: read('replenishment', 0, 100),
  };
}
