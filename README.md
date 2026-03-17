# Codex CLI Gateway

Lightweight HTTP gateway over `Codex CLI` for mobile apps and other clients.

This repository is standalone and can be deployed as its own service on a VPS or local server.

Design goals:

- fast startup on Ubuntu/Debian
- low RAM/disk footprint
- server-side OpenAI/ChatGPT login only
- reusable API for multiple client projects
- API tokens with expiry, scopes, last-used tracking, and local CLI management
- request/session settings for model, reasoning, system prompt, workspace, schema, timeout, images, feature flags, JSON events, and search

This project does **not** expose your whole app backend. It is a thin server around `codex exec`.

## What It Supports

- stateless execution: `POST /v1/execute`
- session defaults: `POST /v1/sessions` + `POST /v1/sessions/:id/execute`
- server-side `Codex CLI` auth status
- available models and profiles
- estimated token/context usage
- per-request timeout handling
- single active Codex request at a time
- API token issuance and lifecycle management from the console

## Codex CLI Mapping

The API maps to `codex exec` features already supported by the installed CLI:

- `--model`
- `--profile`
- `--image`
- `--sandbox`
- `--search`
- `--ephemeral`
- `--full-auto`
- `--output-schema`
- `-C` / `--add-dir`
- `--enable` / `--disable`
- `--progress-cursor`
- `--json`
- generic `-c key=value` overrides through `settings.configOverrides`

The gateway does **not** depend on an official REST server from Codex CLI. It launches `codex exec` locally and returns the result through HTTP.

## Quick Start

### 1. Install

```bash
cd /srv/codex-cli-gateway
npm install
cp .env.example .env
```

Recommended runtime: Node.js 22.

The server loads `.env` automatically from the project root.

### 2. Log In To Codex On The Server

```bash
npm run codex:login
npm run codex:status
```

Headless server:

```bash
npm run codex:login:device
```

This login stays on the server. Clients never log in to OpenAI directly.

`npm run codex:login` now logs in against the project `CODEX_HOME`, and the gateway also syncs a fresher global `~/.codex/auth.json` into the project automatically on startup and before auth checks.

Short versions:

```bash
npm run auth
npm run status
npm run doctor
```

Interactive console menu:

```bash
npm run admin
```

Useful menu-free aliases:

```bash
npm run auth:device
npm run service:status
npm run service:restart
```

### 3. Build And Start

```bash
npm run build
npm start
```

Server default:

- `HOST=0.0.0.0`
- `PORT=3090`

Health check:

```bash
curl http://127.0.0.1:3090/v1/healthz
```

## API Token Management

Use the built CLI directly after build:

```bash
node dist/cli/tokens.js issue --name mobile-app --scopes exec:write,sessions:read,sessions:write,runtime:read,token:self --expires-in 30d
node dist/cli/tokens.js list
node dist/cli/tokens.js show --id <token-id>
node dist/cli/tokens.js revoke --id <token-id>
node dist/cli/tokens.js enable --id <token-id>
node dist/cli/tokens.js edit --id <token-id> --expires-in 90d --rate-limit 30
```

Token storage:

- `storage/data/tokens.json`

Token fields:

- `id`
- `name`
- `scopes`
- `expiresAt`
- `lastUsedAt`
- `disabledAt`
- `rateLimitPerMinute`

## Environment

See `./.env.example`.

Most important options:

- `CODEX_ALLOWED_ROOTS`
  Restricts `cwd` and `addDirs` to safe roots. Strongly recommended.

- `CODEX_DEFAULT_CWD`
  Default workspace if the client does not send one.

- `REQUEST_TIMEOUT_MS`
  Default timeout for `codex exec`.

- `REQUEST_TIMEOUT_MAX_MS`
  Hard ceiling for client-supplied timeouts.

- `ALLOW_DANGEROUS_EXECUTION=0`
  Keep this disabled unless you fully trust the environment.

## Endpoints

All `/v1/*` endpoints except `/v1/healthz` require `Authorization: Bearer <token>`.

### `GET /v1/healthz`

Basic liveness check.

### `GET /v1/runtime/status`

Returns:

- `auth`
- `busy`
- `activeRequestId`
- `availableModels`
- `availableProfiles`
- `limits`
- `lastTokenEstimate`
- `capabilities`

### `POST /v1/runtime/token-estimate`

Returns an estimated token/context footprint without launching Codex.

```json
{
  "message": "Analyze the attached meal and return JSON.",
  "settings": {
    "model": "gpt-5.4",
    "systemPrompt": "You are a strict nutrition parser."
  },
  "recentMessages": [
    {
      "role": "user",
      "content": "Earlier I ate oats."
    }
  ],
  "metadata": {
    "selectedDate": "2026-03-12"
  },
  "imageCount": 1
}
```

### `GET /v1/tokens/me`

Returns the current token metadata visible to the authenticated client.

### `GET /v1/sessions`

Returns sessions owned by the current token.

### `POST /v1/sessions`

Create a session with reusable defaults.

```json
{
  "name": "android-food-flow",
  "expiresIn": "7d",
  "defaults": {
    "systemPrompt": "You are a nutrition assistant.",
    "model": "gpt-5.4",
    "reasoningEffort": "medium",
    "sandbox": "read-only",
    "skipGitRepoCheck": true,
    "ephemeral": true,
    "search": false,
    "cwd": "/srv/projects"
  }
}
```

### `PATCH /v1/sessions/:id`

Update session defaults, expiry, or name.

### `DELETE /v1/sessions/:id`

Delete a session.

### `POST /v1/execute`

Stateless execution.

`multipart/form-data`:

- `payload`: JSON string
- `images`: repeatable file field

JSON payload shape:

```json
{
  "message": "Analyze the attached meal and return JSON.",
  "settings": {
    "systemPrompt": "You are a strict nutrition parser.",
    "model": "gpt-5.4",
    "reasoningEffort": "medium",
    "sandbox": "read-only",
    "skipGitRepoCheck": true,
    "ephemeral": true,
    "enableFeatures": ["streamable_shell_events"],
    "disableFeatures": [],
    "progressCursor": false,
    "jsonOutput": false,
    "timeoutMs": 120000,
    "responseSchema": {
      "type": "object",
      "properties": {
        "assistantMessage": { "type": "string" },
        "calories": { "type": "number" }
      },
      "required": ["assistantMessage", "calories"],
      "additionalProperties": false
    },
    "configOverrides": {
      "model_reasoning_effort": "medium"
    }
  },
  "recentMessages": [
    {
      "role": "user",
      "content": "Earlier I ate oats."
    }
  ],
  "metadata": {
    "selectedDate": "2026-03-12",
    "profileGoals": "fat loss"
  }
}
```

### `POST /v1/sessions/:id/execute`

Same as `/v1/execute`, but merges request settings over session defaults.

## Response Shape

Successful responses:

```json
{
  "ok": true,
  "requestId": "abc123",
  "data": {
    "requestId": "abc123",
    "sessionId": null,
    "rawOutput": "{\"assistantMessage\":\"...\"}",
    "structuredOutput": {
      "assistantMessage": "..."
    },
    "jsonEvents": null,
    "tokenEstimate": {
      "promptTokens": 1200,
      "completionTokens": 240,
      "totalTokens": 1440,
      "contextWindow": 258400,
      "contextUsedPercent": 0.6,
      "remainingTokens": 256960,
      "durationMs": 11832,
      "imageCount": 1,
      "estimated": true,
      "generatedAt": "2026-03-12T13:00:00.000Z"
    },
    "runtime": {
      "busy": false,
      "auth": {
        "authenticated": true,
        "expiresAt": null,
        "providerLabel": "ChatGPT login"
      },
      "lastTokenEstimate": {
        "promptTokens": 1200
      }
    }
  }
}
```

Error responses:

```json
{
  "ok": false,
  "requestId": "abc123",
  "error": {
    "code": "RUNTIME_BUSY",
    "message": "Codex is already handling another request.",
    "details": null
  }
}
```

Important error codes:

- `AUTH_TOKEN_REQUIRED`
- `AUTH_TOKEN_INVALID`
- `FORBIDDEN`
- `RATE_LIMITED`
- `SESSION_NOT_FOUND`
- `WORKSPACE_FORBIDDEN`
- `AUTH_REQUIRED`
- `RUNTIME_BUSY`
- `REQUEST_TIMEOUT`
- `INVALID_REQUEST`
- `INVALID_JSON_BODY`
- `INVALID_DURATION`
- `IMAGE_TOO_LARGE`
- `TOO_MANY_IMAGES`
- `CLI_LAUNCH_FAILED`
- `CLI_EXEC_FAILED`
- `CLI_OUTPUT_MISSING`
- `DANGEROUS_EXECUTION_DISABLED`

## Debian/Ubuntu Deployment

Minimal setup:

```bash
sudo apt update
sudo apt install -y curl git
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
```

Then:

```bash
git clone <your-repo> /srv/codex-cli-gateway
cd /srv/codex-cli-gateway
npm install
cp .env.example .env
npm run codex:login
npm run build
npm start
```

### systemd Example

Ready-made unit file:

- [`deploy/systemd/codex-cli-gateway.service`](./deploy/systemd/codex-cli-gateway.service)

Install it on Debian/Ubuntu:

```bash
sudo cp deploy/systemd/codex-cli-gateway.service /etc/systemd/system/codex-cli-gateway.service
sudo systemctl daemon-reload
sudo systemctl enable --now codex-cli-gateway
sudo systemctl status codex-cli-gateway
```

## Security Notes

- do not expose this server publicly without your own API token auth
- set `CODEX_ALLOWED_ROOTS`
- leave `ALLOW_DANGEROUS_EXECUTION=0`
- use HTTPS or tunnel/VPN if the mobile client talks to it over the internet
- keep one active request at a time on weak VPS nodes

## Verification

Verified locally:

- `npm install`
- `npm run typecheck`
- `npm run build`
- `node dist/cli/tokens.js issue ...`
- `node dist/cli/tokens.js show --id <id>`
- `GET /v1/healthz`
- `POST /v1/runtime/token-estimate`
- `POST /v1/sessions` with invalid duration returns `400 INVALID_DURATION`
