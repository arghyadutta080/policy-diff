import type { RequestHandler } from "express";
import type { Env } from "../config/env.js";
import { HttpError } from "../lib/http-error.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Enforce exact browser origin, JSON content type (when body is expected or sent),
 * and the custom anti-CSRF header on every state-changing request.
 */
export function csrfGuard(env: Env): RequestHandler {
  return (req, _res, next) => {
    if (SAFE_METHODS.has(req.method)) {
      return next();
    }

    const origin = req.get("origin");
    const customHeader = req.get("x-policydiff-request");
    const isJson = req.is("application/json");

    if (origin !== env.WEB_ORIGIN || customHeader !== "1" || !isJson) {
      return next(
        new HttpError(
          403,
          "CSRF_REJECTED",
          "Request origin or content type is not allowed.",
        ),
      );
    }

    next();
  };
}
