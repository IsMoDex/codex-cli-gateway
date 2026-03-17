import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { env } from "../config/env";
import { getAvailableModels, getAvailableProfiles, getContextWindow } from "../config/models";
import type { AuthStatus, ExecSettings, JsonValue, RecentMessage, RuntimeStatus, TokenEstimate } from "../types";
import { syncCodexAuth } from "../utils/codexAuth";
import { toTomlLiteral } from "../utils/json";
import { clampNumber, nowIso } from "../utils/time";
import { buildPrompt } from "./promptBuilder";
import { RequestLock } from "./requestLock";

export interface UploadedImage {
  filePath: string;
  originalName: string;
  mimeType: string;
}

export class RuntimeError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: JsonValue;

  constructor(options: { code: string; message: string; status?: number; details?: JsonValue }) {
    super(options.message);
    this.code = options.code;
    this.status = options.status ?? 500;
    this.details = options.details;
  }
}

function estimateTokens(text: string) {
  return Math.max(1, Math.ceil(text.trim().length / 4));
}

function parseJsonLines(value: string) {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line) as JsonValue;
      } catch {
        return line;
      }
    });
}

function parseJwtExpiry(token: string) {
  const parts = token.split(".");
  if (parts.length !== 3) return null;

  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as { exp?: number };
    return payload.exp ? new Date(payload.exp * 1_000).toISOString() : null;
  } catch {
    return null;
  }
}

function parseJson<T>(value: string): T | null {
  try {
    return JSON.parse(value) as T;
  } catch {
    return null;
  }
}

function getAuthPayloadSignature(payload: {
  auth_mode?: string;
  tokens?: {
    access_token?: string;
    refresh_token?: string;
  };
} | null) {
  return JSON.stringify({
    authMode: payload?.auth_mode ?? null,
    accessToken: payload?.tokens?.access_token ?? null,
    refreshToken: payload?.tokens?.refresh_token ?? null
  });
}

function getValidationFailureMessage(payload: unknown, status: number) {
  if (!payload || typeof payload !== "object") {
    return `Codex validation failed with status ${status}.`;
  }

  const candidate = payload as {
    message?: unknown;
    error?: unknown;
    detail?: unknown;
  };

  if (typeof candidate.message === "string" && candidate.message.trim()) {
    return candidate.message.trim();
  }

  if (typeof candidate.error === "string" && candidate.error.trim()) {
    return candidate.error.trim();
  }

  if (typeof candidate.detail === "string" && candidate.detail.trim()) {
    return candidate.detail.trim();
  }

  if (candidate.detail && typeof candidate.detail === "object") {
    const detail = candidate.detail as { code?: unknown; message?: unknown };
    if (typeof detail.message === "string" && detail.message.trim()) {
      return detail.message.trim();
    }

    if (typeof detail.code === "string" && detail.code.trim()) {
      return detail.code.trim();
    }
  }

  return `Codex validation failed with status ${status}.`;
}

function isAuthFailureMessage(message: string) {
  const normalized = message.toLowerCase();
  return (
    normalized.includes("401 unauthorized") ||
    normalized.includes("402 payment required") ||
    normalized.includes("authentication token has been invalidated") ||
    normalized.includes("account has been deactivated") ||
    normalized.includes("deactivated_workspace") ||
    normalized.includes("not authenticated")
  );
}

export class CodexRuntime {
  private readonly requestLock = new RequestLock();
  private lastTokenEstimate: TokenEstimate | null = null;
  private readonly authStatusTtlMs = 30_000;
  private authStatusCache: { value: AuthStatus; expiresAt: number } | null = null;
  private authPayloadSignature: string | null = null;
  private codexVersionCache: string | null = null;

  private getCodexBinary() {
    const localEntrypoint = path.join(process.cwd(), "node_modules", "@openai", "codex", "bin", "codex.js");
    if (existsSync(localEntrypoint)) {
      return {
        command: process.execPath,
        args: [localEntrypoint]
      };
    }

    return {
      command: "codex",
      args: [] as string[]
    };
  }

  private async readAuthPayload() {
    const { resolvedAuthPath: authPath } = await syncCodexAuth({
      codexHome: env.codexHome,
      codexGlobalHome: env.codexGlobalHome
    });

    if (!authPath || !existsSync(authPath)) return null;

    const payload = JSON.parse(await readFile(authPath, "utf8")) as {
      auth_mode?: string;
      tokens?: {
        access_token?: string;
        refresh_token?: string;
      };
    };

    const signature = getAuthPayloadSignature(payload);
    if (signature !== this.authPayloadSignature) {
      this.authPayloadSignature = signature;
      this.authStatusCache = null;
    }

    return payload;
  }

  private getAuthProviderLabel(authMode: string | undefined, accessToken: string | undefined) {
    if (authMode === "chatgpt") {
      return "ChatGPT login";
    }

    return accessToken ? "OpenAI login" : "Not signed in";
  }

  private cacheAuthStatus(value: AuthStatus, ttlMs = this.authStatusTtlMs) {
    this.authStatusCache = {
      value,
      expiresAt: Date.now() + ttlMs
    };
    return value;
  }

  private async getCodexClientVersion() {
    if (this.codexVersionCache) {
      return this.codexVersionCache;
    }

    try {
      const packageJsonPath = path.join(process.cwd(), "node_modules", "@openai", "codex", "package.json");
      const packageJson = JSON.parse(await readFile(packageJsonPath, "utf8")) as { version?: string };
      this.codexVersionCache = packageJson.version?.trim() || "0.114.0";
    } catch {
      this.codexVersionCache = "0.114.0";
    }

    return this.codexVersionCache;
  }

  private async validateRemoteAuth(
    authPayload: Awaited<ReturnType<CodexRuntime["readAuthPayload"]>>,
    force = false
  ): Promise<AuthStatus> {
    const accessToken = authPayload?.tokens?.access_token;
    const expiresAt = accessToken ? parseJwtExpiry(accessToken) : null;
    const providerLabel = this.getAuthProviderLabel(authPayload?.auth_mode, accessToken);

    if (!accessToken) {
      return this.cacheAuthStatus({
        authenticated: false,
        expiresAt: null,
        providerLabel
      });
    }

    if (!force && this.authStatusCache && this.authStatusCache.expiresAt > Date.now()) {
      return this.authStatusCache.value;
    }

    const clientVersion = await this.getCodexClientVersion();
    const response = await fetch(`https://chatgpt.com/backend-api/codex/models?client_version=${encodeURIComponent(clientVersion)}`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json"
      }
    });

    if (response.ok) {
      return this.cacheAuthStatus({
        authenticated: true,
        expiresAt,
        providerLabel
      });
    }

    const rawText = await response.text();
    const parsedBody = parseJson<unknown>(rawText);
    return this.cacheAuthStatus({
      authenticated: false,
      expiresAt,
      providerLabel: getValidationFailureMessage(parsedBody, response.status)
    });
  }

  private async markAuthFailureFromRuntimeMessage(message: string) {
    if (!isAuthFailureMessage(message)) {
      return;
    }

    const authPayload = await this.readAuthPayload();
    const accessToken = authPayload?.tokens?.access_token;

    this.cacheAuthStatus({
      authenticated: false,
      expiresAt: accessToken ? parseJwtExpiry(accessToken) : null,
      providerLabel: message
    });
  }

  private resolveWorkspacePath(candidate: string | null, label: string) {
    const basePath = path.resolve(candidate ?? env.defaultCwd);

    if (env.allowedRoots.length === 0) {
      return basePath;
    }

    const allowed = env.allowedRoots.some((root) => basePath === root || basePath.startsWith(`${root}${path.sep}`));
    if (!allowed) {
      throw new RuntimeError({
        code: "WORKSPACE_FORBIDDEN",
        status: 400,
        message: `${label} is outside allowed roots.`,
        details: {
          candidate: basePath,
          allowedRoots: env.allowedRoots
        }
      });
    }

    return basePath;
  }

  async getAuthStatus(): Promise<AuthStatus> {
    const authPayload = await this.readAuthPayload();
    return this.validateRemoteAuth(authPayload);
  }

  async getStatus(): Promise<RuntimeStatus> {
    return {
      auth: await this.getAuthStatus(),
      busy: this.requestLock.getActiveRequestId() !== null,
      activeRequestId: this.requestLock.getActiveRequestId(),
      publicUrl: env.publicUrl,
      availableModels: getAvailableModels(),
      availableProfiles: getAvailableProfiles(),
      lastTokenEstimate: this.lastTokenEstimate,
      limits: {
        defaultTimeoutMs: env.requestTimeoutMs,
        maxTimeoutMs: env.requestTimeoutMaxMs,
        maxImages: env.maxImages,
        maxImageBytes: env.maxImageBytes,
        defaultRateLimitPerMinute: env.rateLimitPerMinute
      },
      capabilities: {
        images: true,
        outputSchema: true,
        sessions: true,
        search: true,
        sandbox: ["read-only", "workspace-write", "danger-full-access"],
        dangerousExecutionAvailable: env.allowDangerousExecution,
        statelessExec: true,
        jsonEvents: true,
        progressCursor: true,
        featureFlags: true,
        tokenEstimate: true
      }
    };
  }

  estimate(input: {
    message: string;
    settings: ExecSettings;
    recentMessages?: RecentMessage[];
    metadata?: Record<string, JsonValue>;
    imageCount?: number;
  }) {
    const imageCount = Math.max(0, input.imageCount ?? 0);
    const prompt = buildPrompt({
      message: input.message,
      settings: input.settings,
      recentMessages: input.recentMessages,
      metadata: input.metadata,
      imageNames: Array.from({ length: imageCount }, (_value, index) => `image-${index + 1}`)
    });
    const promptTokens = estimateTokens(prompt) + imageCount * 300;
    const completionTokens = 0;
    const contextWindow = getContextWindow(input.settings.model);
    const totalTokens = promptTokens + completionTokens;

    return {
      prompt,
      tokenEstimate: {
        promptTokens,
        completionTokens,
        totalTokens,
        contextWindow,
        contextUsedPercent: Number(((totalTokens / contextWindow) * 100).toFixed(1)),
        remainingTokens: Math.max(0, contextWindow - totalTokens),
        durationMs: 0,
        imageCount,
        estimated: true,
        generatedAt: nowIso()
      } satisfies TokenEstimate
    };
  }

  async execute(input: {
    requestId: string;
    message: string;
    settings: ExecSettings;
    recentMessages?: RecentMessage[];
    metadata?: Record<string, JsonValue>;
    images: UploadedImage[];
  }) {
    const release = this.requestLock.acquire(input.requestId);
    if (!release) {
      throw new RuntimeError({
        code: "RUNTIME_BUSY",
        status: 409,
        message: "Codex is already handling another request."
      });
    }

    const tempFiles: string[] = [];

    try {
      const auth = await this.getAuthStatus();
      if (!auth.authenticated) {
        throw new RuntimeError({
          code: "AUTH_REQUIRED",
          status: 503,
          message: "Codex CLI is not authenticated on the server. Run npm run codex:login first."
        });
      }

      if (input.settings.dangerouslyBypassApprovalsAndSandbox && !env.allowDangerousExecution) {
        throw new RuntimeError({
          code: "DANGEROUS_EXECUTION_DISABLED",
          status: 403,
          message: "Dangerous execution is disabled by server policy."
        });
      }

      const workspace = this.resolveWorkspacePath(input.settings.cwd, "cwd");
      const addDirs = input.settings.addDirs.map((item) => this.resolveWorkspacePath(item, "addDirs"));
      const prompt = buildPrompt({
        message: input.message,
        settings: input.settings,
        recentMessages: input.recentMessages,
        metadata: input.metadata,
        imageNames: input.images.map((image) => image.originalName)
      });

      const lastMessagePath = path.join(os.tmpdir(), `codex-gateway-last-message-${randomUUID()}.txt`);
      tempFiles.push(lastMessagePath);

      let schemaPath: string | null = null;
      if (input.settings.responseSchema) {
        schemaPath = path.join(os.tmpdir(), `codex-gateway-schema-${randomUUID()}.json`);
        tempFiles.push(schemaPath);
        await mkdir(path.dirname(schemaPath), { recursive: true });
        await writeFile(schemaPath, `${JSON.stringify(input.settings.responseSchema, null, 2)}\n`, "utf8");
      }

      const { command, args: binaryArgs } = this.getCodexBinary();
      const globalArgs = [...binaryArgs];
      if (input.settings.search) globalArgs.push("--search");

      const args = [...globalArgs, "exec", "--output-last-message", lastMessagePath, "--color", "never"];
      if (input.settings.skipGitRepoCheck) args.push("--skip-git-repo-check");
      args.push("-C", workspace);
      addDirs.forEach((dir) => args.push("--add-dir", dir));
      if (input.settings.model) args.push("--model", input.settings.model);
      if (input.settings.profile) args.push("--profile", input.settings.profile);
      if (input.settings.sandbox) args.push("--sandbox", input.settings.sandbox);
      if (input.settings.fullAuto) args.push("--full-auto");
      if (input.settings.ephemeral) args.push("--ephemeral");
      if (schemaPath) args.push("--output-schema", schemaPath);
      if (input.settings.dangerouslyBypassApprovalsAndSandbox) args.push("--dangerously-bypass-approvals-and-sandbox");
      [...new Set(input.settings.enableFeatures)].forEach((feature) => args.push("--enable", feature));
      [...new Set(input.settings.disableFeatures)].forEach((feature) => args.push("--disable", feature));
      if (input.settings.progressCursor) args.push("--progress-cursor");
      if (input.settings.jsonOutput) args.push("--json");
      input.images.forEach((image) => args.push("--image", image.filePath));
      if (input.settings.reasoningEffort) {
        args.push("-c", `model_reasoning_effort=${toTomlLiteral(input.settings.reasoningEffort)}`);
      }
      Object.entries(input.settings.configOverrides).forEach(([key, value]) => {
        args.push("-c", `${key}=${toTomlLiteral(value)}`);
      });
      args.push("--", prompt);

      const timeoutMs = clampNumber(input.settings.timeoutMs ?? env.requestTimeoutMs, 1_000, env.requestTimeoutMaxMs);
      const startedAt = Date.now();

      const execution = await new Promise<{ rawOutput: string; stdout: string }>((resolve, reject) => {
        const child = spawn(command, args, {
          env: {
            ...process.env,
            CODEX_HOME: env.codexHome
          },
          cwd: workspace
        });

        let stderr = "";
        let stdout = "";
        const timer = setTimeout(() => {
          child.kill("SIGTERM");
          reject(
            new RuntimeError({
              code: "REQUEST_TIMEOUT",
              status: 504,
              message: `Codex request exceeded timeout of ${timeoutMs} ms.`,
              details: {
                timeoutMs
              }
            })
          );
        }, timeoutMs);

        child.stdout.on("data", (chunk) => {
          stdout += chunk.toString("utf8");
        });

        child.stderr.on("data", (chunk) => {
          stderr += chunk.toString("utf8");
        });

        child.on("error", (error) => {
          clearTimeout(timer);
          reject(
            new RuntimeError({
              code: "CLI_LAUNCH_FAILED",
              status: 500,
              message: error.message
            })
          );
        });

        child.on("close", async (code) => {
          clearTimeout(timer);

          if (code !== 0) {
            const failureMessage = stderr.trim() || stdout.trim() || `Codex exited with code ${code}.`;
            await this.markAuthFailureFromRuntimeMessage(failureMessage);
            reject(
              new RuntimeError({
                code: "CLI_EXEC_FAILED",
                status: 502,
                message: failureMessage,
                details: {
                  exitCode: code
                }
              })
            );
            return;
          }

          try {
            const finalMessage = (await readFile(lastMessagePath, "utf8")).trim() || (input.settings.jsonOutput ? "" : stdout.trim());
            resolve({
              rawOutput: finalMessage,
              stdout
            });
          } catch {
            reject(
              new RuntimeError({
                code: "CLI_OUTPUT_MISSING",
                status: 502,
                message: "Codex finished but no final message was captured."
              })
            );
          }
        });
      });

      const rawOutput = execution.rawOutput;
      const jsonEvents = input.settings.jsonOutput ? parseJsonLines(execution.stdout) : null;

      let structuredOutput: JsonValue | null = null;
      try {
        structuredOutput = JSON.parse(rawOutput) as JsonValue;
      } catch {
        structuredOutput = null;
      }

      const durationMs = Date.now() - startedAt;
      const promptTokens = estimateTokens(prompt) + input.images.length * 300;
      const completionTokens = estimateTokens(rawOutput);
      const contextWindow = getContextWindow(input.settings.model);
      const totalTokens = promptTokens + completionTokens;
      const contextUsedPercent = Number(((totalTokens / contextWindow) * 100).toFixed(1));
      const tokenEstimate: TokenEstimate = {
        promptTokens,
        completionTokens,
        totalTokens,
        contextWindow,
        contextUsedPercent,
        remainingTokens: Math.max(0, contextWindow - totalTokens),
        durationMs,
        imageCount: input.images.length,
        estimated: true,
        generatedAt: nowIso()
      };

      this.lastTokenEstimate = tokenEstimate;

      return {
        rawOutput,
        structuredOutput,
        jsonEvents,
        tokenEstimate
      };
    } finally {
      release();
      await Promise.all(tempFiles.map((filePath) => rm(filePath, { force: true }).catch(() => undefined)));
    }
  }
}

export const codexRuntime = new CodexRuntime();
