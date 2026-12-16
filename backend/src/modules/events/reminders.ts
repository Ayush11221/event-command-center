import { Prisma } from "@prisma/client";
import { ApiError } from "../auth/errors.js";
import { accountActor, recordAudit } from "../auth/audit.js";
import { decryptContact } from "../auth/contact.js";
import type { AuthContext, AuthDependencies } from "../auth/http.js";
import {
  createAlertEmailTransport,
  type AlertEmailTransport,
} from "../certificate-delivery/sender.js";
import { lockManagementEvent } from "./management-command.js";

export const REMINDER_COOLDOWN_MS = 60 * 60 * 1000;

export function parseReminderBody(body: unknown): {
  customNote: string | null;
} {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new ApiError(400, "VALIDATION", "Expected a JSON object body");
  }
  const obj = body as Record<string, unknown>;
  const extra = Object.keys(obj).filter((k) => k !== "custom_note");
  if (extra.length > 0) {
    throw new ApiError(400, "VALIDATION", "Unexpected reminder body field");
  }
  const raw = obj.custom_note;
  if (raw === undefined || raw === null) {
    return { customNote: null };
  }
  if (typeof raw !== "string") {
    throw new ApiError(400, "VALIDATION", "Reminder note must be text");
  }
  const trimmed = raw.trim();
  if (trimmed.length > 500) {
    throw new ApiError(
      400,
      "VALIDATION",
      "Reminder note must be 500 characters or fewer",
    );
  }
  return { customNote: trimmed.length > 0 ? trimmed : null };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatReminderSchedule(
  startAt: Date | null,
  timeZone: string | null,
): string | null {
  if (!startAt) return null;
  try {
    return new Intl.DateTimeFormat("en-US", {
      dateStyle: "medium",
      timeStyle: "short",
      ...(timeZone ? { timeZone } : {}),
    }).format(startAt);
  } catch {
    return startAt.toISOString();
  }
}

/** Sends a one-click pre-event reminder email to verified registered account attendees. */
export async function sendEventReminder(
  deps: AuthDependencies,
  actor: AuthContext,
  eventId: string,
  rawBody: unknown,
  correlationId: string,
  transport?: AlertEmailTransport,
) {
  const { customNote } = parseReminderBody(rawBody);

  const prepared = await deps.db.$transaction(
    async (tx) => {
      const { event } = await lockManagementEvent(tx, actor, eventId);
      if (event.state !== "PUBLISHED" && event.state !== "LIVE") {
        throw new ApiError(
          409,
          "EVENT_STATE_NOT_ALLOWED",
          "Reminders can only be sent for published or live events.",
        );
      }

      const recent = await tx.auditEvent.findFirst({
        where: {
          eventId,
          action: "EVENT_REMINDER_SENT",
          outcome: "SUCCESS",
          createdAt: { gt: new Date(Date.now() - REMINDER_COOLDOWN_MS) },
        },
        select: { createdAt: true },
      });
      if (recent) {
        throw new ApiError(
          429,
          "REMINDER_COOLDOWN",
          "A reminder was already sent within the past hour.",
        );
      }

      const regs = await tx.registration.findMany({
        where: { eventId, state: "REGISTERED" },
        select: { id: true, userId: true },
      });

      const userIds = Array.from(
        new Set(regs.flatMap((r) => (r.userId ? [r.userId] : []))),
      );

      const emailByUserId = new Map<string, string>();
      if (userIds.length > 0) {
        const contacts = await tx.verifiedContact.findMany({
          where: { userId: { in: userIds }, type: "EMAIL" },
          orderBy: [{ verifiedAt: "desc" }, { id: "asc" }],
          select: { userId: true, encrypted: true },
        });
        for (const c of contacts) {
          if (!emailByUserId.has(c.userId)) {
            emailByUserId.set(c.userId, c.encrypted);
          }
        }
      }

      const seenEmails = new Set<string>();
      const recipients: string[] = [];
      for (const userId of userIds) {
        const encrypted = emailByUserId.get(userId);
        if (!encrypted) continue;
        try {
          const email = decryptContact(
            encrypted,
            deps.config.contactKey,
          ).trim();
          const lowered = email.toLowerCase();
          if (email && !seenEmails.has(lowered)) {
            seenEmails.add(lowered);
            recipients.push(email);
          }
        } catch {
          // Skip undecryptable legacy contact entries cleanly.
        }
      }

      const skippedCount = Math.max(0, regs.length - recipients.length);
      if (recipients.length === 0) {
        throw new ApiError(
          409,
          "NO_REMINDER_RECIPIENTS",
          "No registered attendees with a verified email were found for this event.",
        );
      }

      await recordAudit(tx, {
        actorKind: accountActor,
        actorUserId: actor.userId,
        eventId,
        action: "EVENT_REMINDER_SENT",
        outcome: "SUCCESS",
        correlationId,
        metadata: {
          recipient_count: recipients.length,
          skipped_count: skippedCount,
          has_custom_note: Boolean(customNote),
        },
      });

      return {
        event,
        recipients,
        skippedCount,
        totalRegistered: regs.length,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
  );

  const eventUrl = `${deps.frontendOrigin.replace(/\/+$/, "")}/events/${encodeURIComponent(prepared.event.id)}`;
  const schedule = formatReminderSchedule(
    prepared.event.startAt,
    prepared.event.timeZone,
  );
  const subject = `Reminder: ${prepared.event.name}`;
  const textLines = [
    `Reminder for ${prepared.event.name}`,
    ...(schedule
      ? [
          `Starts: ${schedule}${prepared.event.timeZone ? ` (${prepared.event.timeZone})` : ""}`,
        ]
      : []),
    ...(prepared.event.publicLocation
      ? [`Location: ${prepared.event.publicLocation}`]
      : []),
    ...(customNote ? ["", `Note from the organizer:`, customNote] : []),
    "",
    `View event details & your entry QR pass: ${eventUrl}`,
  ];
  const text = textLines.join("\n");

  const html = `
  <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:560px;margin:0 auto;padding:24px;background:#f4f4f1;color:#14161c;">
    <div style="background:#ffffff;border:1px solid #dcdcd6;border-radius:12px;padding:24px;">
      <p style="margin:0 0 8px;font-size:11px;font-weight:700;letter-spacing:0.08em;color:#5c5d68;text-transform:uppercase;">EVENT REMINDER</p>
      <h1 style="margin:0 0 12px;font-size:22px;line-height:1.25;color:#14161c;">${escapeHtml(prepared.event.name)}</h1>
      ${schedule ? `<p style="margin:0 0 6px;font-size:14px;color:#52535d;"><strong>Starts:</strong> ${escapeHtml(schedule)}${prepared.event.timeZone ? ` (${escapeHtml(prepared.event.timeZone)})` : ""}</p>` : ""}
      ${prepared.event.publicLocation ? `<p style="margin:0 0 14px;font-size:14px;color:#52535d;"><strong>Location:</strong> ${escapeHtml(prepared.event.publicLocation)}</p>` : ""}
      ${customNote ? `<div style="margin:16px 0;padding:12px 14px;border-left:3px solid #14161c;background:#f8f8f6;font-size:14px;line-height:1.5;color:#14161c;">${escapeHtml(customNote).replace(/\n/g, "<br/>")}</div>` : ""}
      <p style="margin:20px 0 0;">
        <a href="${escapeHtml(eventUrl)}" style="display:inline-block;padding:10px 16px;border-radius:8px;background:#14161c;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;">View event &amp; entry QR pass</a>
      </p>
    </div>
  </div>`.trim();

  const mailer = transport ?? createAlertEmailTransport(deps.config);
  let sentCount = 0;
  let failedCount = 0;

  for (let i = 0; i < prepared.recipients.length; i += 5) {
    const chunk = prepared.recipients.slice(i, i + 5);
    const outcomes = await Promise.all(
      chunk.map((recipient) =>
        mailer.send({
          recipient,
          subject,
          text,
          html,
        }),
      ),
    );
    for (const outcome of outcomes) {
      if (outcome === "SENT") sentCount += 1;
      else failedCount += 1;
    }
  }

  return {
    event_id: prepared.event.id,
    total_registered: prepared.totalRegistered,
    sent_count: sentCount,
    skipped_count: prepared.skippedCount,
    failed_count: failedCount,
  };
}
