import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { config as loadEnv } from "dotenv";

loadEnv({ quiet: true });

const cwd = process.cwd();
const codexHome = process.env.CODEX_HOME?.trim() || path.join(cwd, ".codex-home");
const codexGlobalHome = path.join(os.homedir(), ".codex");
const localEntrypoint = path.join(cwd, "node_modules", "@openai", "codex", "bin", "codex.js");

function getCodexBinary() {
  if (existsSync(localEntrypoint)) {
    return {
      command: process.execPath,
      args: [localEntrypoint]
    };
  }

  return {
    command: "codex",
    args: []
  };
}

function getAuthPath(homePath) {
  return path.join(homePath, "auth.json");
}

async function readAuthSignature(filePath) {
  if (!existsSync(filePath)) {
    return null;
  }

  try {
    const payload = JSON.parse(await readFile(filePath, "utf8"));
    return JSON.stringify({
      authMode: payload?.auth_mode ?? null,
      accessToken: payload?.tokens?.access_token ?? null,
      refreshToken: payload?.tokens?.refresh_token ?? null
    });
  } catch {
    return null;
  }
}

async function readMtimeMs(filePath) {
  try {
    return (await stat(filePath)).mtimeMs;
  } catch {
    return null;
  }
}

async function syncAuthFromGlobal() {
  const projectAuthPath = getAuthPath(codexHome);
  const globalAuthPath = getAuthPath(codexGlobalHome);

  await mkdir(codexHome, { recursive: true });

  const projectExists = existsSync(projectAuthPath);
  const globalExists = existsSync(globalAuthPath);

  if (!projectExists && globalExists) {
    await copyFile(globalAuthPath, projectAuthPath);
    return;
  }

  if (!projectExists || !globalExists) {
    return;
  }

  const [projectSignature, globalSignature, projectMtimeMs, globalMtimeMs] = await Promise.all([
    readAuthSignature(projectAuthPath),
    readAuthSignature(globalAuthPath),
    readMtimeMs(projectAuthPath),
    readMtimeMs(globalAuthPath)
  ]);

  if (!globalSignature) {
    return;
  }

  const globalIsNewer = (globalMtimeMs ?? 0) > (projectMtimeMs ?? 0);
  if (!projectSignature || (globalIsNewer && projectSignature !== globalSignature)) {
    await copyFile(globalAuthPath, projectAuthPath);
  }
}

function getCommandArgs(action) {
  switch (action) {
    case "login":
      return ["login"];
    case "login-device":
      return ["login", "--device-auth"];
    case "status":
      return ["login", "status"];
    case "doctor":
      return [
        "exec",
        "--skip-git-repo-check",
        "--sandbox",
        "read-only",
        "--model",
        "gpt-5.4",
        "-c",
        'model_reasoning_effort="medium"',
        "Reply with exactly READY."
      ];
    default:
      return null;
  }
}

async function main() {
  const action = process.argv[2] ?? "";
  const commandArgs = getCommandArgs(action);

  if (!commandArgs) {
    console.error("Usage: node scripts/codex.mjs <login|login-device|status|doctor>");
    process.exit(1);
  }

  await syncAuthFromGlobal();
  const { command, args } = getCodexBinary();

  const child = spawn(command, [...args, ...commandArgs], {
    stdio: "inherit",
    env: {
      ...process.env,
      CODEX_HOME: codexHome
    }
  });

  child.on("error", (error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });

  child.on("close", async (code) => {
    if (code === 0) {
      await syncAuthFromGlobal();
    }

    process.exit(code ?? 1);
  });
}

void main();
