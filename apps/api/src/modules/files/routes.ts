import { Router } from "express";
import { z } from "zod";
import { fileUploadSchema } from "@policydiff/contracts";
import { requireAuth } from "../../middleware/auth.js";
import type { AuthService } from "../auth/service.js";
import type { FilesService } from "./service.js";

const fileIdSchema = z.uuid();

export function filesRoutes(auth: AuthService, files: FilesService): Router {
  const router = Router();
  router.use(requireAuth(auth));

  router.get("/", async (_req, res) => {
    const items = await files.list(res.locals.session.userId);
    res.json({ files: items });
  });

  router.post("/", async (req, res) => {
    const input = fileUploadSchema.parse(req.body);
    const file = await files.upload(
      res.locals.session.userId,
      input.name,
      input.content,
    );
    res.status(201).json({ file, message: "PDF uploaded." });
  });

  router.delete("/:id", async (req, res) => {
    const documentId = fileIdSchema.parse(req.params.id);
    await files.remove(res.locals.session.userId, documentId);
    res.status(204).end();
  });

  return router;
}
