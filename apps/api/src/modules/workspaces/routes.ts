import { Router } from "express";
import { HttpError } from "../../lib/http-error.js";
import { requireAuth } from "../../middleware/auth.js";
import type { AuthService } from "../auth/service.js";

export function workspaceRoutes(auth: AuthService): Router {
  const router = Router();

  router.get("/me", requireAuth(auth), async (_req, res) => {
    const workspace = await auth.repo.workspace(res.locals.session.userId);
    if (!workspace) {
      throw new HttpError(404, "WORKSPACE_NOT_FOUND", "Workspace unavailable.");
    }
    res.json({ workspace });
  });

  return router;
}
