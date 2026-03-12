import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { nanoid } from "nanoid";
import { env } from "../config/env";
import type { ApiTokenRecord, AuthenticatedToken, Scope } from "../types";
import { readJsonFile, writeJsonFile } from "../utils/fs";
import { addDurationToIso, isExpired, nowIso, parseDurationToMs } from "../utils/time";
import { JsonStore } from "./jsonStore";

interface TokenStorePayload {
  tokens: ApiTokenRecord[];
}

const DEFAULT_DATA: TokenStorePayload = {
  tokens: []
};

function hashSecret(secret: string, salt: string) {
  return scryptSync(secret, salt, 64).toString("hex");
}

function formatToken(id: string, secret: string) {
  return `cgw_${id}.${secret}`;
}

export class TokenStore {
  private readonly store = new JsonStore<TokenStorePayload>({
    load: () => readJsonFile(env.tokenStoreFile, DEFAULT_DATA),
    save: (value) => writeJsonFile(env.tokenStoreFile, value)
  });

  async issue(input: { name: string; note?: string; scopes?: Scope[]; expiresIn?: string | null; rateLimitPerMinute?: number | null }) {
    const id = nanoid(12);
    const secret = randomBytes(24).toString("base64url");
    const salt = randomBytes(16).toString("hex");
    const createdAt = nowIso();
    const expiresAt = input.expiresIn ? addDurationToIso(parseDurationToMs(input.expiresIn)) : null;
    const record: ApiTokenRecord = {
      id,
      name: input.name,
      note: input.note?.trim() || null,
      prefix: secret.slice(0, 8),
      salt,
      secretHash: hashSecret(secret, salt),
      scopes: input.scopes && input.scopes.length > 0 ? input.scopes : ["*"],
      createdAt,
      updatedAt: createdAt,
      expiresAt,
      lastUsedAt: null,
      disabledAt: null,
      rateLimitPerMinute: input.rateLimitPerMinute ?? null
    };

    await this.store.mutate((draft) => {
      draft.tokens.push(record);
    });

    return {
      token: formatToken(id, secret),
      record
    };
  }

  async list() {
    const data = await this.store.read();
    return data.tokens.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  async get(id: string) {
    const data = await this.store.read();
    return data.tokens.find((token) => token.id === id) ?? null;
  }

  async edit(id: string, patch: { name?: string; note?: string | null; scopes?: Scope[]; expiresIn?: string | null; disable?: boolean | null; rateLimitPerMinute?: number | null }) {
    return this.store.mutate((draft) => {
      const found = draft.tokens.find((token) => token.id === id);
      if (!found) throw new Error(`Token ${id} not found.`);

      if (patch.name !== undefined) found.name = patch.name;
      if (patch.note !== undefined) found.note = patch.note;
      if (patch.scopes !== undefined && patch.scopes.length > 0) found.scopes = patch.scopes;
      if (patch.expiresIn !== undefined) found.expiresAt = patch.expiresIn ? addDurationToIso(parseDurationToMs(patch.expiresIn)) : null;
      if (patch.disable === true) found.disabledAt = nowIso();
      if (patch.disable === false) found.disabledAt = null;
      if (patch.rateLimitPerMinute !== undefined) found.rateLimitPerMinute = patch.rateLimitPerMinute;
      found.updatedAt = nowIso();
      return found;
    });
  }

  async revoke(id: string) {
    return this.edit(id, { disable: true });
  }

  async pruneExpired() {
    return this.store.mutate((draft) => {
      const before = draft.tokens.length;
      draft.tokens = draft.tokens.filter((token) => !(token.disabledAt && isExpired(token.expiresAt)));
      return before - draft.tokens.length;
    });
  }

  async authenticate(rawToken: string): Promise<AuthenticatedToken | null> {
    const match = /^cgw_([^.]+)\.(.+)$/.exec(rawToken.trim());
    if (!match) return null;

    const [, id, secret] = match;
    const data = await this.store.read();
    const record = data.tokens.find((token) => token.id === id);
    if (!record) return null;
    if (record.disabledAt || isExpired(record.expiresAt)) return null;

    const hashedSecret = hashSecret(secret, record.salt);
    const left = Buffer.from(hashedSecret, "hex");
    const right = Buffer.from(record.secretHash, "hex");
    if (left.length !== right.length || !timingSafeEqual(left, right)) return null;

    await this.store.mutate((draft) => {
      const current = draft.tokens.find((token) => token.id === id);
      if (current) {
        current.lastUsedAt = nowIso();
        current.updatedAt = nowIso();
      }
    });

    return {
      id: record.id,
      name: record.name,
      scopes: record.scopes,
      expiresAt: record.expiresAt,
      lastUsedAt: nowIso(),
      rateLimitPerMinute: record.rateLimitPerMinute
    };
  }
}

export const tokenStore = new TokenStore();
