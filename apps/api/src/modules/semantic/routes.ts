import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import {
  documentIdSchema,
  pageOffsetSchema,
  semanticStartSchema,
  semanticEditSchema,
  semanticApproveSchema,
} from "@policydiff/contracts";
import { requireAuth } from "../../middleware/auth.js";
import type { AuthService } from "../auth/service.js";
import type { semanticService } from "./service.js";

export function semanticRoutes(
  auth: AuthService,
  service: ReturnType<typeof semanticService>,
) {
  const router = Router();
  router.use(requireAuth(auth));
  const limited = rateLimit({
    windowMs: 60_000,
    limit: 40,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: (_request, response) => response.locals.session.userId,
    handler: (_request, response) =>
      response.status(429).json({
        error: {
          code: "RATE_LIMITED",
          message: "Too many organization requests. Please wait a moment.",
          requestId: response.locals.requestId,
        },
      }),
  });
  router.get("/library", async (req, res) => {
    res.json(
      await service.library(
        res.locals.session.userId,
        pageOffsetSchema.parse(req.query.offset ?? 0),
      ),
    );
  });
  router.get("/documents/:id", async (req, res) => {
    res.json(
      await service.detail(
        res.locals.session.userId,
        documentIdSchema.parse(req.params.id),
      ),
    );
  });
  router.post("/documents/:id/runs", limited, async (req, res) => {
    res
      .status(202)
      .json(
        await service.start(
          res.locals.session.userId,
          documentIdSchema.parse(req.params.id),
          semanticStartSchema.parse(req.body),
        ),
      );
  });
  router.post("/documents/:id/runs/:run/cancel", limited, async (req, res) => {
    await service.cancel(
      res.locals.session.userId,
      documentIdSchema.parse(req.params.id),
      documentIdSchema.parse(req.params.run),
    );
    res.status(204).end();
  });
  router.get("/documents/:id/runs/:run/units", async (req, res) => {
    res.json(
      await service.units(
        res.locals.session.userId,
        documentIdSchema.parse(req.params.id),
        documentIdSchema.parse(req.params.run),
        pageOffsetSchema.parse(req.query.after ?? 0),
      ),
    );
  });
  router.get("/documents/:id/runs/:run/units/:ordinal", async (req, res) => {
    res.json(
      await service.evidence(
        res.locals.session.userId,
        documentIdSchema.parse(req.params.id),
        documentIdSchema.parse(req.params.run),
        z.coerce.number().int().min(1).max(20000).parse(req.params.ordinal),
      ),
    );
  });
  router.patch("/documents/:id/runs/:run/draft", limited, async (req, res) => {
    res.json(
      await service.edit(
        res.locals.session.userId,
        documentIdSchema.parse(req.params.id),
        documentIdSchema.parse(req.params.run),
        semanticEditSchema.parse(req.body),
      ),
    );
  });
  router.post("/documents/:id/runs/:run/approve", limited, async (req, res) => {
    res.json(
      await service.approve(
        res.locals.session.userId,
        documentIdSchema.parse(req.params.id),
        documentIdSchema.parse(req.params.run),
        semanticApproveSchema.parse(req.body),
      ),
    );
  });
  return router;
}
