import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import process from "node:process";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { env } from "../config/env";

const serviceName = process.env.GATEWAY_SYSTEMD_SERVICE?.trim() || "codex-cli-gateway";
const codexEntrypoint = fileURLToPath(new URL("../../node_modules/@openai/codex/bin/codex.js", import.meta.url));
const tokensEntrypoint = fileURLToPath(new URL("./tokens.js", import.meta.url));

type Action =
  | "menu"
  | "login"
  | "login-device"
  | "status"
  | "doctor"
  | "service-status"
  | "service-start"
  | "service-stop"
  | "service-restart"
  | "token-list"
  | "help";

function printHelp() {
  console.log(`Codex CLI gateway admin helper

Usage:
  npm run admin
  npm run auth
  npm run auth:device
  npm run status
  npm run doctor
  npm run service:status
  npm run service:restart
  npm run admin -- <command>

Commands:
  menu              Open interactive console menu
  login             Log in to Codex using the project CODEX_HOME
  login-device      Log in using device auth
  status            Show Codex auth status
  doctor            Run Codex doctor against the project CODEX_HOME
  service-status    Show systemd service status
  service-start     Start systemd service
  service-stop      Stop systemd service
  service-restart   Restart systemd service
  token-list        List issued gateway API tokens
  help              Show this help
`);
}

function runCommand(command: string, args: string[], extraEnv?: NodeJS.ProcessEnv) {
  return new Promise<number>((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: "inherit",
      env: {
        ...process.env,
        ...extraEnv
      }
    });

    child.on("error", reject);
    child.on("close", (code) => resolve(code ?? 1));
  });
}

async function ensureCodexHome() {
  await mkdir(env.codexHome, { recursive: true });
}

async function runCodex(args: string[]) {
  await ensureCodexHome();
  return runCommand(process.execPath, [codexEntrypoint, ...args], {
    CODEX_HOME: env.codexHome
  });
}

async function runSystemctl(command: "status" | "start" | "stop" | "restart") {
  if (process.platform !== "linux") {
    console.error("systemctl helper is only available on Linux.");
    return 1;
  }

  return runCommand("sudo", ["systemctl", command, serviceName]);
}

async function runTokenList() {
  return runCommand(process.execPath, [tokensEntrypoint, "list"]);
}

async function execute(action: Action) {
  switch (action) {
    case "login":
      return runCodex(["login"]);
    case "login-device":
      return runCodex(["login", "--device-auth"]);
    case "status":
      return runCodex(["login", "status"]);
    case "doctor":
      return runCodex([
        "exec",
        "--skip-git-repo-check",
        "--sandbox",
        "read-only",
        "--model",
        "gpt-5.4",
        "-c",
        'model_reasoning_effort="medium"',
        "Reply with exactly READY."
      ]);
    case "service-status":
      return runSystemctl("status");
    case "service-start":
      return runSystemctl("start");
    case "service-stop":
      return runSystemctl("stop");
    case "service-restart":
      return runSystemctl("restart");
    case "token-list":
      return runTokenList();
    case "help":
      printHelp();
      return 0;
    case "menu":
      return openMenu();
  }
}

function printBanner() {
  console.log(`Project:    ${process.cwd()}`);
  console.log(`CODEX_HOME: ${env.codexHome}`);
  console.log(`Service:    ${serviceName}`);
  console.log("");
}

async function openMenu() {
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout
  });

  try {
    while (true) {
      printBanner();
      console.log("1. Codex login");
      console.log("2. Codex login (device auth)");
      console.log("3. Codex status");
      console.log("4. Codex doctor");
      console.log("5. Service status");
      console.log("6. Service restart");
      console.log("7. Token list");
      console.log("0. Exit");
      console.log("");

      const answer = (await rl.question("Select action: ")).trim();
      console.log("");

      if (answer === "0") {
        return 0;
      }

      const actionMap: Record<string, Exclude<Action, "menu">> = {
        "1": "login",
        "2": "login-device",
        "3": "status",
        "4": "doctor",
        "5": "service-status",
        "6": "service-restart",
        "7": "token-list"
      };

      const selected = actionMap[answer];
      if (!selected) {
        console.log("Unknown option.");
        console.log("");
        continue;
      }

      const code = await execute(selected);
      console.log("");
      console.log(code === 0 ? "Done." : `Command exited with code ${code}.`);
      console.log("");
    }
  } finally {
    rl.close();
  }
}

async function main() {
  const [, , action] = process.argv;
  const normalized = (action ?? "menu") as Action;

  if (![
    "menu",
    "login",
    "login-device",
    "status",
    "doctor",
    "service-status",
    "service-start",
    "service-stop",
    "service-restart",
    "token-list",
    "help"
  ].includes(normalized)) {
    printHelp();
    process.exit(1);
  }

  const exitCode = await execute(normalized);
  process.exit(exitCode);
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
