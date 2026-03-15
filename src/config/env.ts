import os from "node:os";
import path from "node:path";
import { config as loadEnv } from "dotenv";

loadEnv({ quiet: true });

function parseIntEnv(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseBoolEnv(value: string | undefined, fallback: boolean) {
  if (value === undefined) return fallback;
  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

function splitList(value: string | undefined) {
  return (value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

const cwd = process.cwd();
const codexHome = process.env.CODEX_HOME?.trim() || path.join(cwd, ".codex-home");

export const env = {
  host: process.env.HOST?.trim() || "0.0.0.0",
  port: parseIntEnv(process.env.PORT, 3090),
  corsOrigins: splitList(process.env.CORS_ORIGINS),
  publicUrl: process.env.SERVER_PUBLIC_URL?.trim() || null,
  codexHome,
  codexConfigPath: process.env.CODEX_CONFIG_PATH?.trim() || path.join(codexHome, "config.toml"),
  codexGlobalHome: path.join(os.homedir(), ".codex"),
  defaultCwd: process.env.CODEX_DEFAULT_CWD?.trim() || cwd,
  allowedRoots: splitList(process.env.CODEX_ALLOWED_ROOTS).map((item) => path.resolve(item)),
  requestTimeoutMs: parseIntEnv(process.env.REQUEST_TIMEOUT_MS, 180_000),
  requestTimeoutMaxMs: parseIntEnv(process.env.REQUEST_TIMEOUT_MAX_MS, 300_000),
  maxImages: parseIntEnv(process.env.MAX_IMAGES, 4),
  maxImageBytes: parseIntEnv(process.env.MAX_IMAGE_BYTES, 15 * 1024 * 1024),
  rateLimitPerMinute: parseIntEnv(process.env.RATE_LIMIT_PER_MINUTE, 20),
  allowDangerousExecution: parseBoolEnv(process.env.ALLOW_DANGEROUS_EXECUTION, false),
  tokenStoreFile: path.resolve(process.env.TOKEN_STORE_FILE?.trim() || path.join(cwd, "storage", "data", "tokens.json")),
  sessionStoreFile: path.resolve(process.env.SESSION_STORE_FILE?.trim() || path.join(cwd, "storage", "data", "sessions.json")),
  uploadDir: path.resolve(process.env.UPLOAD_DIR?.trim() || path.join(cwd, "storage", "uploads"))
};

export function isCorsAllowed(origin: string | undefined) {
  if (!origin) return true;
  if (env.corsOrigins.length === 0) return true;
  if (env.corsOrigins.includes("*")) return true;
  return env.corsOrigins.includes(origin);
}
