import type { RequestHandler } from "express";
import { env } from "../config/env";
import { HttpError } from "./errors";

const usageBuckets = new Map<string, number[]>();

export const rateLimitMiddleware: RequestHandler = (request, _response, next) => {
  try {
    const limit = request.authToken.rateLimitPerMinute ?? env.rateLimitPerMinute;
    const now = Date.now();
    const windowStart = now - 60_000;
    const current = (usageBuckets.get(request.authToken.id) ?? []).filter((timestamp) => timestamp >= windowStart);

    if (current.length >= limit) {
      throw new HttpError({
        code: "RATE_LIMITED",
        status: 429,
        message: `Rate limit exceeded for this token (${limit} requests per minute).`,
        details: {
          limit,
          windowMs: 60_000
        }
      });
    }

    current.push(now);
    usageBuckets.set(request.authToken.id, current);
    next();
  } catch (error) {
    next(error);
  }
};
