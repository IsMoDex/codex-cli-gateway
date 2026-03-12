import type { JsonValue } from "../types";

function isPlainObject(value: JsonValue): value is { [key: string]: JsonValue } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function toTomlLiteral(value: JsonValue): string {
  if (value === null) return '""';
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => toTomlLiteral(item)).join(", ")}]`;
  }
  if (isPlainObject(value)) {
    return `{ ${Object.entries(value)
      .map(([key, item]) => `${key} = ${toTomlLiteral(item)}`)
      .join(", ")} }`;
  }
  return JSON.stringify(value);
}

export function safeJsonParse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
