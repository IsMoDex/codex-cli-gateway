import type { RequestHandler } from "express";
import { HttpError } from "./errors";
import { tokenStore } from "../storage/tokenStore";
import type { AuthenticatedToken, Scope } from "../types";

declare global {
  namespace Express {
    interface Request {
      authToken: AuthenticatedToken;
    }
  }
}

function hasScope(scopes: Scope[], expected: Scope) {
  return scopes.includes("*") || scopes.includes(expected);
}

export function requireScope(scope: Scope): RequestHandler {
  return async (request, _response, next) => {
    try {
      if (!request.authToken || !hasScope(request.authToken.scopes, scope)) {
        throw new HttpError({
          code: "FORBIDDEN",
          status: 403,
          message: `Token is missing required scope: ${scope}.`
        });
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

export const authenticateRequest: RequestHandler = async (request, _response, next) => {
  try {
    const authorization = request.header("authorization");
    if (!authorization?.startsWith("Bearer ")) {
      throw new HttpError({
        code: "AUTH_TOKEN_REQUIRED",
        status: 401,
        message: "Provide a Bearer token."
      });
    }

    const rawToken = authorization.slice("Bearer ".length).trim();
    const authenticated = await tokenStore.authenticate(rawToken);
    if (!authenticated) {
      throw new HttpError({
        code: "AUTH_TOKEN_INVALID",
        status: 401,
        message: "API token is invalid, expired, or disabled."
      });
    }

    request.authToken = authenticated;
    next();
  } catch (error) {
    next(error);
  }
};
