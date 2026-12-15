import type { RequestHandler } from "express";
import type { AuthService } from "../modules/auth/service.js";
import { HttpError } from "../lib/http-error.js";

export function requireAuth(auth: AuthService): RequestHandler {
  return async (req, res, next) => {
    const token =
      typeof req.cookies?.pd_session === "string"
        ? req.cookies.pd_session
        : undefined;
    const session = await auth.authenticate(token);
    const expectedUser = req.get("x-policydiff-expected-user");
    if (expectedUser && expectedUser !== session.userId) {
      throw new HttpError(401, "SESSION_CHANGED", "Your signed-in account changed. Rechecking your session.");
    }
    res.locals.session = session;
    next();
  };
}
