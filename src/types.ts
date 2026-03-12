export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

export type SandboxMode = "read-only" | "workspace-write" | "danger-full-access";
export type Scope = "*" | "exec:write" | "sessions:read" | "sessions:write" | "runtime:read" | "token:self";

export interface ModelSummary {
  modelID: string;
  label: string;
  estimatedContextWindow: number;
  source: "fallback" | "cache";
}

export interface TokenEstimate {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  contextWindow: number;
  contextUsedPercent: number;
  remainingTokens: number;
  durationMs: number;
  imageCount: number;
  estimated: true;
  generatedAt: string;
}

export interface AuthStatus {
  authenticated: boolean;
  expiresAt: string | null;
  providerLabel: string;
}

export interface RuntimeStatus {
  auth: AuthStatus;
  busy: boolean;
  activeRequestId: string | null;
  publicUrl: string | null;
  availableModels: ModelSummary[];
  availableProfiles: string[];
  lastTokenEstimate: TokenEstimate | null;
  limits: {
    defaultTimeoutMs: number;
    maxTimeoutMs: number;
    maxImages: number;
    maxImageBytes: number;
    defaultRateLimitPerMinute: number;
  };
  capabilities: {
    images: boolean;
    outputSchema: boolean;
    sessions: boolean;
    search: boolean;
    sandbox: SandboxMode[];
    dangerousExecutionAvailable: boolean;
    statelessExec: boolean;
    jsonEvents: boolean;
    progressCursor: boolean;
    featureFlags: boolean;
    tokenEstimate: boolean;
  };
}

export interface RecentMessage {
  role: "user" | "assistant" | "system";
  content: string;
  createdAt?: string | null;
  attachmentNames?: string[];
}

export interface ExecSettings {
  systemPrompt: string | null;
  model: string | null;
  profile: string | null;
  cwd: string | null;
  addDirs: string[];
  sandbox: SandboxMode;
  skipGitRepoCheck: boolean;
  fullAuto: boolean;
  search: boolean;
  ephemeral: boolean;
  reasoningEffort: "minimal" | "low" | "medium" | "high" | null;
  responseSchema: JsonValue | null;
  configOverrides: Record<string, JsonValue>;
  enableFeatures: string[];
  disableFeatures: string[];
  progressCursor: boolean;
  jsonOutput: boolean;
  timeoutMs: number | null;
  dangerouslyBypassApprovalsAndSandbox: boolean;
}

export interface SessionRecord {
  id: string;
  name: string;
  ownerTokenId: string;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  defaults: ExecSettings;
}

export interface ApiTokenRecord {
  id: string;
  name: string;
  note: string | null;
  prefix: string;
  salt: string;
  secretHash: string;
  scopes: Scope[];
  createdAt: string;
  updatedAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  disabledAt: string | null;
  rateLimitPerMinute: number | null;
}

export interface AuthenticatedToken {
  id: string;
  name: string;
  scopes: Scope[];
  expiresAt: string | null;
  lastUsedAt: string | null;
  rateLimitPerMinute: number | null;
}

export interface ExecRequestPayload {
  message: string;
  settings?: Partial<ExecSettings>;
  recentMessages?: RecentMessage[];
  metadata?: Record<string, JsonValue>;
}

export interface ExecResponsePayload {
  requestId: string;
  sessionId: string | null;
  rawOutput: string;
  structuredOutput: JsonValue | null;
  jsonEvents: JsonValue[] | null;
  tokenEstimate: TokenEstimate;
  runtime: Pick<RuntimeStatus, "busy" | "auth" | "lastTokenEstimate">;
}
