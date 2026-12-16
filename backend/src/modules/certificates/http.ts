import express, { Router, type Request, type Response } from "express";
import {
  authenticate,
  requireCsrf,
  type AuthDependencies,
  type AuthContext,
} from "../auth/http.js";
import { ApiError, unavailable } from "../auth/errors.js";
import { recordAudit } from "../auth/audit.js";
import {
  auditActor,
  registrationIdentity,
  type Identity,
} from "../registrations/identity.js";
import { parseIdempotencyKey } from "../events/command-safety.js";
import { validateManagementEventId } from "../events/management-command.js";
import { staffScope } from "./access.js";
import {
  fonts,
  templates,
  normalizeName,
  selection,
  revokeReason,
} from "./contract.js";
import { TEMPLATE_CATALOG } from "./template-catalog.js";
import { FONT_CATALOG } from "./font-catalog.js";
import {
  candidateQuery,
  listCertificateCandidates,
  listCertificateEvents,
  previewStudioCertificate,
  studioPreviewRequest,
} from "./studio.js";
import {
  deleteStudioAsset,
  listStudioAssets,
  readStudioAssetBytes,
  uploadStudioAsset,
} from "./assets.js";
import { verifyPublicCertificate } from "./verify.js";
import { CertificateService } from "./service.js";

export function certificateRouter(
  deps: AuthDependencies,
  service: CertificateService,
) {
  const router = Router();
  const run =
    (
      owner: boolean,
      action: (
        req: Request,
        res: Response,
        identity?: Identity,
        actor?: AuthContext,
      ) => Promise<void>,
      options?: { allowQuery?: boolean; jsonLimit?: string },
    ) =>
    async (req: Request, res: Response) => {
      res.set({
        "Cache-Control": "private, no-store",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
      });
      let identity: Identity | undefined, actor: AuthContext | undefined;
      try {
        if (owner)
          identity = await registrationIdentity(
            req,
            deps,
            req.method === "POST",
          );
        else {
          actor = await authenticate(req, deps);
          if (req.method === "POST" || req.method === "DELETE")
            requireCsrf(req, actor, deps);
        }
        if (
          (!options?.allowQuery && Object.keys(req.query).length) ||
          ((req.method === "GET" || req.method === "DELETE") &&
            (req.headers["transfer-encoding"] ||
              Number(req.headers["content-length"] ?? 0) > 0))
        )
          throw new ApiError(
            400,
            "VALIDATION",
            "Query and read body fields are not supported",
          );
        if (req.method === "POST")
          await new Promise<void>((resolve, reject) =>
            express.json({ limit: options?.jsonLimit ?? "16kb", strict: true })(
              req,
              res,
              (error?: unknown) =>
                error
                  ? reject(new ApiError(400, "VALIDATION", "Invalid JSON body"))
                  : resolve(),
            ),
          );
        await action(req, res, identity, actor);
      } catch (error) {
        const known = error instanceof ApiError ? error : unavailable();
        try {
          await deps.db.$transaction((tx) =>
            recordAudit(tx, {
              ...(identity
                ? auditActor(identity)
                : {
                    actorKind: actor
                      ? ("ACCOUNT" as const)
                      : ("SYSTEM" as const),
                    actorUserId: actor?.userId,
                  }),
              action: "CERTIFICATE_ACTION_DENIED",
              outcome: "DENIED",
              correlationId: res.locals.correlationId,
              metadata: { code: known.code },
            }),
          );
        } catch {
          throw unavailable();
        }
        throw known;
      }
    };
  const regId = (req: Request) => {
    const id = String(req.params.registrationId);
    try {
      validateManagementEventId(id);
    } catch {
      throw new ApiError(
        404,
        "REGISTRATION_NOT_FOUND",
        "Registration not found",
      );
    }
    return id;
  };
  const ownerPath = "/registrations/:registrationId/certificate",
    staffPath = "/events/:eventId/registrations/:registrationId/certificate";
  const corr = (res: Response) => res.locals.correlationId as string;
  router.get(
    "/public/certificates/verify/:certificateNumber",
    async (req, res) => {
      res.set({
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
      });
      try {
        if (
          Object.keys(req.query).length ||
          req.headers["transfer-encoding"] ||
          Number(req.headers["content-length"] ?? 0) > 0
        ) {
          throw new ApiError(
            400,
            "VALIDATION",
            "Query and read body fields are not supported",
          );
        }
        const result = await verifyPublicCertificate(
          deps,
          String(req.params.certificateNumber),
        );
        res.json({ ...result, correlation_id: corr(res) });
      } catch (error) {
        if (error instanceof ApiError) throw error;
        throw unavailable();
      }
    },
  );
  router.get(
    "/certificate-studio/catalog",
    run(false, async (_req, res) => {
      res.json({
        templates: TEMPLATE_CATALOG,
        fonts: FONT_CATALOG.map((f) => ({
          font_id: f.font_id,
          family: f.family,
          category: f.category,
          weights: f.weights,
          woff2_path: f.woff2_path,
          sample_text: f.sample_text,
        })),
        correlation_id: corr(res),
      });
    }),
  );
  router.get(
    "/certificates/events",
    run(false, async (_req, res, _identity, actor) => {
      res.json({
        items: await listCertificateEvents(deps, actor!),
        correlation_id: corr(res),
      });
    }),
  );
  router.get(
    "/events/:eventId/certificate-candidates",
    run(
      false,
      async (req, res, _identity, actor) => {
        res.json({
          ...(await listCertificateCandidates(
            deps,
            actor!,
            String(req.params.eventId),
            candidateQuery(req.query as Record<string, unknown>),
            corr(res),
          )),
          correlation_id: corr(res),
        });
      },
      { allowQuery: true },
    ),
  );
  router.get(
    "/events/:eventId/certificate-assets",
    run(
      false,
      async (req, res, _identity, actor) => {
        const query = req.query as Record<string, unknown>;
        const extra = Object.keys(query).filter((k) => k !== "kind");
        if (extra.length) {
          throw new ApiError(400, "VALIDATION", "Unsupported query field");
        }
        const items = await listStudioAssets(
          deps,
          actor!,
          String(req.params.eventId),
          query.kind,
        );
        res.json({ items, correlation_id: corr(res) });
      },
      { allowQuery: true },
    ),
  );
  router.post(
    "/events/:eventId/certificate-assets",
    run(
      false,
      async (req, res, _identity, actor) => {
        const result = await uploadStudioAsset(
          deps,
          actor!,
          String(req.params.eventId),
          req.body,
          corr(res),
        );
        res
          .status(result.status)
          .json({ asset: result.asset, correlation_id: corr(res) });
      },
      { jsonLimit: "2mb" },
    ),
  );
  router.get(
    "/events/:eventId/certificate-assets/:assetId",
    run(false, async (req, res, _identity, actor) => {
      const asset = await readStudioAssetBytes(
        deps,
        actor!,
        String(req.params.eventId),
        String(req.params.assetId),
      );
      res
        .set({
          "Cache-Control": "private, max-age=3600",
          "Content-Disposition": "inline",
          "Content-Security-Policy": "sandbox",
        })
        .type(asset.mimeType)
        .send(Buffer.from(asset.bytes));
    }),
  );
  router.delete(
    "/events/:eventId/certificate-assets/:assetId",
    run(false, async (req, res, _identity, actor) => {
      const result = await deleteStudioAsset(
        deps,
        actor!,
        String(req.params.eventId),
        String(req.params.assetId),
        corr(res),
      );
      res.json({ ...result, correlation_id: corr(res) });
    }),
  );
  router.post(
    "/events/:eventId/certificate-preview",
    run(false, async (req, res, _identity, actor) => {
      const bytes = await previewStudioCertificate(
        service,
        actor!,
        String(req.params.eventId),
        studioPreviewRequest(req.body),
      );
      res
        .set(
          "Content-Disposition",
          'inline; filename="certificate-studio-preview.pdf"',
        )
        .type("application/pdf")
        .send(Buffer.from(bytes));
    }),
  );
  router.get(
    "/events/:eventId/certificate-templates",
    run(false, async (req, res, _identity, actor) => {
      const eventId = String(req.params.eventId);
      await deps.db.$transaction((tx) => staffScope(tx, actor!, eventId));
      res.json({
        event_id: eventId,
        templates: templates.map((template_id) => ({
          template_id,
          template_version: 1,
        })),
        fonts: fonts.map((font_id) => ({ font_id })),
        correlation_id: corr(res),
      });
    }),
  );
  router.get(
    ownerPath,
    run(true, async (req, res, identity) => {
      res.json({
        ...(await service.ownerStatus(identity!, regId(req), corr(res))),
        correlation_id: corr(res),
      });
    }),
  );
  router.post(
    ownerPath + "/recipient-name",
    run(true, async (req, res, identity) => {
      const result = await service.setName(
        identity!,
        regId(req),
        await normalizeName(req.body),
        parseIdempotencyKey(req.header("Idempotency-Key")),
        corr(res),
      );
      res
        .status(result.status)
        .json({ ...result.body, correlation_id: corr(res) });
    }),
  );
  router.get(
    ownerPath + "/artifact",
    run(true, async (req, res, identity) => {
      const artifact = await service.artifact(identity!, regId(req), corr(res));
      res
        .set(
          "Content-Disposition",
          `attachment; filename="certificate-${artifact.number}.pdf"`,
        )
        .type("application/pdf")
        .send(Buffer.from(artifact.bytes));
    }),
  );
  router.get(
    staffPath,
    run(false, async (req, res, _identity, actor) => {
      res.json({
        ...(await service.staffStatus(
          actor!,
          String(req.params.eventId),
          regId(req),
          corr(res),
        )),
        correlation_id: corr(res),
      });
    }),
  );
  router.post(
    staffPath + "/preview",
    run(false, async (req, res, _identity, actor) => {
      const bytes = await service.preview(
        actor!,
        String(req.params.eventId),
        regId(req),
        selection(req.body),
      );
      res
        .set(
          "Content-Disposition",
          'inline; filename="certificate-preview.pdf"',
        )
        .type("application/pdf")
        .send(Buffer.from(bytes));
    }),
  );
  router.post(
    staffPath,
    run(false, async (req, res, _identity, actor) => {
      const result = await service.issue(
        actor!,
        String(req.params.eventId),
        regId(req),
        selection(req.body),
        parseIdempotencyKey(req.header("Idempotency-Key")),
        corr(res),
      );
      res
        .status(result.status)
        .json({ ...result.body, correlation_id: corr(res) });
    }),
  );
  router.post(
    staffPath + "/revoke",
    run(false, async (req, res, _identity, actor) => {
      const result = await service.revoke(
        actor!,
        String(req.params.eventId),
        regId(req),
        revokeReason(req.body),
        parseIdempotencyKey(req.header("Idempotency-Key")),
        corr(res),
      );
      res
        .status(result.status)
        .json({ ...result.body, correlation_id: corr(res) });
    }),
  );
  return router;
}
