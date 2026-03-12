import { nanoid } from "nanoid";
import { env } from "../config/env";
import type { ExecSettings, SessionRecord } from "../types";
import { readJsonFile, writeJsonFile } from "../utils/fs";
import { addDurationToIso, isExpired, nowIso, parseDurationToMs } from "../utils/time";
import { JsonStore } from "./jsonStore";

interface SessionStorePayload {
  sessions: SessionRecord[];
}

const DEFAULT_SETTINGS: ExecSettings = {
  systemPrompt: null,
  model: null,
  profile: null,
  cwd: null,
  addDirs: [],
  sandbox: "read-only",
  skipGitRepoCheck: true,
  fullAuto: false,
  search: false,
  ephemeral: true,
  reasoningEffort: "medium",
  responseSchema: null,
  configOverrides: {},
  enableFeatures: [],
  disableFeatures: [],
  progressCursor: false,
  jsonOutput: false,
  timeoutMs: null,
  dangerouslyBypassApprovalsAndSandbox: false
};

const DEFAULT_DATA: SessionStorePayload = {
  sessions: []
};

export function normalizeSettings(input: Partial<ExecSettings> | undefined): ExecSettings {
  return {
    ...DEFAULT_SETTINGS,
    ...input,
    addDirs: [...(input?.addDirs ?? DEFAULT_SETTINGS.addDirs)],
    configOverrides: { ...(input?.configOverrides ?? DEFAULT_SETTINGS.configOverrides) },
    enableFeatures: [...(input?.enableFeatures ?? DEFAULT_SETTINGS.enableFeatures)],
    disableFeatures: [...(input?.disableFeatures ?? DEFAULT_SETTINGS.disableFeatures)]
  };
}

export class SessionStore {
  private readonly store = new JsonStore<SessionStorePayload>({
    load: () => readJsonFile(env.sessionStoreFile, DEFAULT_DATA),
    save: (value) => writeJsonFile(env.sessionStoreFile, value)
  });

  private async pruneExpiredInternal() {
    await this.store.mutate((draft) => {
      draft.sessions = draft.sessions.filter((session) => !isExpired(session.expiresAt));
    });
  }

  async list(ownerTokenId: string) {
    await this.pruneExpiredInternal();
    const data = await this.store.read();
    return data.sessions.filter((session) => session.ownerTokenId === ownerTokenId);
  }

  async create(ownerTokenId: string, input: { name: string; defaults?: Partial<ExecSettings>; expiresIn?: string | null }) {
    const createdAt = nowIso();
    const session: SessionRecord = {
      id: nanoid(12),
      name: input.name,
      ownerTokenId,
      createdAt,
      updatedAt: createdAt,
      lastUsedAt: null,
      expiresAt: input.expiresIn ? addDurationToIso(parseDurationToMs(input.expiresIn)) : null,
      defaults: normalizeSettings(input.defaults)
    };

    await this.store.mutate((draft) => {
      draft.sessions.push(session);
    });

    return session;
  }

  async getOwned(ownerTokenId: string, sessionId: string) {
    await this.pruneExpiredInternal();
    const data = await this.store.read();
    return data.sessions.find((session) => session.ownerTokenId === ownerTokenId && session.id === sessionId) ?? null;
  }

  async update(ownerTokenId: string, sessionId: string, patch: { name?: string; defaults?: Partial<ExecSettings>; expiresIn?: string | null }) {
    return this.store.mutate((draft) => {
      const found = draft.sessions.find((session) => session.ownerTokenId === ownerTokenId && session.id === sessionId);
      if (!found) throw new Error(`Session ${sessionId} not found.`);

      if (patch.name !== undefined) found.name = patch.name;
      if (patch.defaults !== undefined) found.defaults = normalizeSettings({ ...found.defaults, ...patch.defaults });
      if (patch.expiresIn !== undefined) found.expiresAt = patch.expiresIn ? addDurationToIso(parseDurationToMs(patch.expiresIn)) : null;
      found.updatedAt = nowIso();
      return found;
    });
  }

  async touch(ownerTokenId: string, sessionId: string) {
    return this.store.mutate((draft) => {
      const found = draft.sessions.find((session) => session.ownerTokenId === ownerTokenId && session.id === sessionId);
      if (!found) return null;
      found.lastUsedAt = nowIso();
      found.updatedAt = nowIso();
      return found;
    });
  }

  async remove(ownerTokenId: string, sessionId: string) {
    return this.store.mutate((draft) => {
      const before = draft.sessions.length;
      draft.sessions = draft.sessions.filter((session) => !(session.ownerTokenId === ownerTokenId && session.id === sessionId));
      return draft.sessions.length !== before;
    });
  }
}

export const sessionStore = new SessionStore();
