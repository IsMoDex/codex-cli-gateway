import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { env } from "../config/env";
import { codexRuntime, RuntimeError } from "../services/codexRuntime";
import { normalizeSettings, sessionStore } from "../storage/sessionStore";
import { HttpError } from "./errors";
import { authenticateRequest, requireScope } from "./auth";
import { rateLimitMiddleware } from "./rateLimit";
import type { ExecSettings, JsonValue } from "../types";
import { rm } from "node:fs/promises";

const upload = multer({
  storage: multer.diskStorage({
    destination: (_request, _file, callback) => callback(null, env.uploadDir),
    filename: (_request, file, callback) => {
      callback(null, `${Date.now()}-${Math.random().toString(36).slice(2, 10)}-${file.originalname.replace(/[^\w.-]+/g, "-")}`);
    }
  }),
  limits: {
    files: env.maxImages,
    fileSize: env.maxImageBytes
  }
});

const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(jsonValueSchema), z.record(z.string(), jsonValueSchema)])
);

const execSettingsSchema = z.object({
  systemPrompt: z.string().trim().min(1).nullable().optional(),
  model: z.string().trim().min(1).nullable().optional(),
  profile: z.string().trim().min(1).nullable().optional(),
  cwd: z.string().trim().min(1).nullable().optional(),
  addDirs: z.array(z.string().trim().min(1)).optional(),
  sandbox: z.enum(["read-only", "workspace-write", "danger-full-access"]).optional(),
  skipGitRepoCheck: z.boolean().optional(),
  fullAuto: z.boolean().optional(),
  search: z.boolean().optional(),
  ephemeral: z.boolean().optional(),
  reasoningEffort: z.enum(["minimal", "low", "medium", "high"]).nullable().optional(),
  responseSchema: jsonValueSchema.optional().nullable(),
  configOverrides: z.record(z.string(), jsonValueSchema).optional(),
  enableFeatures: z.array(z.string().trim().min(1)).optional(),
  disableFeatures: z.array(z.string().trim().min(1)).optional(),
  progressCursor: z.boolean().optional(),
  jsonOutput: z.boolean().optional(),
  timeoutMs: z.number().int().positive().nullable().optional(),
  dangerouslyBypassApprovalsAndSandbox: z.boolean().optional()
});

const recentMessageSchema = z.object({
  role: z.enum(["user", "assistant", "system"]),
  content: z.string(),
  createdAt: z.string().nullable().optional(),
  attachmentNames: z.array(z.string()).optional()
});

const execRequestSchema = z.object({
  message: z.string().trim().min(1),
  settings: execSettingsSchema.optional(),
  recentMessages: z.array(recentMessageSchema).optional(),
  metadata: z.record(z.string(), jsonValueSchema).optional()
});

const tokenEstimateRequestSchema = z.object({
  message: z.string().trim().min(1),
  settings: execSettingsSchema.optional(),
  recentMessages: z.array(recentMessageSchema).optional(),
  metadata: z.record(z.string(), jsonValueSchema).optional(),
  imageCount: z.number().int().min(0).max(env.maxImages).optional()
});

const sessionCreateSchema = z.object({
  name: z.string().trim().min(1),
  expiresIn: z.string().trim().min(1).nullable().optional(),
  defaults: execSettingsSchema.optional()
});

const sessionUpdateSchema = z.object({
  name: z.string().trim().min(1).optional(),
  expiresIn: z.string().trim().min(1).nullable().optional(),
  defaults: execSettingsSchema.optional()
});

function parseRequestPayload(request: import("express").Request) {
  if (request.is("multipart/form-data")) {
    let parsed: unknown = {};
    try {
      parsed = request.body.payload ? JSON.parse(String(request.body.payload)) : {};
    } catch {
      throw new HttpError({
        code: "INVALID_MULTIPART_PAYLOAD",
        status: 400,
        message: "Multipart payload field must contain valid JSON."
      });
    }
    return execRequestSchema.parse(parsed);
  }
  return execRequestSchema.parse(request.body);
}

async function cleanupUploadedFiles(files: Express.Multer.File[]) {
  await Promise.all(files.map((file) => rm(file.path, { force: true }).catch(() => undefined)));
}

function mergeSettings(base: ExecSettings, patch: Partial<ExecSettings> | undefined) {
  if (!patch) return base;
  return normalizeSettings({
    ...base,
    ...patch,
    addDirs: patch.addDirs ?? base.addDirs,
    configOverrides: {
      ...base.configOverrides,
      ...(patch.configOverrides ?? {})
    }
  });
}

export function createApiRouter() {
  const router = Router();

  router.get("/healthz", (_request, response) => {
    response.json({
      ok: true
    });
  });

  router.use(authenticateRequest, rateLimitMiddleware);

  router.get("/runtime/status", requireScope("runtime:read"), async (request, response, next) => {
    try {
      response.json({
        ok: true,
        requestId: request.requestId,
        data: await codexRuntime.getStatus()
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/runtime/token-estimate", requireScope("runtime:read"), async (request, response, next) => {
    try {
      const payload = tokenEstimateRequestSchema.parse(request.body);
      response.json({
        ok: true,
        requestId: request.requestId,
        data: codexRuntime.estimate({
          message: payload.message,
          settings: normalizeSettings(payload.settings),
          recentMessages: payload.recentMessages,
          metadata: payload.metadata as Record<string, JsonValue> | undefined,
          imageCount: payload.imageCount ?? 0
        }).tokenEstimate
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/tokens/me", requireScope("token:self"), async (request, response) => {
    response.json({
      ok: true,
      requestId: request.requestId,
      data: request.authToken
    });
  });

  router.get("/sessions", requireScope("sessions:read"), async (request, response, next) => {
    try {
      response.json({
        ok: true,
        requestId: request.requestId,
        data: await sessionStore.list(request.authToken.id)
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/sessions", requireScope("sessions:write"), async (request, response, next) => {
    try {
      const input = sessionCreateSchema.parse(request.body);
      response.status(201).json({
        ok: true,
        requestId: request.requestId,
        data: await sessionStore.create(request.authToken.id, input)
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/sessions/:id", requireScope("sessions:read"), async (request, response, next) => {
    try {
      const found = await sessionStore.getOwned(request.authToken.id, String(request.params.id));
      if (!found) {
        throw new HttpError({
          code: "SESSION_NOT_FOUND",
          status: 404,
          message: "Session not found."
        });
      }
      response.json({
        ok: true,
        requestId: request.requestId,
        data: found
      });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/sessions/:id", requireScope("sessions:write"), async (request, response, next) => {
    try {
      const sessionId = String(request.params.id);
      const existing = await sessionStore.getOwned(request.authToken.id, sessionId);
      if (!existing) {
        throw new HttpError({
          code: "SESSION_NOT_FOUND",
          status: 404,
          message: "Session not found."
        });
      }

      const input = sessionUpdateSchema.parse(request.body);
      const updated = await sessionStore.update(request.authToken.id, sessionId, input);
      response.json({
        ok: true,
        requestId: request.requestId,
        data: updated
      });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/sessions/:id", requireScope("sessions:write"), async (request, response, next) => {
    try {
      const removed = await sessionStore.remove(request.authToken.id, String(request.params.id));
      if (!removed) {
        throw new HttpError({
          code: "SESSION_NOT_FOUND",
          status: 404,
          message: "Session not found."
        });
      }

      response.json({
        ok: true,
        requestId: request.requestId,
        data: {
          deleted: true
        }
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/execute", requireScope("exec:write"), upload.array("images", env.maxImages), async (request, response, next) => {
    const files = ((request.files as Express.Multer.File[] | undefined) ?? []).slice();

    try {
      const payload = parseRequestPayload(request);
      const settings = normalizeSettings(payload.settings);
      const result = await codexRuntime.execute({
        requestId: request.requestId,
        message: payload.message,
        settings,
        recentMessages: payload.recentMessages,
        metadata: payload.metadata as Record<string, JsonValue> | undefined,
        images: files.map((file) => ({
          filePath: file.path,
          originalName: file.originalname,
          mimeType: file.mimetype
        }))
      });

      response.json({
        ok: true,
        requestId: request.requestId,
        data: {
          requestId: request.requestId,
          sessionId: null,
          rawOutput: result.rawOutput,
          structuredOutput: result.structuredOutput,
          jsonEvents: result.jsonEvents,
          tokenEstimate: result.tokenEstimate,
          runtime: {
            busy: false,
            auth: await codexRuntime.getAuthStatus(),
            lastTokenEstimate: result.tokenEstimate
          }
        }
      });
    } catch (error) {
      next(error instanceof RuntimeError ? new HttpError({ code: error.code, message: error.message, status: error.status, details: error.details }) : error);
    } finally {
      await cleanupUploadedFiles(files);
    }
  });

  router.post("/sessions/:id/execute", requireScope("exec:write"), upload.array("images", env.maxImages), async (request, response, next) => {
    const files = ((request.files as Express.Multer.File[] | undefined) ?? []).slice();

    try {
      const session = await sessionStore.getOwned(request.authToken.id, String(request.params.id));
      if (!session) {
        throw new HttpError({
          code: "SESSION_NOT_FOUND",
          status: 404,
          message: "Session not found."
        });
      }

      const payload = parseRequestPayload(request);
      const mergedSettings = mergeSettings(session.defaults, payload.settings);
      const result = await codexRuntime.execute({
        requestId: request.requestId,
        message: payload.message,
        settings: mergedSettings,
        recentMessages: payload.recentMessages,
        metadata: payload.metadata as Record<string, JsonValue> | undefined,
        images: files.map((file) => ({
          filePath: file.path,
          originalName: file.originalname,
          mimeType: file.mimetype
        }))
      });

      await sessionStore.touch(request.authToken.id, session.id);

      response.json({
        ok: true,
        requestId: request.requestId,
        data: {
          requestId: request.requestId,
          sessionId: session.id,
          rawOutput: result.rawOutput,
          structuredOutput: result.structuredOutput,
          jsonEvents: result.jsonEvents,
          tokenEstimate: result.tokenEstimate,
          runtime: {
            busy: false,
            auth: await codexRuntime.getAuthStatus(),
            lastTokenEstimate: result.tokenEstimate
          }
        }
      });
    } catch (error) {
      next(error instanceof RuntimeError ? new HttpError({ code: error.code, message: error.message, status: error.status, details: error.details }) : error);
    } finally {
      await cleanupUploadedFiles(files);
    }
  });

  return router;
}
