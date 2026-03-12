import { tokenStore } from "../storage/tokenStore";
import type { Scope } from "../types";

function getFlagValue(args: string[], flag: string) {
  const index = args.indexOf(flag);
  if (index === -1) return undefined;
  return args[index + 1];
}

function hasFlag(args: string[], flag: string) {
  return args.includes(flag);
}

function parseScopes(value: string | undefined): Scope[] | undefined {
  if (!value) return undefined;
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean) as Scope[];
}

function printHelp() {
  console.log(`Codex CLI gateway token manager

Usage:
  npm run tokens -- issue --name <name> [--scopes exec:write,sessions:read,sessions:write,runtime:read,token:self] [--expires-in 30d] [--note "..."] [--rate-limit 20]
  npm run tokens -- list
  npm run tokens -- show --id <token-id>
  npm run tokens -- revoke --id <token-id>
  npm run tokens -- enable --id <token-id>
  npm run tokens -- edit --id <token-id> [--name <name>] [--note "..."] [--scopes <csv>] [--expires-in <duration|none>] [--rate-limit <number>]
`);
}

async function main() {
  const [, , command, ...args] = process.argv;

  switch (command) {
    case undefined:
    case "help":
    case "--help":
    case "-h":
      printHelp();
      return;
    case "issue": {
      const name = getFlagValue(args, "--name");
      if (!name) {
        throw new Error("issue requires --name.");
      }

      const issued = await tokenStore.issue({
        name,
        note: getFlagValue(args, "--note"),
        scopes: parseScopes(getFlagValue(args, "--scopes")),
        expiresIn: getFlagValue(args, "--expires-in") ?? null,
        rateLimitPerMinute: getFlagValue(args, "--rate-limit") ? Number(getFlagValue(args, "--rate-limit")) : null
      });

      console.log("Token created.");
      console.log(`ID: ${issued.record.id}`);
      console.log(`Name: ${issued.record.name}`);
      console.log(`Scopes: ${issued.record.scopes.join(", ")}`);
      console.log(`Expires: ${issued.record.expiresAt ?? "never"}`);
      console.log(`Rate limit: ${issued.record.rateLimitPerMinute ?? "default"}`);
      console.log("");
      console.log("Copy this token now. It will not be shown again:");
      console.log(issued.token);
      return;
    }
    case "list": {
      const tokens = await tokenStore.list();
      if (tokens.length === 0) {
        console.log("No tokens issued.");
        return;
      }

      tokens.forEach((token) => {
        console.log([
          `ID: ${token.id}`,
          `Name: ${token.name}`,
          `Scopes: ${token.scopes.join(", ")}`,
          `Expires: ${token.expiresAt ?? "never"}`,
          `Last used: ${token.lastUsedAt ?? "never"}`,
          `Disabled: ${token.disabledAt ? "yes" : "no"}`,
          `Rate limit: ${token.rateLimitPerMinute ?? "default"}`
        ].join("\n"));
        console.log("");
      });
      return;
    }
    case "show": {
      const id = getFlagValue(args, "--id");
      if (!id) throw new Error("show requires --id.");

      const token = await tokenStore.get(id);
      if (!token) throw new Error(`Token ${id} not found.`);
      console.log(JSON.stringify(token, null, 2));
      return;
    }
    case "revoke": {
      const id = getFlagValue(args, "--id");
      if (!id) throw new Error("revoke requires --id.");
      await tokenStore.revoke(id);
      console.log(`Token ${id} revoked.`);
      return;
    }
    case "enable": {
      const id = getFlagValue(args, "--id");
      if (!id) throw new Error("enable requires --id.");
      await tokenStore.edit(id, { disable: false });
      console.log(`Token ${id} enabled.`);
      return;
    }
    case "edit": {
      const id = getFlagValue(args, "--id");
      if (!id) throw new Error("edit requires --id.");
      await tokenStore.edit(id, {
        name: getFlagValue(args, "--name"),
        note: hasFlag(args, "--note") ? getFlagValue(args, "--note") ?? null : undefined,
        scopes: parseScopes(getFlagValue(args, "--scopes")),
        expiresIn: hasFlag(args, "--expires-in")
          ? getFlagValue(args, "--expires-in") === "none"
            ? null
            : (getFlagValue(args, "--expires-in") ?? null)
          : undefined,
        rateLimitPerMinute: hasFlag(args, "--rate-limit") ? Number(getFlagValue(args, "--rate-limit")) : undefined
      });
      console.log(`Token ${id} updated.`);
      return;
    }
    default:
      throw new Error(`Unknown command "${command}".`);
  }
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
