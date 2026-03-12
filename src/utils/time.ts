const DURATION_RE = /^(\d+)\s*(ms|s|m|h|d)$/i;

export class ValidationError extends Error {
  readonly code: string;
  readonly details?: Record<string, string | number | boolean | null>;

  constructor(options: { code: string; message: string; details?: Record<string, string | number | boolean | null> }) {
    super(options.message);
    this.code = options.code;
    this.details = options.details;
  }
}

export function nowIso() {
  return new Date().toISOString();
}

export function isExpired(value: string | null) {
  return value !== null && new Date(value).getTime() <= Date.now();
}

export function parseDurationToMs(input: string) {
  const normalized = input.trim();
  const match = DURATION_RE.exec(normalized);
  if (!match) {
    throw new ValidationError({
      code: "INVALID_DURATION",
      message: `Unsupported duration "${input}". Use values like 30m, 12h, 7d.`,
      details: {
        input
      }
    });
  }

  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  const multipliers: Record<string, number> = {
    ms: 1,
    s: 1_000,
    m: 60_000,
    h: 3_600_000,
    d: 86_400_000
  };

  return amount * multipliers[unit];
}

export function addDurationToIso(durationMs: number) {
  return new Date(Date.now() + durationMs).toISOString();
}

export function clampNumber(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}
