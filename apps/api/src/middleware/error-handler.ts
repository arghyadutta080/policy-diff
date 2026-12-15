import type { ErrorRequestHandler } from "express";
import { ZodError } from "zod";
import { logger } from "../infrastructure/logger.js";
import { HttpError } from "../lib/http-error.js";

export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  const requestId =
    typeof res.locals.requestId === "string" ? res.locals.requestId : "unknown";

  if (error instanceof ZodError) {
    return res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "Check the submitted fields.",
        requestId,
        details: error.issues.map((issue) => ({
          path: issue.path,
          code: issue.code,
        })),
      },
    });
  }

  if (error instanceof HttpError) {
    if (error.status >= 500) {
      logger.error(
        { requestId, method: req.method, path: req.path, code: error.code },
        "Request failed",
      );
    }
    return res.status(error.status).json({
      error: {
        code: error.code,
        message: error.message,
        requestId,
      },
    });
  }

  const bodyParserError = error as { type?: string } | null;
  if (bodyParserError?.type === "entity.too.large") {
    return res.status(413).json({
      error: {
        code: "PAYLOAD_TOO_LARGE",
        message: "Uploaded payload exceeds the size limit.",
        requestId,
      },
    });
  }

  if (error instanceof SyntaxError) {
    return res.status(400).json({
      error: {
        code: "INVALID_REQUEST",
        message: "Malformed JSON request body.",
        requestId,
      },
    });
  }

  // Log only sanitized error metadata; never log headers, cookies, credentials, or raw payloads.
  const errorName = error instanceof Error ? error.name : "UnknownError";
  const rawCode = (error as { code?: unknown } | null)?.code;
  const errorCode =
    typeof rawCode === "string" && /^[A-Z0-9_]{1,40}$/i.test(rawCode)
      ? rawCode
      : undefined;
  logger.error(
    {
      requestId,
      method: req.method,
      path: req.path,
      code: "INTERNAL_ERROR",
      errorName,
      errorCode,
    },
    "Unhandled server error",
  );

  return res.status(500).json({
    error: {
      code: "INTERNAL_ERROR",
      message: "Something went wrong.",
      requestId,
    },
  });
};
