import { Prisma } from "@prisma/client";
import type { AuthContext, AuthDependencies } from "../auth/http.js";
import { ApiError } from "../auth/errors.js";
import { decryptContact } from "../auth/contact.js";
import { recordAudit } from "../auth/audit.js";
import { validateManagementEventId } from "../events/management-command.js";
import {
  activeEvent,
  maskEmail,
  missingRegistration,
  resolveRecipientName,
  staffScope,
} from "./access.js";
import { resolveStudioRenderAssets } from "./assets.js";
import { objectBody, selection } from "./contract.js";
import type { CertificateService } from "./service.js";

const uuidRe =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface CandidateQuery {
  filter: "all" | "ready" | "issued" | "failed" | "no_name";
  q: string;
  cursor?: string;
  limit: number;
}

export function candidateQuery(query: Record<string, unknown>): CandidateQuery {
  const allowedKeys = new Set(["filter", "q", "cursor", "limit"]);
  if (Object.keys(query).some((k) => !allowedKeys.has(k))) {
    throw new ApiError(400, "VALIDATION", "Unsupported query field");
  }
  const filter = query.filter === undefined ? "all" : query.filter;
  if (
    typeof filter !== "string" ||
    !["all", "ready", "issued", "failed", "no_name"].includes(filter)
  ) {
    throw new ApiError(400, "VALIDATION", "Invalid candidate filter");
  }
  const q = query.q === undefined ? "" : query.q;
  if (
    typeof q !== "string" ||
    [...q.trim()].length > 80 ||
    /[\p{Cc}\p{Cf}]/u.test(q)
  ) {
    throw new ApiError(400, "VALIDATION", "Invalid search query");
  }
  const cursor = query.cursor;
  if (
    cursor !== undefined &&
    (typeof cursor !== "string" || !uuidRe.test(cursor))
  ) {
    throw new ApiError(400, "VALIDATION", "Invalid candidate cursor");
  }
  const limitRaw = query.limit;
  if (
    limitRaw !== undefined &&
    (typeof limitRaw !== "string" ||
      !/^[1-9]\d*$/.test(limitRaw) ||
      Number(limitRaw) > 100)
  ) {
    throw new ApiError(400, "VALIDATION", "Invalid candidate limit");
  }
  return {
    filter: filter as CandidateQuery["filter"],
    q: q.trim().toLowerCase(),
    cursor: cursor?.toLowerCase(),
    limit: limitRaw === undefined ? 50 : Number(limitRaw),
  };
}

export function studioPreviewRequest(body: unknown) {
  const raw = objectBody(body, [
    "template_id",
    "template_version",
    "font_id",
    "customization",
    "registration_id",
    "preview_name",
  ]);
  const selected = selection({
    template_id: raw.template_id,
    template_version: raw.template_version,
    font_id: raw.font_id,
    ...(raw.customization !== undefined
      ? { customization: raw.customization }
      : {}),
  });
  let registration_id: string | null = null;
  if (raw.registration_id !== undefined && raw.registration_id !== null) {
    if (
      typeof raw.registration_id !== "string" ||
      !uuidRe.test(raw.registration_id)
    ) {
      throw new ApiError(400, "VALIDATION", "Invalid registration_id");
    }
    registration_id = raw.registration_id.toLowerCase();
  }
  let preview_name: string | null = null;
  if (raw.preview_name !== undefined && raw.preview_name !== null) {
    if (
      typeof raw.preview_name !== "string" ||
      [...raw.preview_name.trim()].length < 2 ||
      [...raw.preview_name.trim()].length > 100 ||
      /[\p{Cc}\p{Cf}<>]/u.test(raw.preview_name)
    ) {
      throw new ApiError(400, "VALIDATION", "Invalid preview_name");
    }
    preview_name = raw.preview_name.trim();
  }
  return { ...selected, registration_id, preview_name };
}

export async function listCertificateEvents(
  deps: AuthDependencies,
  actor: AuthContext,
) {
  return deps.db.$transaction(async (tx) => {
    const user = await tx.user.findUnique({
      where: { id: actor.userId },
      select: { organizerCapable: true },
    });
    const events = await tx.event.findMany({
      where: {
        state: { in: ["COMPLETED", "LIVE"] },
        OR: [
          ...(user?.organizerCapable ? [{ ownerUserId: actor.userId }] : []),
          {
            assignments: {
              some: {
                userId: actor.userId,
                role: "EVENT_ADMIN",
                revokedAt: null,
              },
            },
          },
        ],
      },
      select: {
        id: true,
        name: true,
        state: true,
        ownerUserId: true,
        startAt: true,
        endAt: true,
        timeZone: true,
      },
    });
    if (!events.length) return [];

    const ids = events.map((e) => e.id);
    const counts = await tx.$queryRaw<
      {
        event_id: string;
        checked_in_count: bigint;
        ready_count: bigint;
        issued_count: bigint;
        failed_delivery_count: bigint;
      }[]
    >`
      SELECT
        e.id AS event_id,
        (
          SELECT count(*) FROM "Registration" r
          WHERE r."eventId" = e.id AND r.state = 'REGISTERED'
            AND r."firstAcceptedCheckInAt" IS NOT NULL
        ) AS checked_in_count,
        (
          SELECT count(*) FROM "Registration" r
          WHERE r."eventId" = e.id AND r.state = 'REGISTERED'
            AND r."firstAcceptedCheckInAt" IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM "Certificate" c WHERE c."registrationId" = r.id)
        ) AS ready_count,
        (
          SELECT count(*) FROM "Certificate" c
          WHERE c."eventId" = e.id AND c.status = 'ISSUED'
        ) AS issued_count,
        (
          SELECT count(*) FROM "CertificateDelivery" d
          WHERE d."eventId" = e.id AND d.status IN ('FAILED', 'UNKNOWN')
        ) AS failed_delivery_count
      FROM "Event" e
      WHERE e.id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})
    `;
    const byEvent = new Map(counts.map((row) => [row.event_id, row]));

    // Completed events first (newest start date first), then Live events.
    events.sort((a, b) => {
      if (a.state !== b.state) return a.state === "COMPLETED" ? -1 : 1;
      const at = a.startAt?.getTime() ?? 0;
      const bt = b.startAt?.getTime() ?? 0;
      return bt - at || a.name.localeCompare(b.name);
    });

    return events.map((ev) => {
      const stat = byEvent.get(ev.id);
      return {
        event_id: ev.id,
        name: ev.name,
        state: ev.state as "LIVE" | "COMPLETED",
        relationship:
          ev.ownerUserId === actor.userId && user?.organizerCapable
            ? ("owned" as const)
            : ("assigned" as const),
        start_at: ev.startAt?.toISOString() ?? null,
        end_at: ev.endAt?.toISOString() ?? null,
        time_zone: ev.timeZone ?? null,
        checked_in_count: Number(stat?.checked_in_count ?? 0n),
        ready_count: Number(stat?.ready_count ?? 0n),
        issued_count: Number(stat?.issued_count ?? 0n),
        failed_delivery_count: Number(stat?.failed_delivery_count ?? 0n),
      };
    });
  });
}

export async function listCertificateCandidates(
  deps: AuthDependencies,
  actor: AuthContext,
  eventId: string,
  query: CandidateQuery,
  correlationId: string,
) {
  return deps.db.$transaction(async (tx) => {
    const { event } = await staffScope(tx, actor, eventId);
    const owner = await tx.user.findUnique({
      where: { id: actor.userId },
      select: { organizerCapable: true },
    });

    const registrations = await tx.registration.findMany({
      where: {
        eventId,
        state: "REGISTERED",
        firstAcceptedCheckInAt: { not: null },
      },
      orderBy: [{ firstAcceptedCheckInAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        userId: true,
        firstAcceptedCheckInAt: true,
        user: {
          select: {
            displayName: true,
            contacts: {
              where: { type: "EMAIL" },
              orderBy: [{ verifiedAt: "desc" }, { id: "asc" }],
              take: 1,
              select: { encrypted: true },
            },
          },
        },
      },
    });

    const regIds = registrations.map((r) => r.id);
    const [names, certs] = regIds.length
      ? await Promise.all([
          tx.certificateRecipientName.findMany({
            where: { registrationId: { in: regIds } },
            select: { registrationId: true, name: true },
          }),
          tx.certificate.findMany({
            where: { registrationId: { in: regIds } },
            select: {
              id: true,
              registrationId: true,
              certificateNumber: true,
              status: true,
              recipientName: true,
            },
          }),
        ])
      : [[], []];

    const nameMap = new Map(names.map((n) => [n.registrationId, n.name]));
    const certMap = new Map(certs.map((c) => [c.registrationId, c]));
    const certIds = certs.map((c) => c.id);
    const deliveries = certIds.length
      ? await tx.certificateDelivery.findMany({
          where: { certificateId: { in: certIds } },
          select: {
            certificateId: true,
            status: true,
            reasonCode: true,
          },
        })
      : [];
    const deliveryMap = new Map(deliveries.map((d) => [d.certificateId, d]));

    const rows = registrations.map((reg) => {
      const cert = certMap.get(reg.id);
      const delivery = cert ? deliveryMap.get(cert.id) : undefined;
      const ownerSet = nameMap.get(reg.id);
      const profileName = reg.user?.displayName?.trim() || null;
      const resolvedName = cert
        ? cert.recipientName
        : (ownerSet ?? profileName ?? null);
      const nameSource: "owner_set" | "account_profile" | "missing" = ownerSet
        ? "owner_set"
        : profileName
          ? "account_profile"
          : "missing";

      let masked: string | null = null;
      let deliverable = false;
      const enc = reg.user?.contacts[0]?.encrypted;
      if (enc) {
        try {
          masked = maskEmail(decryptContact(enc, deps.config.contactKey));
          deliverable = true;
        } catch {
          masked = null;
          deliverable = false;
        }
      }

      return {
        registration_id: reg.id,
        checked_in_at: reg.firstAcceptedCheckInAt!.toISOString(),
        resolved_recipient_name: resolvedName,
        name_source: nameSource,
        email_deliverable: deliverable,
        masked_email: masked,
        certificate_state: (cert?.status ?? "ELIGIBLE") as
          "ELIGIBLE" | "ISSUED" | "REVOKED",
        certificate_id: cert?.id ?? null,
        certificate_number: cert?.certificateNumber ?? null,
        delivery_status: (delivery?.status ?? null) as
          | "NOT_REQUIRED"
          | "PENDING"
          | "SENDING"
          | "SENT"
          | "FAILED"
          | "UNKNOWN"
          | null,
        delivery_reason_code: delivery?.reasonCode ?? null,
      };
    });

    const summary = {
      checked_in: rows.length,
      ready: rows.filter((r) => r.certificate_state === "ELIGIBLE").length,
      issued: rows.filter((r) => r.certificate_state === "ISSUED").length,
      failed_delivery: rows.filter(
        (r) =>
          r.delivery_status === "FAILED" || r.delivery_status === "UNKNOWN",
      ).length,
      missing_name: rows.filter((r) => r.name_source === "missing").length,
    };

    const filtered = rows.filter((row) => {
      if (query.filter === "ready" && row.certificate_state !== "ELIGIBLE")
        return false;
      if (query.filter === "issued" && row.certificate_state !== "ISSUED")
        return false;
      if (
        query.filter === "failed" &&
        row.delivery_status !== "FAILED" &&
        row.delivery_status !== "UNKNOWN"
      )
        return false;
      if (query.filter === "no_name" && row.name_source !== "missing")
        return false;
      if (query.q) {
        const matchName =
          row.resolved_recipient_name?.toLowerCase().includes(query.q) ?? false;
        const matchId = row.registration_id.toLowerCase().includes(query.q);
        const matchCert =
          row.certificate_number?.toLowerCase().includes(query.q) ?? false;
        if (!matchName && !matchId && !matchCert) return false;
      }
      return true;
    });

    let startIndex = 0;
    if (query.cursor) {
      const idx = filtered.findIndex((r) => r.registration_id === query.cursor);
      startIndex = idx >= 0 ? idx + 1 : filtered.length;
    }
    const page = filtered.slice(startIndex, startIndex + query.limit);
    const hasMore = startIndex + query.limit < filtered.length;
    const next_cursor = hasMore ? (page.at(-1)?.registration_id ?? null) : null;

    await recordAudit(tx, {
      actorKind: "ACCOUNT",
      actorUserId: actor.userId,
      eventId,
      action: "CERTIFICATE_CANDIDATES_VIEWED",
      outcome: "SUCCESS",
      correlationId,
      metadata: {
        filter: query.filter,
        returned_count: page.length,
      },
    });

    return {
      event: {
        event_id: event.id,
        name: event.name,
        state: event.state as "LIVE" | "COMPLETED",
        relationship:
          event.ownerUserId === actor.userId && owner?.organizerCapable
            ? ("owned" as const)
            : ("assigned" as const),
        start_at: event.startAt?.toISOString() ?? null,
        end_at: event.endAt?.toISOString() ?? null,
        time_zone: event.timeZone ?? null,
        checked_in_count: summary.checked_in,
        ready_count: summary.ready,
        issued_count: summary.issued,
        failed_delivery_count: summary.failed_delivery,
      },
      summary,
      items: page,
      next_cursor,
    };
  });
}

export async function previewStudioCertificate(
  service: CertificateService,
  actor: AuthContext,
  eventId: string,
  req: ReturnType<typeof studioPreviewRequest>,
) {
  validateManagementEventId(eventId);
  const snapshot = await service.deps.db.$transaction(async (tx) => {
    const { event } = await staffScope(tx, actor, eventId);
    activeEvent(event.state);
    let recipientName = req.preview_name ?? "Alexandria Morgan";
    if (req.registration_id) {
      const reg = await tx.registration.findFirst({
        where: { id: req.registration_id, eventId },
      });
      if (!reg) throw missingRegistration();
      const resolved = await resolveRecipientName(tx, req.registration_id);
      if (resolved) recipientName = resolved.name;
    }
    if (!event.startAt || !event.timeZone) {
      throw new ApiError(422, "VALIDATION", "Event schedule is unavailable");
    }
    const [clockRow] = await tx.$queryRaw<
      { now: Date }[]
    >`SELECT clock_timestamp() AS now`;
    return {
      event,
      recipientName,
      now: clockRow.now,
    };
  });

  const renderAssets = await resolveStudioRenderAssets(
    service.deps.db,
    eventId,
    req.customization,
  );

  return service.renderWith({
    template_id: req.template_id,
    template_version: req.template_version,
    font_id: req.font_id,
    ...(req.customization ? { customization: req.customization } : {}),
    ...renderAssets,
    recipientName: snapshot.recipientName,
    eventName: snapshot.event.name,
    eventStartAt: snapshot.event.startAt!.toISOString(),
    eventTimeZone: snapshot.event.timeZone!,
    issuedAt: snapshot.now.toISOString(),
    certificateNumber: "PREVIEW",
    preview: true,
  });
}
