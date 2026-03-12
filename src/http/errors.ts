import { env } from "../config/env";
import type { ErrorRequestHandler, RequestHandler } from "express";
import { nanoid } from "nanoid";
import { ZodError } from "zod";
import type { JsonValue } from "../types";
import { ValidationError } from "../utils/time";

export class HttpError extends Error {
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

declare global {
  namespace Express {
    interface Request {
      requestId: string;
    }
  }
}

export const requestIdMiddleware: RequestHandler = (request, _response, next) => {
  request.requestId = nanoid(10);
  next();
};

export const notFoundMiddleware: RequestHandler = (request, _response, next) => {
  next(
    new HttpError({
      code: "ROUTE_NOT_FOUND",
      status: 404,
      message: `Route ${request.method} ${request.path} was not found.`
    })
  );
};

export const errorMiddleware: ErrorRequestHandler = (error, request, response, _next) => {
  const errorWithStatus = error as unknown as { status?: unknown };
  const syntaxStatus = error instanceof SyntaxError && typeof errorWithStatus.status === "number" ? errorWithStatus.status : null;

  const knownError =
    error instanceof HttpError
      ? error
      : error instanceof ZodError
        ? new HttpError({
            code: "INVALID_REQUEST",
            status: 400,
            message: "Request validation failed.",
            details: error.flatten() as JsonValue
          })
        : error instanceof ValidationError
          ? new HttpError({
              code: error.code,
              status: 400,
              message: error.message,
              details: (error.details ?? null) as JsonValue
            })
          : error instanceof Error && error.name === "MulterError"
            ? new HttpError({
                code:
                  (error as Error & { code?: string }).code === "LIMIT_FILE_SIZE"
                    ? "IMAGE_TOO_LARGE"
                    : (error as Error & { code?: string }).code === "LIMIT_FILE_COUNT"
                      ? "TOO_MANY_IMAGES"
                      : "UPLOAD_ERROR",
                status: (error as Error & { code?: string }).code === "LIMIT_FILE_SIZE" ? 413 : 400,
                message:
                  (error as Error & { code?: string }).code === "LIMIT_FILE_SIZE"
                    ? `Uploaded file exceeds the ${env.maxImageBytes} byte limit.`
                    : (error as Error & { code?: string }).code === "LIMIT_FILE_COUNT"
                      ? `Too many uploaded images. Maximum is ${env.maxImages}.`
                      : error.message,
                details: {
                  code: (error as Error & { code?: string }).code ?? null
                }
              })
            : syntaxStatus === 400
              ? new HttpError({
                  code: "INVALID_JSON_BODY",
                  status: 400,
                  message: "Request body contains invalid JSON."
                })
      : error instanceof Error && "code" in error && "status" in error
        ? (error as HttpError)
        : new HttpError({
            code: "INTERNAL_ERROR",
            status: 500,
            message: error instanceof Error ? error.message : "Unknown server error."
          });

  response.status(knownError.status).json({
    ok: false,
    requestId: request.requestId,
    error: {
      code: knownError.code,
      message: knownError.message,
      details: knownError.details ?? null
    }
  });
};
