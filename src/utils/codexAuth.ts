import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, stat } from "node:fs/promises";
import path from "node:path";

interface AuthPayload {
  auth_mode?: string;
  tokens?: {
    access_token?: string;
    refresh_token?: string;
  };
}

interface SyncCodexAuthOptions {
  codexHome: string;
  codexGlobalHome: string;
}

interface AuthSignature {
  authMode: string | null;
  accessToken: string | null;
  refreshToken: string | null;
}

export interface SyncCodexAuthResult {
  appAuthPath: string;
  globalAuthPath: string;
  resolvedAuthPath: string | null;
  syncedFromGlobal: boolean;
}

function getAuthPath(homePath: string) {
  return path.join(homePath, "auth.json");
}

async function readAuthSignature(filePath: string) {
  if (!existsSync(filePath)) {
    return null;
  }

  try {
    const payload = JSON.parse(await readFile(filePath, "utf8")) as AuthPayload;
    const signature: AuthSignature = {
      authMode: payload.auth_mode ?? null,
      accessToken: payload.tokens?.access_token ?? null,
      refreshToken: payload.tokens?.refresh_token ?? null
    };
    return JSON.stringify(signature);
  } catch {
    return null;
  }
}

async function readMtimeMs(filePath: string) {
  try {
    return (await stat(filePath)).mtimeMs;
  } catch {
    return null;
  }
}

export async function syncCodexAuth(options: SyncCodexAuthOptions): Promise<SyncCodexAuthResult> {
  const appAuthPath = getAuthPath(options.codexHome);
  const globalAuthPath = getAuthPath(options.codexGlobalHome);

  await mkdir(options.codexHome, { recursive: true });

  const appExists = existsSync(appAuthPath);
  const globalExists = existsSync(globalAuthPath);

  if (!appExists && !globalExists) {
    return {
      appAuthPath,
      globalAuthPath,
      resolvedAuthPath: null,
      syncedFromGlobal: false
    };
  }

  if (!appExists && globalExists) {
    await copyFile(globalAuthPath, appAuthPath);
    return {
      appAuthPath,
      globalAuthPath,
      resolvedAuthPath: appAuthPath,
      syncedFromGlobal: true
    };
  }

  if (!globalExists) {
    return {
      appAuthPath,
      globalAuthPath,
      resolvedAuthPath: appAuthPath,
      syncedFromGlobal: false
    };
  }

  const [appSignature, globalSignature, appMtimeMs, globalMtimeMs] = await Promise.all([
    readAuthSignature(appAuthPath),
    readAuthSignature(globalAuthPath),
    readMtimeMs(appAuthPath),
    readMtimeMs(globalAuthPath)
  ]);

  if (!appSignature && globalSignature) {
    await copyFile(globalAuthPath, appAuthPath);
    return {
      appAuthPath,
      globalAuthPath,
      resolvedAuthPath: appAuthPath,
      syncedFromGlobal: true
    };
  }

  if (!globalSignature) {
    return {
      appAuthPath,
      globalAuthPath,
      resolvedAuthPath: appAuthPath,
      syncedFromGlobal: false
    };
  }

  const globalIsNewer = (globalMtimeMs ?? 0) > (appMtimeMs ?? 0);
  if (globalIsNewer && appSignature !== globalSignature) {
    await copyFile(globalAuthPath, appAuthPath);
    return {
      appAuthPath,
      globalAuthPath,
      resolvedAuthPath: appAuthPath,
      syncedFromGlobal: true
    };
  }

  return {
    appAuthPath,
    globalAuthPath,
    resolvedAuthPath: appAuthPath,
    syncedFromGlobal: false
  };
}
