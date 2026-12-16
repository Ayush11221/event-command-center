import { Prisma } from "@prisma/client";
import type { AuthContext, AuthDependencies } from "../auth/http.js";
import { ApiError } from "../auth/errors.js";
import { decryptContact } from "../auth/contact.js";
import { lockManagementEvent } from "../events/management-command.js";
import { recordAudit } from "../auth/audit.js";
import {
  ScopedCursor,
  queryFields,
  page,
  utc,
  uuid,
  invalid,
} from "../events/scoped-cursor.js";
export const targetTypes = [
  "EVENT",
  "GATE",
  "USER",
  "REGISTRATION",
  "CREDENTIAL",
  "SCAN_DECISION",
  "PRIVATE_ACCESS_LINK",
  "CERTIFICATE",
  "CERTIFICATE_ISSUE_WORK",
  "CERTIFICATE_BATCH",
  "CERTIFICATE_DELIVERY",
  "VOLUNTEER_TASK",
  "UNKNOWN",
];
const mapping: [string, string, string[]][] = [
  [
    "EVENT",
    "eventId",
    [
      "EVENT_CREATED",
      "EVENT_UPDATED",
      "EVENT_TRANSITIONED",
      "EVENT_RESULTS_VIEWED",
      "AUDIT_SEARCHED",
    ],
  ],
  ["GATE", "gate_id", ["GATE_CREATED"]],
  ["USER", "targetUserId", ["STAFF_GRANTED", "STAFF_REVOKED"]],
  [
    "PRIVATE_ACCESS_LINK",
    "link_id",
    ["PRIVATE_LINK_ISSUED", "PRIVATE_LINK_REISSUED", "PRIVATE_LINK_REVOKED"],
  ],
  [
    "REGISTRATION",
    "registration_id",
    [
      "REGISTRATION_CREATED",
      "REGISTRATION_CANCELLED",
      "REGISTRATION_VIEWED",
      "CERTIFICATE_STATUS_VIEWED",
      "CERTIFICATE_NAME_SET",
      "CERTIFICATE_NAME_CHANGED",
    ],
  ],
  ["CREDENTIAL", "credential_id", ["CREDENTIAL_VIEWED"]],
  ["SCAN_DECISION", "scan_decision_id", ["SCAN_CHECK_IN", "SCAN_CHECK_OUT"]],
  [
    "CERTIFICATE",
    "certificate_id",
    ["CERTIFICATE_ARTIFACT_VIEWED", "CERTIFICATE_REVOKED"],
  ],
  [
    "CERTIFICATE_ISSUE_WORK",
    "issue_work_id",
    [
      "CERTIFICATE_ISSUE_REQUESTED",
      "CERTIFICATE_ISSUED",
      "CERTIFICATE_GENERATION_FAILED",
      "CERTIFICATE_GENERATION_RECOVERY_REQUESTED",
      "CERTIFICATE_GENERATION_CLAIMED",
      "CERTIFICATE_GENERATION_RETRY_SCHEDULED",
    ],
  ],
  [
    "CERTIFICATE_BATCH",
    "batch_id",
    [
      "CERTIFICATE_BATCH_ACCEPTED",
      "CERTIFICATE_BATCH_COMPLETED",
      "CERTIFICATE_BATCH_ITEM_FAILED",
      "CERTIFICATE_BATCH_ISSUE_REQUESTED",
    ],
  ],
  [
    "CERTIFICATE_DELIVERY",
    "delivery_id",
    [
      "CERTIFICATE_DELIVERY_REQUESTED",
      "CERTIFICATE_DELIVERY_RETRY_REQUESTED",
      "CERTIFICATE_DELIVERY_SUBMISSION_AUTHORIZED",
      "CERTIFICATE_DELIVERY_OUTCOME",
    ],
  ],
  [
    "VOLUNTEER_TASK",
    "task_id",
    [
      "VOLUNTEER_TASK_CREATED",
      "VOLUNTEER_TASK_UPDATED",
      "VOLUNTEER_TASK_REASSIGNED",
      "VOLUNTEER_TASK_STATUS_CHANGED",
      "VOLUNTEER_TASK_CANCELLED",
    ],
  ],
];
export function auditQuery(query: Record<string, unknown>) {
  queryFields(query, [
    "actor",
    "action",
    "target_type",
    "outcome",
    "from",
    "to",
    "cursor",
    "limit",
  ]);
  const pagination = page(query);
  const actor = query.actor as string | undefined;
  if (
    actor !== undefined &&
    !uuid.test(actor) &&
    actor !== "SYSTEM" &&
    actor !== "GUEST"
  )
    invalid("actor");
  for (const [field, max] of [
    ["action", 80],
    ["outcome", 24],
  ] as const)
    if (
      query[field] !== undefined &&
      (typeof query[field] !== "string" ||
        !/^[A-Z][A-Z0-9_]*$/.test(query[field]) ||
        query[field].length > max)
    )
      invalid(field);
  if (
    query.target_type !== undefined &&
    !targetTypes.includes(query.target_type as string)
  )
    invalid("target_type");
  const from = query.from === undefined ? null : utc(query.from, "from"),
    to = query.to === undefined ? null : utc(query.to, "to");
  if (from && to && from >= to) invalid("to");
  return {
    ...pagination,
    filters: {
      actor: actor ? (uuid.test(actor) ? actor.toLowerCase() : actor) : null,
      action: (query.action as string) ?? null,
      target_type: (query.target_type as string) ?? null,
      outcome: (query.outcome as string) ?? null,
      from: from?.toISOString() ?? null,
      to: to?.toISOString() ?? null,
    },
  };
}
export async function searchAudit(
  deps: AuthDependencies,
  actor: AuthContext,
  eventId: string,
  query: Record<string, unknown>,
  correlationId: string,
) {
  const q = auditQuery(query),
    f = q.filters;
  return deps.db.$transaction(async (tx) => {
    await lockManagementEvent(tx, actor, eventId);
    const cursor = new ScopedCursor(
        "AUDIT",
        actor.userId,
        eventId,
        f,
        deps.config.contactKey,
      ),
      boundary = cursor.decode(q.cursor);
    const typeCases = mapping.map(
      ([type, , actions]) =>
        Prisma.sql`WHEN action IN (${Prisma.join(actions)}) THEN ${type}`,
    );
    const idCases = mapping.map(
      ([, key, actions]) =>
        Prisma.sql`WHEN action IN (${Prisma.join(actions)}) THEN ${key === "eventId" ? Prisma.sql`"eventId"::text` : key === "targetUserId" ? Prisma.sql`"targetUserId"::text` : Prisma.sql`metadata->>${key}`}`,
    );
    const filters: Prisma.Sql[] = [Prisma.sql`TRUE`];
    if (f.actor)
      filters.push(
        uuid.test(f.actor)
          ? Prisma.sql`"actorUserId"=${f.actor}::uuid`
          : Prisma.sql`"actorKind"::text=${f.actor}`,
      );
    if (f.action) filters.push(Prisma.sql`action=${f.action}`);
    if (f.outcome) filters.push(Prisma.sql`outcome=${f.outcome}`);
    if (f.target_type) filters.push(Prisma.sql`target_type=${f.target_type}`);
    if (f.from) filters.push(Prisma.sql`"createdAt">=${new Date(f.from)}`);
    if (f.to) filters.push(Prisma.sql`"createdAt"<${new Date(f.to)}`);
    if (boundary)
      filters.push(
        Prisma.sql`("createdAt",id)<(${new Date(boundary.last_at)},${boundary.last_id}::uuid)`,
      );
    const rows = await tx.$queryRaw<
      {
        id: string;
        eventId: string;
        actorKind: "ACCOUNT" | "GUEST" | "SYSTEM";
        actorUserId: string | null;
        action: string;
        outcome: string;
        createdAt: Date;
        correlationId: string;
        target_type: string;
        target_id: string | null;
      }[]
    >(Prisma.sql`
      WITH mapped AS (SELECT id,"eventId","actorKind","actorUserId",action,outcome,"createdAt","correlationId",
        CASE ${Prisma.join(typeCases, " ")} ELSE 'UNKNOWN' END AS kind,
        CASE ${Prisma.join(idCases, " ")} ELSE NULL END AS raw_target
        FROM "AuditEvent" WHERE "eventId"=${eventId}::uuid),
      evidence AS (SELECT *,CASE WHEN raw_target ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN kind ELSE 'UNKNOWN' END AS target_type,
        CASE WHEN raw_target ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN raw_target::uuid ELSE NULL END AS target_id FROM mapped)
      SELECT id,"eventId","actorKind","actorUserId",action,outcome,"createdAt","correlationId",target_type,target_id
      FROM evidence WHERE ${Prisma.join(filters, " AND ")} ORDER BY "createdAt" DESC,id DESC LIMIT ${q.limit + 1}`);
    const selected = rows.slice(0, q.limit),
      last = selected.at(-1);
    await recordAudit(tx, {
      actorKind: "ACCOUNT",
      actorUserId: actor.userId,
      eventId,
      action: "AUDIT_SEARCHED",
      outcome: "ACCEPTED",
      correlationId,
      metadata: { filters: f, result_count: selected.length },
    });
    return {
      items: selected.map((row) => ({
        id: row.id,
        event_id: row.eventId,
        actor: { kind: row.actorKind, id: row.actorUserId },
        action: row.action,
        target_type: row.target_type,
        target_id: row.target_id,
        outcome: row.outcome,
        occurred_at: row.createdAt.toISOString(),
        correlation_id: row.correlationId,
      })),
      next_cursor:
        rows.length > q.limit && last
          ? cursor.encode({
              last_at: last.createdAt.toISOString(),
              last_id: last.id,
            })
          : null,
    };
  });
}

export interface AuditPersonSummary {
  role_label?: string;
  kind: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  organization: string | null;
  affiliation_id: string | null;
}

export interface AuditEventDetail {
  id: string;
  event_id: string;
  action: string;
  outcome: string;
  target_type: string;
  occurred_at: string;
  actor: AuditPersonSummary;
  subject_person: AuditPersonSummary | null;
  details: { label: string; value: string }[];
}

function readMetaUuid(
  metadata: Prisma.JsonValue | null,
  key: string,
): string | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata))
    return null;
  const val = (metadata as Record<string, unknown>)[key];
  return typeof val === "string" && uuid.test(val) ? val : null;
}

function readMetaString(
  metadata: Prisma.JsonValue | null,
  key: string,
): string | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata))
    return null;
  const val = (metadata as Record<string, unknown>)[key];
  return typeof val === "string" && val.trim().length > 0 ? val.trim() : null;
}

function formatEnumLabel(value: string): string {
  return value
    .toLowerCase()
    .split("_")
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : ""))
    .join(" ");
}

async function loadPersonSummary(
  tx: Prisma.TransactionClient,
  userId: string | null,
  kind: string,
  contactKey: Buffer,
  roleLabel?: string,
  fallbackName?: string | null,
): Promise<AuditPersonSummary> {
  if (!userId) {
    return {
      ...(roleLabel ? { role_label: roleLabel } : {}),
      kind,
      name: fallbackName ?? null,
      email: null,
      phone: null,
      organization: null,
      affiliation_id: null,
    };
  }
  const user = await tx.user.findUnique({
    where: { id: userId },
    select: {
      displayName: true,
      profilePhone: true,
      organization: true,
      affiliationId: true,
      contacts: {
        select: { type: true, encrypted: true },
        orderBy: { verifiedAt: "desc" },
      },
    },
  });
  if (!user) {
    return {
      ...(roleLabel ? { role_label: roleLabel } : {}),
      kind,
      name: fallbackName ?? null,
      email: null,
      phone: null,
      organization: null,
      affiliation_id: null,
    };
  }
  let email: string | null = null;
  let verifiedPhone: string | null = null;
  for (const c of user.contacts) {
    try {
      const plain = decryptContact(c.encrypted, contactKey);
      if (c.type === "EMAIL" && !email) email = plain;
      if (c.type === "PHONE" && !verifiedPhone) verifiedPhone = plain;
    } catch {
      /* Skip unreadable encrypted contact without failing detail view */
    }
  }
  return {
    ...(roleLabel ? { role_label: roleLabel } : {}),
    kind,
    name: user.displayName ?? fallbackName ?? null,
    email,
    phone: user.profilePhone ?? verifiedPhone ?? null,
    organization: user.organization ?? null,
    affiliation_id: user.affiliationId ?? null,
  };
}

export async function getAuditEventDetails(
  deps: AuthDependencies,
  actor: AuthContext,
  eventId: string,
  auditId: string,
): Promise<AuditEventDetail> {
  if (!uuid.test(auditId)) invalid("auditId");
  return deps.db.$transaction(async (tx) => {
    const { event } = await lockManagementEvent(tx, actor, eventId);
    const gateLabel = (id: string | null) => {
      if (!id) return null;
      const idx = event.gates.findIndex((g) => g.id === id);
      return idx >= 0 ? `Gate ${idx + 1}` : "Entry gate";
    };
    const row = await tx.auditEvent.findFirst({
      where: { id: auditId, eventId },
      select: {
        id: true,
        eventId: true,
        actorKind: true,
        actorUserId: true,
        targetUserId: true,
        action: true,
        outcome: true,
        createdAt: true,
        metadata: true,
      },
    });
    if (!row) {
      throw new ApiError(
        404,
        "AUDIT_EVENT_NOT_FOUND",
        "Activity record not found for this event",
      );
    }

    const mapped = mapping.find(([, , actions]) =>
      actions.includes(row.action),
    );
    const targetType = mapped ? mapped[0] : "UNKNOWN";

    const actorPerson = await loadPersonSummary(
      tx,
      row.actorUserId,
      row.actorKind,
      deps.config.contactKey,
      "Performed by",
    );

    let subjectPerson: AuditPersonSummary | null = null;
    const details: { label: string; value: string }[] = [];

    if (row.action === "SCAN_CHECK_IN" || row.action === "SCAN_CHECK_OUT") {
      const scanDecisionId = readMetaUuid(row.metadata, "scan_decision_id");
      const gateId = readMetaUuid(row.metadata, "gate_id");
      const scan = scanDecisionId
        ? await tx.scanDecision.findFirst({
            where: { id: scanDecisionId, eventId },
            select: {
              id: true,
              gateId: true,
              decision: true,
              direction: true,
              reason: true,
              registration: {
                select: {
                  id: true,
                  userId: true,
                  guestIdentityId: true,
                  state: true,
                },
              },
            },
          })
        : null;
      const resolvedGateName = gateLabel(scan?.gateId ?? gateId);
      const isExit =
        row.action === "SCAN_CHECK_OUT" || scan?.direction === "CHECK_OUT";
      details.push({
        label: "Movement",
        value: isExit ? "Gate exit (Check-out)" : "Gate entry (Check-in)",
      });
      if (resolvedGateName) {
        details.push({ label: "Gate", value: resolvedGateName });
      }
      details.push({
        label: "Decision",
        value: formatEnumLabel(scan?.decision ?? row.outcome),
      });
      const reason = scan?.reason ?? readMetaString(row.metadata, "reason");
      if (reason) {
        details.push({ label: "Reason", value: formatEnumLabel(reason) });
      }
      if (scan?.registration) {
        const certName = await tx.certificateRecipientName.findUnique({
          where: { registrationId: scan.registration.id },
          select: { name: true },
        });
        details.push({
          label: "Registration status",
          value: formatEnumLabel(scan.registration.state),
        });
        subjectPerson = await loadPersonSummary(
          tx,
          scan.registration.userId,
          scan.registration.userId ? "ACCOUNT" : "GUEST",
          deps.config.contactKey,
          "Attendee",
          certName?.name ?? null,
        );
      }
    } else if (row.action === "GATE_CREATED") {
      const gateId = readMetaUuid(row.metadata, "gate_id");
      details.push({
        label: "Gate",
        value: gateLabel(gateId) ?? "Entry gate",
      });
      details.push({ label: "Event", value: event.name });
    } else if (row.action.startsWith("VOLUNTEER_TASK_")) {
      const taskId = readMetaUuid(row.metadata, "task_id");
      const task = taskId
        ? await tx.volunteerTask.findFirst({
            where: { id: taskId, eventId },
            select: {
              title: true,
              status: true,
              location: true,
              assignedVolunteerId: true,
              startsAt: true,
              endsAt: true,
              cancellationReason: true,
            },
          })
        : null;
      if (task) {
        details.push({ label: "Task", value: task.title });
        details.push({
          label: "Current status",
          value: formatEnumLabel(task.status),
        });
        if (task.location) {
          details.push({ label: "Location", value: task.location });
        }
        if (task.cancellationReason) {
          details.push({
            label: "Cancellation reason",
            value: task.cancellationReason,
          });
        }
        subjectPerson = await loadPersonSummary(
          tx,
          task.assignedVolunteerId,
          "ACCOUNT",
          deps.config.contactKey,
          "Assigned volunteer",
        );
      }
    } else if (
      row.action === "REGISTRATION_CREATED" ||
      row.action === "REGISTRATION_CANCELLED" ||
      row.action === "CERTIFICATE_NAME_SET" ||
      row.action === "CERTIFICATE_NAME_CHANGED"
    ) {
      const regId = readMetaUuid(row.metadata, "registration_id");
      const reg = regId
        ? await tx.registration.findFirst({
            where: { id: regId, eventId },
            select: {
              id: true,
              userId: true,
              state: true,
              firstAcceptedCheckInAt: true,
            },
          })
        : null;
      if (reg) {
        const certName = await tx.certificateRecipientName.findUnique({
          where: { registrationId: reg.id },
          select: { name: true },
        });
        details.push({
          label: "Registration status",
          value: formatEnumLabel(reg.state),
        });
        details.push({
          label: "Gate check-in",
          value: reg.firstAcceptedCheckInAt
            ? "Checked in"
            : "Not checked in yet",
        });
        subjectPerson = await loadPersonSummary(
          tx,
          reg.userId,
          reg.userId ? "ACCOUNT" : "GUEST",
          deps.config.contactKey,
          "Attendee",
          certName?.name ?? null,
        );
      }
    } else if (
      row.action === "STAFF_GRANTED" ||
      row.action === "STAFF_REVOKED"
    ) {
      const targetUserId =
        row.targetUserId ?? readMetaUuid(row.metadata, "target_user_id");
      const role = readMetaString(row.metadata, "role");
      const gateId = readMetaUuid(row.metadata, "gate_id");
      const resolvedGateName = gateLabel(gateId);
      if (role) details.push({ label: "Role", value: formatEnumLabel(role) });
      if (resolvedGateName) {
        details.push({ label: "Assigned gate", value: resolvedGateName });
      }
      if (targetUserId) {
        subjectPerson = await loadPersonSummary(
          tx,
          targetUserId,
          "ACCOUNT",
          deps.config.contactKey,
          "Team member",
        );
      }
    } else if (row.action.startsWith("CERTIFICATE_")) {
      const certId = readMetaUuid(row.metadata, "certificate_id");
      const workId = readMetaUuid(row.metadata, "issue_work_id");
      const batchId = readMetaUuid(row.metadata, "batch_id");
      const cert = certId
        ? await tx.certificate.findFirst({
            where: { id: certId, eventId },
            select: {
              certificateNumber: true,
              recipientName: true,
              status: true,
              templateId: true,
              registrationId: true,
            },
          })
        : null;
      if (cert) {
        details.push({
          label: "Certificate ID",
          value: cert.certificateNumber,
        });
        details.push({
          label: "Certificate status",
          value: formatEnumLabel(cert.status),
        });
        details.push({
          label: "Template",
          value: formatEnumLabel(cert.templateId),
        });
        const reg = await tx.registration.findFirst({
          where: { id: cert.registrationId, eventId },
          select: { userId: true },
        });
        subjectPerson = await loadPersonSummary(
          tx,
          reg?.userId ?? null,
          reg?.userId ? "ACCOUNT" : "GUEST",
          deps.config.contactKey,
          "Recipient",
          cert.recipientName,
        );
      } else if (workId) {
        const work = await tx.certificateIssueWork.findFirst({
          where: { id: workId, eventId },
          select: {
            recipientName: true,
            status: true,
            templateId: true,
            registrationId: true,
          },
        });
        if (work) {
          details.push({
            label: "Issue status",
            value: formatEnumLabel(work.status),
          });
          details.push({
            label: "Template",
            value: formatEnumLabel(work.templateId),
          });
          const reg = await tx.registration.findFirst({
            where: { id: work.registrationId, eventId },
            select: { userId: true },
          });
          subjectPerson = await loadPersonSummary(
            tx,
            reg?.userId ?? null,
            reg?.userId ? "ACCOUNT" : "GUEST",
            deps.config.contactKey,
            "Recipient",
            work.recipientName,
          );
        }
      } else if (batchId) {
        const batch = await tx.certificateBatch.findFirst({
          where: { id: batchId, eventId },
          select: { templateId: true, fontId: true },
        });
        if (batch) {
          details.push({
            label: "Template",
            value: formatEnumLabel(batch.templateId),
          });
          details.push({ label: "Font", value: formatEnumLabel(batch.fontId) });
        }
      }
    } else if (row.action.startsWith("EVENT_")) {
      details.push({ label: "Event", value: event.name });
      const toState = readMetaString(row.metadata, "to_state");
      const fromState = readMetaString(row.metadata, "from_state");
      if (fromState && toState) {
        details.push({
          label: "Status change",
          value: `${formatEnumLabel(fromState)} → ${formatEnumLabel(toState)}`,
        });
      } else {
        details.push({
          label: "Current status",
          value: formatEnumLabel(event.state),
        });
      }
    } else {
      details.push({ label: "Event", value: event.name });
    }

    return {
      id: row.id,
      event_id: eventId,
      action: row.action,
      outcome: row.outcome,
      target_type: targetType,
      occurred_at: row.createdAt.toISOString(),
      actor: actorPerson,
      subject_person: subjectPerson,
      details,
    };
  });
}
