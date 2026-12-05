import express from "express";
import type { Request, Response } from "express";
import { requireAuth, type AuthRequest } from "../src/middleware/auth.ts";
import {
  LockedEntityError,
  NotFoundEntityError,
  ValidationEntityError,
  bulkGpxRoutesAction,
  bulkLayoutsAction,
  bulkProductsAction,
  bulkThemesAction,
  bulkUploadedMarkersAction,
  createLayout,
  createProduct,
  createTheme,
  createUploadedMarker,
  deleteGpxRoute,
  deleteLayout,
  deleteProduct,
  deleteTheme,
  deleteUploadedMarker,
  duplicateGpxRoute,
  findGpxRouteXmlByLookup,
  getBootstrapCatalog,
  updateAppSettings,
  updateGpxRoute,
  updateLayout,
  updateProduct,
  updateTheme,
  updateUploadedMarker,
  upsertGpxRoute,
} from "../src/db/catalog.ts";

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function handleDbRouteError(res: Response, error: unknown, fallback: string) {
  if (error instanceof LockedEntityError) {
    res.status(423).json({
      error: error.message,
      locked: true,
      lockedIds: error.lockedIds,
    });
    return;
  }
  if (error instanceof NotFoundEntityError) {
    res.status(404).json({ error: error.message });
    return;
  }
  if (error instanceof ValidationEntityError) {
    res.status(400).json({ error: error.message });
    return;
  }
  console.error("[api/db] Error:", error);
  res.status(500).json({ error: fallback });
}

function parseBulkPayload(body: unknown): {
  action: "delete" | "lock" | "unlock";
  ids: string[];
  confirmLocked: boolean;
} {
  if (!isPlainRecord(body)) {
    throw new ValidationEntityError("Invalid bulk request payload.");
  }
  const action = body.action;
  if (action !== "delete" && action !== "lock" && action !== "unlock") {
    throw new ValidationEntityError(
      "Bulk action must be delete, lock, or unlock.",
    );
  }
  if (!Array.isArray(body.ids)) {
    throw new ValidationEntityError("ids must be an array of strings.");
  }
  const ids = body.ids
    .filter((id): id is string => typeof id === "string" && id.trim().length > 0)
    .map((id) => id.trim())
    .slice(0, 200);
  return {
    action,
    ids,
    confirmLocked: body.confirmLocked === true,
  };
}

function parseGpxAttachments(
  raw: unknown,
): Array<{ filename: string; name?: string; xml: string }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ filename: string; name?: string; xml: string }> = [];
  for (const item of raw.slice(0, 15)) {
    if (!isPlainRecord(item)) continue;
    const filename =
      typeof item.filename === "string" ? item.filename.trim() : "";
    const xml = typeof item.xml === "string" ? item.xml : "";
    const name = typeof item.name === "string" ? item.name.trim() : undefined;
    if (filename && xml) {
      out.push({ filename, name, xml });
    }
  }
  return out;
}

export function createDbRouter() {
  const router = express.Router();
  const smallJson = express.json({ limit: "2mb" });
  const largeJson = express.json({ limit: "15mb" });

  // Public catalog bootstrap (read-only)
  router.get("/bootstrap", async (_req: Request, res: Response) => {
    try {
      const catalog = await getBootstrapCatalog();
      res.setHeader("Cache-Control", "no-store");
      res.json(catalog);
    } catch (error) {
      handleDbRouteError(res, error, "Unable to load catalog from database.");
    }
  });

  // Public GPX XML fetch by id, filename, or stem match
  router.get("/gpx/:lookup", async (req: Request, res: Response) => {
    const lookup = String(req.params.lookup ?? "").trim();
    if (!lookup || lookup.length > 220 || lookup.includes("\0")) {
      res.status(400).json({ error: "Invalid GPX route identifier." });
      return;
    }
    try {
      const route = await findGpxRouteXmlByLookup(lookup);
      if (!route) {
        res.status(404).json({ error: "GPX route not found." });
        return;
      }
      res.setHeader("Content-Type", "application/gpx+xml; charset=utf-8");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cache-Control", "no-store");
      res.status(200).send(route.xml);
    } catch (error) {
      handleDbRouteError(res, error, "Unable to load GPX file.");
    }
  });

  // Settings
  router.put(
    "/settings",
    smallJson,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const body = req.body as {
          bleedInches?: unknown;
          defaultLayoutId?: unknown;
        };
        const updated = await updateAppSettings({
          ...(typeof body?.bleedInches === "number"
            ? { bleedInches: body.bleedInches }
            : {}),
          ...(typeof body?.defaultLayoutId === "string"
            ? { defaultLayoutId: body.defaultLayoutId }
            : {}),
        });
        res.json({ settings: updated });
      } catch (error) {
        handleDbRouteError(res, error, "Failed to update settings.");
      }
    },
  );

  // Themes
  router.post(
    "/themes",
    smallJson,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const body = req.body as Record<string, unknown>;
        if (
          !isPlainRecord(body) ||
          typeof body.id !== "string" ||
          !body.id.trim() ||
          typeof body.name !== "string" ||
          !body.name.trim() ||
          !isPlainRecord(body.colors)
        ) {
          throw new ValidationEntityError(
            "Theme requires id, name, and colors.",
          );
        }
        const saved = await createTheme({
          id: body.id.trim(),
          name: body.name.trim(),
          description:
            typeof body.description === "string" ? body.description : "",
          colors: body.colors,
          isLocked: body.isLocked === true,
        });
        res.status(201).json({ theme: saved });
      } catch (error) {
        handleDbRouteError(res, error, "Failed to create theme.");
      }
    },
  );

  router.post(
    "/themes/bulk",
    smallJson,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const { action, ids, confirmLocked } = parseBulkPayload(req.body);
        const result = await bulkThemesAction(action, ids, confirmLocked);
        res.json(result);
      } catch (error) {
        handleDbRouteError(res, error, "Bulk theme update failed.");
      }
    },
  );

  router.patch(
    "/themes/:id",
    smallJson,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const id = String(req.params.id ?? "").trim();
        const body = (req.body ?? {}) as Record<string, unknown>;
        const updated = await updateTheme(
          id,
          {
            ...(typeof body.name === "string" ? { name: body.name } : {}),
            ...(typeof body.description === "string"
              ? { description: body.description }
              : {}),
            ...(isPlainRecord(body.colors) ? { colors: body.colors } : {}),
            ...(typeof body.isLocked === "boolean"
              ? { isLocked: body.isLocked }
              : {}),
          },
          body.confirmLocked === true,
        );
        res.json({ theme: updated });
      } catch (error) {
        handleDbRouteError(res, error, "Failed to update theme.");
      }
    },
  );

  router.delete(
    "/themes/:id",
    smallJson,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const id = String(req.params.id ?? "").trim();
        const confirmLocked =
          (req.body as { confirmLocked?: unknown })?.confirmLocked === true ||
          req.query.confirmLocked === "true";
        const result = await deleteTheme(id, confirmLocked);
        res.json(result);
      } catch (error) {
        handleDbRouteError(res, error, "Failed to delete theme.");
      }
    },
  );

  // Layouts
  router.post(
    "/layouts",
    smallJson,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const body = req.body as Record<string, unknown>;
        if (
          !isPlainRecord(body) ||
          typeof body.id !== "string" ||
          !body.id.trim() ||
          typeof body.name !== "string" ||
          !body.name.trim()
        ) {
          throw new ValidationEntityError("Layout requires id and name.");
        }
        const saved = await createLayout({
          id: body.id.trim(),
          categoryId:
            typeof body.categoryId === "string" && body.categoryId.trim()
              ? body.categoryId.trim()
              : "custom",
          categoryName:
            typeof body.categoryName === "string" && body.categoryName.trim()
              ? body.categoryName.trim()
              : "Custom Templates",
          name: body.name.trim(),
          description:
            typeof body.description === "string" ? body.description : "",
          width: Number(body.width) || 18,
          height: Number(body.height) || 24,
          unit:
            body.unit === "px" || body.unit === "cm" || body.unit === "in"
              ? body.unit
              : "in",
          posterWidthCm: Number(body.posterWidthCm) || 45.72,
          posterHeightCm: Number(body.posterHeightCm) || 60.96,
          guides: Array.isArray(body.guides) ? body.guides : null,
          isLocked: body.isLocked === true,
        });
        res.status(201).json({ layout: saved });
      } catch (error) {
        handleDbRouteError(res, error, "Failed to save layout.");
      }
    },
  );

  router.post(
    "/layouts/bulk",
    smallJson,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const { action, ids, confirmLocked } = parseBulkPayload(req.body);
        const result = await bulkLayoutsAction(action, ids, confirmLocked);
        res.json(result);
      } catch (error) {
        handleDbRouteError(res, error, "Bulk layout update failed.");
      }
    },
  );

  router.patch(
    "/layouts/:id",
    smallJson,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const id = String(req.params.id ?? "").trim();
        const body = (req.body ?? {}) as Record<string, unknown>;
        const updated = await updateLayout(
          id,
          {
            ...(typeof body.name === "string" ? { name: body.name } : {}),
            ...(typeof body.description === "string"
              ? { description: body.description }
              : {}),
            ...(typeof body.categoryId === "string"
              ? { categoryId: body.categoryId }
              : {}),
            ...(typeof body.categoryName === "string"
              ? { categoryName: body.categoryName }
              : {}),
            ...(typeof body.isLocked === "boolean"
              ? { isLocked: body.isLocked }
              : {}),
          },
          body.confirmLocked === true,
        );
        res.json({ layout: updated });
      } catch (error) {
        handleDbRouteError(res, error, "Failed to update layout.");
      }
    },
  );

  router.delete(
    "/layouts/:id",
    smallJson,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const id = String(req.params.id ?? "").trim();
        const confirmLocked =
          (req.body as { confirmLocked?: unknown })?.confirmLocked === true ||
          req.query.confirmLocked === "true";
        const result = await deleteLayout(id, confirmLocked);
        res.json(result);
      } catch (error) {
        handleDbRouteError(res, error, "Failed to delete layout.");
      }
    },
  );

  // GPX Routes
  router.post(
    "/gpx",
    largeJson,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const body = req.body as Record<string, unknown>;
        if (!isPlainRecord(body)) {
          throw new ValidationEntityError("Invalid GPX payload.");
        }
        if (typeof body.duplicateFromId === "string" && body.duplicateFromId.trim()) {
          const duplicated = await duplicateGpxRoute(
            body.duplicateFromId.trim(),
            typeof body.name === "string" ? body.name : "",
          );
          res.status(201).json({ gpxRoute: duplicated });
          return;
        }
        if (
          typeof body.filename !== "string" ||
          typeof body.xml !== "string"
        ) {
          throw new ValidationEntityError(
            "GPX upload requires filename and xml.",
          );
        }
        const saved = await upsertGpxRoute({
          id: typeof body.id === "string" ? body.id : undefined,
          filename: body.filename,
          name: typeof body.name === "string" ? body.name : undefined,
          xml: body.xml,
          isLocked: body.isLocked === true,
        });
        res.status(201).json({ gpxRoute: saved });
      } catch (error) {
        handleDbRouteError(res, error, "Failed to save GPX route.");
      }
    },
  );

  router.post(
    "/gpx/bulk",
    smallJson,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const { action, ids, confirmLocked } = parseBulkPayload(req.body);
        const result = await bulkGpxRoutesAction(action, ids, confirmLocked);
        res.json(result);
      } catch (error) {
        handleDbRouteError(res, error, "Bulk GPX route update failed.");
      }
    },
  );

  router.patch(
    "/gpx/:id",
    smallJson,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const id = String(req.params.id ?? "").trim();
        const body = (req.body ?? {}) as Record<string, unknown>;
        const updated = await updateGpxRoute(
          id,
          {
            ...(typeof body.name === "string" ? { name: body.name } : {}),
            ...(typeof body.isLocked === "boolean"
              ? { isLocked: body.isLocked }
              : {}),
          },
          body.confirmLocked === true,
        );
        res.json({ gpxRoute: updated });
      } catch (error) {
        handleDbRouteError(res, error, "Failed to update GPX route.");
      }
    },
  );

  router.delete(
    "/gpx/:id",
    smallJson,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const id = String(req.params.id ?? "").trim();
        const confirmLocked =
          (req.body as { confirmLocked?: unknown })?.confirmLocked === true ||
          req.query.confirmLocked === "true";
        const result = await deleteGpxRoute(id, confirmLocked);
        res.json(result);
      } catch (error) {
        handleDbRouteError(res, error, "Failed to delete GPX route.");
      }
    },
  );

  // Uploaded Markers
  router.post(
    "/markers",
    express.json({ limit: "5mb" }),
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const body = req.body as Record<string, unknown>;
        if (
          !isPlainRecord(body) ||
          typeof body.id !== "string" ||
          !body.id.trim() ||
          typeof body.label !== "string" ||
          typeof body.svgDataUrl !== "string"
        ) {
          throw new ValidationEntityError(
            "Uploaded marker requires id, label, and svgDataUrl.",
          );
        }
        const saved = await createUploadedMarker({
          id: body.id.trim(),
          label: body.label,
          svgDataUrl: body.svgDataUrl,
          isLocked: body.isLocked === true,
        });
        res.status(201).json({ marker: saved });
      } catch (error) {
        handleDbRouteError(res, error, "Failed to save uploaded marker.");
      }
    },
  );

  router.post(
    "/markers/bulk",
    smallJson,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const { action, ids, confirmLocked } = parseBulkPayload(req.body);
        const result = await bulkUploadedMarkersAction(
          action,
          ids,
          confirmLocked,
        );
        res.json(result);
      } catch (error) {
        handleDbRouteError(res, error, "Bulk marker update failed.");
      }
    },
  );

  router.patch(
    "/markers/:id",
    smallJson,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const id = String(req.params.id ?? "").trim();
        const body = (req.body ?? {}) as Record<string, unknown>;
        const updated = await updateUploadedMarker(
          id,
          {
            ...(typeof body.label === "string" ? { label: body.label } : {}),
            ...(typeof body.isLocked === "boolean"
              ? { isLocked: body.isLocked }
              : {}),
          },
          body.confirmLocked === true,
        );
        res.json({ marker: updated });
      } catch (error) {
        handleDbRouteError(res, error, "Failed to update uploaded marker.");
      }
    },
  );

  router.delete(
    "/markers/:id",
    smallJson,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const id = String(req.params.id ?? "").trim();
        const confirmLocked =
          (req.body as { confirmLocked?: unknown })?.confirmLocked === true ||
          req.query.confirmLocked === "true";
        const result = await deleteUploadedMarker(id, confirmLocked);
        res.json(result);
      } catch (error) {
        handleDbRouteError(res, error, "Failed to delete uploaded marker.");
      }
    },
  );

  // Products
  router.post(
    "/products",
    largeJson,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const body = req.body as Record<string, unknown>;
        if (
          !isPlainRecord(body) ||
          typeof body.id !== "string" ||
          !body.id.trim() ||
          typeof body.name !== "string" ||
          !body.name.trim() ||
          !isPlainRecord(body.snapshot)
        ) {
          throw new ValidationEntityError(
            "Product requires id, name, and snapshot.",
          );
        }
        const saved = await createProduct({
          id: body.id.trim(),
          name: body.name.trim(),
          snapshot: body.snapshot,
          gpxAttachments: parseGpxAttachments(body.gpxAttachments),
          isLocked: body.isLocked === true,
        });
        res.status(201).json({ product: saved });
      } catch (error) {
        handleDbRouteError(res, error, "Failed to save product.");
      }
    },
  );

  router.post(
    "/products/bulk",
    smallJson,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const { action, ids, confirmLocked } = parseBulkPayload(req.body);
        const result = await bulkProductsAction(action, ids, confirmLocked);
        res.json(result);
      } catch (error) {
        handleDbRouteError(res, error, "Bulk product update failed.");
      }
    },
  );

  router.patch(
    "/products/:id",
    largeJson,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const id = String(req.params.id ?? "").trim();
        const body = (req.body ?? {}) as Record<string, unknown>;
        const updated = await updateProduct(
          id,
          {
            ...(typeof body.name === "string" ? { name: body.name } : {}),
            ...(isPlainRecord(body.snapshot)
              ? { snapshot: body.snapshot }
              : {}),
            ...(body.gpxAttachments !== undefined
              ? { gpxAttachments: parseGpxAttachments(body.gpxAttachments) }
              : {}),
            ...(typeof body.isLocked === "boolean"
              ? { isLocked: body.isLocked }
              : {}),
          },
          body.confirmLocked === true,
        );
        res.json({ product: updated });
      } catch (error) {
        handleDbRouteError(res, error, "Failed to update product.");
      }
    },
  );

  router.delete(
    "/products/:id",
    smallJson,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const id = String(req.params.id ?? "").trim();
        const confirmLocked =
          (req.body as { confirmLocked?: unknown })?.confirmLocked === true ||
          req.query.confirmLocked === "true";
        const result = await deleteProduct(id, confirmLocked);
        res.json(result);
      } catch (error) {
        handleDbRouteError(res, error, "Failed to delete product.");
      }
    },
  );

  return router;
}
