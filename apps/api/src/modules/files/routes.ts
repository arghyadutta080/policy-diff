import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import {
  documentIdSchema,
  pageNumberSchema,
  pageOffsetSchema,
  uploadRequestSchema,
} from "@policydiff/contracts";
import { HttpError } from "../../lib/http-error.js";
import { requireAuth } from "../../middleware/auth.js";
import type { AuthService } from "../auth/service.js";
import type { FilesService } from "./service.js";

export function filesRoutes(auth: AuthService, files: FilesService): Router {
  const router = Router();
  router.use(requireAuth(auth));

  const mutationLimiter = rateLimit({
    windowMs: 60_000,
    limit: 30,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, _res, next) =>
      next(new HttpError(429, "RATE_LIMITED", "Too many document requests. Please wait a moment.")),
  });

  router.get("/", async (req, res) => {
    res.json(
      await files.list(
        res.locals.session.userId,
        pageOffsetSchema.parse(req.query.offset ?? 0),
      ),
    );
  });

  router.post("/uploads", mutationLimiter, async (req, res) => {
    const input = uploadRequestSchema.parse(req.body);
    res
      .status(201)
      .json(await files.initiate(res.locals.session.userId, input));
  });

  router.get("/:id", async (req, res) => {
    res.json(
      await files.detail(
        res.locals.session.userId,
        documentIdSchema.parse(req.params.id),
      ),
    );
  });

  router.get("/:id/read-url", async (req, res) => {
    res.json(
      await files.readUrl(
        res.locals.session.userId,
        documentIdSchema.parse(req.params.id),
      ),
    );
  });

  router.get("/:id/extraction", async (req, res) => {
    res.json(
      await files.published(
        res.locals.session.userId,
        documentIdSchema.parse(req.params.id),
      ),
    );
  });

  router.get("/:id/pages/:page", async (req, res) => {
    res.json(
      await files.page(
        res.locals.session.userId,
        documentIdSchema.parse(req.params.id),
        pageNumberSchema.parse(req.params.page),
        pageOffsetSchema.parse(req.query.offset ?? 0),
      ),
    );
  });

  router.post("/:id/finalize", mutationLimiter, async (req, res) => {
    res.status(202).json({
      job: await files.finalize(
        res.locals.session.userId,
        documentIdSchema.parse(req.params.id),
      ),
    });
  });

  for (const action of ["process", "retry"] as const) {
    router.post(`/:id/${action}`, mutationLimiter, async (req, res) => {
      res.status(202).json({
        job: await files.process(
          res.locals.session.userId,
          documentIdSchema.parse(req.params.id),
          action === "retry",
        ),
      });
    });
  }

  router.post("/:id/reextract", mutationLimiter, async (req, res) => {
    res.status(202).json({
      job: await files.reextract(
        res.locals.session.userId,
        documentIdSchema.parse(req.params.id),
      ),
    });
  });

  router.post("/:id/cancel", mutationLimiter, async (req, res) => {
    await files.cancel(
      res.locals.session.userId,
      documentIdSchema.parse(req.params.id),
    );
    res.status(204).end();
  });

  router.delete("/:id", mutationLimiter, async (req, res) => {
    await files.remove(
      res.locals.session.userId,
      documentIdSchema.parse(req.params.id),
    );
    res.status(202).json({ status: "DELETION_PENDING" });
  });

  return router;
}

export function jobRoutes(auth: AuthService, files: FilesService): Router {
  const router = Router();
  router.use(requireAuth(auth));

  router.get("/", async (req, res) => {
    res.json({
      jobs: await files.jobs(
        res.locals.session.userId,
        pageOffsetSchema.parse(req.query.offset ?? 0),
      ),
    });
  });

  router.get("/:id", async (req, res) => {
    res.json(
      await files.job(
        res.locals.session.userId,
        documentIdSchema.parse(req.params.id),
      ),
    );
  });

  return router;
}
