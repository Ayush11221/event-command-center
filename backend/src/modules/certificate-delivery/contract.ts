import { ApiError } from "../auth/errors.js";
import { objectBody, selection } from "../certificates/contract.js";
import { validateEmailBody, validateEmailSubject } from "./email-template.js";

export const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeRecipientOverrides(
  raw: unknown,
  allowedIds: Set<string>,
): Record<string, string> | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new ApiError(400, "VALIDATION", "Invalid recipient overrides", {
      details: { field: "recipient_overrides" },
    });
  }
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length > 100) {
    throw new ApiError(400, "VALIDATION", "Too many recipient overrides", {
      details: { field: "recipient_overrides" },
    });
  }
  const normalized: Record<string, string> = {};
  for (const [key, value] of entries) {
    const id = key.toLowerCase();
    if (!uuid.test(id) || !allowedIds.has(id)) {
      throw new ApiError(
        400,
        "VALIDATION",
        "Override key must match a selected registration ID",
        { details: { field: "recipient_overrides" } },
      );
    }
    if (typeof value !== "string") {
      throw new ApiError(400, "VALIDATION", "Invalid recipient override name", {
        details: { field: "recipient_overrides" },
      });
    }
    const clean = value.normalize("NFC").trim();
    if ([...clean].length < 2 || [...clean].length > 100) {
      throw new ApiError(
        400,
        "VALIDATION",
        "Recipient name must contain 2–100 characters",
        { details: { field: "recipient_overrides" } },
      );
    }
    if (
      !/^[\p{Script=Latin} '\u2018\u2019.\-]+$/u.test(clean) ||
      !/\p{L}/u.test(clean)
    ) {
      throw new ApiError(
        422,
        "NAME_NOT_RENDERABLE",
        "Use supported Latin letters and name punctuation",
        { details: { field: "recipient_overrides" } },
      );
    }
    normalized[id] = clean;
  }
  return Object.keys(normalized).length ? normalized : undefined;
}

export function batchRequest(value: unknown) {
  const body = objectBody(value, [
    "registration_ids",
    "template_id",
    "template_version",
    "font_id",
    "customization",
    "email_subject",
    "email_body",
    "reply_to_organizer",
    "recipient_overrides",
  ]);
  const ids = body.registration_ids;
  if (
    !Array.isArray(ids) ||
    ids.length < 1 ||
    ids.length > 100 ||
    ids.some((id) => typeof id !== "string" || !uuid.test(id)) ||
    new Set(ids.map((id) => (id as string).toLowerCase())).size !== ids.length
  )
    throw new ApiError(
      422,
      "VALIDATION",
      "Select 1–100 distinct registration IDs",
    );
  const selected = selection({
    template_id: body.template_id,
    template_version: body.template_version,
    font_id: body.font_id,
    ...(body.customization !== undefined
      ? { customization: body.customization }
      : {}),
  });
  const email_subject = validateEmailSubject(body.email_subject);
  const email_body = validateEmailBody(body.email_body);
  let reply_to_organizer: boolean | undefined;
  if (body.reply_to_organizer !== undefined) {
    if (typeof body.reply_to_organizer !== "boolean") {
      throw new ApiError(400, "VALIDATION", "Invalid reply_to_organizer flag", {
        details: { field: "reply_to_organizer" },
      });
    }
    reply_to_organizer = body.reply_to_organizer;
  }
  const normalizedIds = ids.map((id) => (id as string).toLowerCase());
  const recipient_overrides = normalizeRecipientOverrides(
    body.recipient_overrides,
    new Set(normalizedIds),
  );
  return {
    ...selected,
    registration_ids: normalizedIds,
    ...(email_subject !== undefined ? { email_subject } : {}),
    ...(email_body !== undefined ? { email_body } : {}),
    ...(reply_to_organizer !== undefined ? { reply_to_organizer } : {}),
    ...(recipient_overrides ? { recipient_overrides } : {}),
  };
}
export function itemQuery(query: Record<string, unknown>) {
  if (
    Object.keys(query).some((key) => key !== "limit" && key !== "cursor") ||
    (query.cursor !== undefined &&
      (typeof query.cursor !== "string" || !uuid.test(query.cursor))) ||
    (query.limit !== undefined &&
      (typeof query.limit !== "string" ||
        !/^[1-9]\d*$/.test(query.limit) ||
        Number(query.limit) > 100))
  )
    throw new ApiError(400, "VALIDATION", "Invalid pagination query");
  return {
    cursor: query.cursor as string | undefined,
    limit: query.limit === undefined ? 25 : Number(query.limit),
  };
}
