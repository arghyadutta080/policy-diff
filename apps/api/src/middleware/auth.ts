import type { RequestHandler } from "express";
import type { AuthService } from "../modules/auth/service.js";

export function requireAuth(auth: AuthService): RequestHandler {
  return async (req, res, next) => {
    const token =
      typeof req.cookies?.pd_session === "string"
        ? req.cookies.pd_session
        : undefined;
    res.locals.session = await auth.authenticate(token);
    next();
  };
}
