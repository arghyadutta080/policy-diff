import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { googleCredentialSchema, profileUpdateSchema } from "@policydiff/contracts";
import type { Env } from "../../config/env.js";
import { HttpError } from "../../lib/http-error.js";
import { requireAuth } from "../../middleware/auth.js";
import type { AuthService } from "./service.js";

export function authRoutes(auth: AuthService, env: Env): Router {
  const router = Router();
  const protectedRoute = requireAuth(auth);

  const cookieOptions = {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
  };

  const loginLimiter = rateLimit({
    windowMs: 60_000,
    limit: 30,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, _res, next) =>
      next(new HttpError(429, "RATE_LIMITED", "Please try again shortly.")),
  });

  router.post("/google", loginLimiter, async (req, res) => {
    const { credential } = googleCredentialSchema.parse(req.body);
    const result = await auth.login(credential);
    res.cookie("pd_session", result.token, {
      ...cookieOptions,
      maxAge: env.SESSION_TTL_SECONDS * 1000,
    });
    res.json({ user: result.user });
  });

  router.get("/me", protectedRoute, (_req, res) => {
    res.json({ user: res.locals.session.user });
  });

  router.patch("/me", protectedRoute, async (req, res) => {
    const { name } = profileUpdateSchema.parse(req.body);
    const user = await auth.repo.update(res.locals.session.userId, name);
    res.json({ user });
  });

  router.post("/logout", protectedRoute, async (_req, res) => {
    await auth.repo.revoke(res.locals.session.tokenId);
    res.clearCookie("pd_session", cookieOptions);
    res.status(204).end();
  });

  return router;
}
