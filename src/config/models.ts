import { existsSync, readFileSync } from "node:fs";
import { parse as parseToml } from "smol-toml";
import { env } from "./env";
import type { ModelSummary } from "../types";

interface CachedModelMetadata {
  slug?: string;
  context_window?: number;
  effective_context_window_percent?: number;
}

const FALLBACK_MODELS: ModelSummary[] = [
  {
    modelID: "gpt-5.4",
    label: "GPT-5.4",
    estimatedContextWindow: 258_400,
    source: "fallback"
  },
  {
    modelID: "gpt-5.2-codex",
    label: "GPT-5.2 Codex",
    estimatedContextWindow: 200_000,
    source: "fallback"
  },
  {
    modelID: "gpt-5.2",
    label: "GPT-5.2",
    estimatedContextWindow: 200_000,
    source: "fallback"
  }
];

function getModelsCachePath() {
  const appCache = `${env.codexHome}/models_cache.json`;
  if (existsSync(appCache)) return appCache;

  const globalCache = `${env.codexGlobalHome}/models_cache.json`;
  return existsSync(globalCache) ? globalCache : null;
}

function readCachedModels() {
  const cachePath = getModelsCachePath();
  if (!cachePath) return new Map<string, CachedModelMetadata>();

  try {
    const raw = JSON.parse(readFileSync(cachePath, "utf8")) as { models?: CachedModelMetadata[] };
    return new Map((raw.models ?? []).map((item) => [item.slug ?? "", item]));
  } catch {
    return new Map<string, CachedModelMetadata>();
  }
}

function toContextWindow(base: ModelSummary, cached: CachedModelMetadata | undefined): ModelSummary {
  const rawWindow = Number(cached?.context_window ?? 0);
  const effectivePercent = Number(cached?.effective_context_window_percent ?? 0);

  if (rawWindow > 0 && effectivePercent > 0) {
    return {
      ...base,
      estimatedContextWindow: Math.round(rawWindow * (effectivePercent / 100)),
      source: "cache"
    };
  }

  return base;
}

export function getAvailableModels() {
  const cachedModels = readCachedModels();
  return FALLBACK_MODELS.map((model) => toContextWindow(model, cachedModels.get(model.modelID)));
}

export function getContextWindow(modelID: string | null) {
  if (!modelID) return FALLBACK_MODELS[0].estimatedContextWindow;
  return getAvailableModels().find((item) => item.modelID === modelID)?.estimatedContextWindow ?? FALLBACK_MODELS[0].estimatedContextWindow;
}

export function getAvailableProfiles() {
  if (!existsSync(env.codexConfigPath)) return [];

  try {
    const raw = parseToml(readFileSync(env.codexConfigPath, "utf8")) as { profiles?: Record<string, unknown> };
    return Object.keys(raw.profiles ?? {}).sort((left, right) => left.localeCompare(right));
  } catch {
    return [];
  }
}
