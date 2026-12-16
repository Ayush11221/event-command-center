import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { OrganizerSubscription } from "@prisma/client";
import type { AuthContext, AuthDependencies } from "./http.js";
import { ApiError } from "./errors.js";
import { accountActor, recordAudit } from "./audit.js";
import { requireLockedSession } from "./profile.js";

export type OrganizerPlanCode = "ORGANIZER_PRO" | "ORGANIZER_CAMPUS";
export type CheckoutMethod = "CARD" | "UPI";
export type CheckoutOutcome = "SUCCESS" | "DECLINED";

export interface OrganizerPlanInfo {
  code: OrganizerPlanCode;
  name: string;
  amount_inr: number;
  currency: "INR";
  period: "monthly";
  highlights: string[];
}

export const ORGANIZER_PLANS: Record<OrganizerPlanCode, OrganizerPlanInfo> = {
  ORGANIZER_PRO: {
    code: "ORGANIZER_PRO",
    name: "Organizer Pro",
    amount_inr: 499,
    currency: "INR",
    period: "monthly",
    highlights: [
      "Dedicated Organizer Workspace & Event Lifecycle Controls",
      "Digital QR Entry Passes, Check-In Gates & Staff Roles",
      "Certificate Studio with Custom Templates & Email Delivery",
    ],
  },
  ORGANIZER_CAMPUS: {
    code: "ORGANIZER_CAMPUS",
    name: "Campus Department",
    amount_inr: 999,
    currency: "INR",
    period: "monthly",
    highlights: [
      "Everything in Organizer Pro",
      "Saved Organization Brand Defaults & Signatory Kit",
      "High-Capacity Symposiums & Priority Telemetry",
    ],
  },
};

export interface CheckoutPayload {
  plan_code: OrganizerPlanCode;
  payment_method: CheckoutMethod;
  card_last4?: string;
  upi_handle?: string;
  simulate_outcome: CheckoutOutcome;
}

export interface WorkspaceBrandDefaultsInput {
  workspace_brand_name: string | null;
  default_signatory_name: string | null;
  default_signatory_role: string | null;
}

function maskUpiHandle(handle: string): string {
  const [local, domain] = handle.split("@");
  if (!local || !domain) return "***";
  const prefix = local.slice(0, Math.min(2, local.length));
  return `${prefix}***@${domain}`;
}

export function formatSubscription(row: OrganizerSubscription | null) {
  if (!row) return null;
  return {
    subscription_id: row.id,
    plan_code: row.planCode as OrganizerPlanCode,
    plan_name:
      ORGANIZER_PLANS[row.planCode as OrganizerPlanCode]?.name ??
      "Organizer Plan",
    status: row.status,
    amount_inr: row.amountInr,
    currency: row.currency,
    payment_method: row.paymentMethod,
    payment_last4: row.paymentLast4,
    receipt_number: row.receiptNumber,
    activated_at: row.activatedAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
    brand_defaults: {
      workspace_brand_name: row.workspaceBrandName,
      default_signatory_name: row.defaultSignatoryName,
      default_signatory_role: row.defaultSignatoryRole,
    },
  };
}

export function checkoutInput(body: unknown): CheckoutPayload {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new ApiError(400, "VALIDATION", "Invalid checkout payload");
  }
  const row = body as Record<string, unknown>;
  const allowed = [
    "plan_code",
    "payment_method",
    "card_last4",
    "upi_handle",
    "simulate_outcome",
  ];
  if (Object.keys(row).some((key) => !allowed.includes(key))) {
    throw new ApiError(400, "VALIDATION", "Unsupported checkout field");
  }
  if (
    row.plan_code !== "ORGANIZER_PRO" &&
    row.plan_code !== "ORGANIZER_CAMPUS"
  ) {
    throw new ApiError(400, "VALIDATION", "Invalid organizer plan");
  }
  if (row.payment_method !== "CARD" && row.payment_method !== "UPI") {
    throw new ApiError(400, "VALIDATION", "Invalid payment method");
  }
  const simulateOutcome: CheckoutOutcome =
    row.simulate_outcome === undefined
      ? "SUCCESS"
      : row.simulate_outcome === "SUCCESS" ||
          row.simulate_outcome === "DECLINED"
        ? row.simulate_outcome
        : (() => {
            throw new ApiError(
              400,
              "VALIDATION",
              "Invalid payment simulation mode",
            );
          })();

  if (row.payment_method === "CARD") {
    if (
      typeof row.card_last4 !== "string" ||
      !/^\d{4}$/.test(row.card_last4.trim())
    ) {
      throw new ApiError(
        400,
        "VALIDATION",
        "Enter the 4 last digits of your test card",
      );
    }
    return {
      plan_code: row.plan_code,
      payment_method: "CARD",
      card_last4: row.card_last4.trim(),
      simulate_outcome: simulateOutcome,
    };
  }

  if (
    typeof row.upi_handle !== "string" ||
    !/^[a-zA-Z0-9._-]{2,32}@[a-zA-Z]{2,20}$/.test(row.upi_handle.trim())
  ) {
    throw new ApiError(
      400,
      "VALIDATION",
      "Enter a valid test UPI handle (e.g. demo@upi)",
    );
  }
  return {
    plan_code: row.plan_code,
    payment_method: "UPI",
    upi_handle: row.upi_handle.trim(),
    simulate_outcome: simulateOutcome,
  };
}

function normalizeOptionalText(
  value: unknown,
  maxLength: number,
  label: string,
): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    throw new ApiError(400, "VALIDATION", `Invalid ${label}`);
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > maxLength || /[\p{Cc}\p{Cf}]/u.test(trimmed)) {
    throw new ApiError(400, "VALIDATION", `Invalid ${label}`);
  }
  return trimmed;
}

export function workspaceDefaultsInput(
  body: unknown,
): WorkspaceBrandDefaultsInput {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new ApiError(400, "VALIDATION", "Invalid workspace defaults");
  }
  const row = body as Record<string, unknown>;
  const allowed = [
    "workspace_brand_name",
    "default_signatory_name",
    "default_signatory_role",
  ];
  if (Object.keys(row).some((key) => !allowed.includes(key))) {
    throw new ApiError(
      400,
      "VALIDATION",
      "Unsupported workspace defaults field",
    );
  }
  return {
    workspace_brand_name: normalizeOptionalText(
      row.workspace_brand_name,
      120,
      "workspace brand name",
    ),
    default_signatory_name: normalizeOptionalText(
      row.default_signatory_name,
      100,
      "default signatory name",
    ),
    default_signatory_role: normalizeOptionalText(
      row.default_signatory_role,
      100,
      "default signatory role",
    ),
  };
}

export async function readAccountBilling(
  deps: AuthDependencies,
  actor: AuthContext,
) {
  const user = await deps.db.user.findUniqueOrThrow({
    where: { id: actor.userId },
    select: {
      organizerCapable: true,
      organizerSubscription: true,
    },
  });
  return {
    organizer_capable: user.organizerCapable,
    plans: Object.values(ORGANIZER_PLANS),
    subscription: formatSubscription(user.organizerSubscription),
  };
}

export async function checkoutOrganizerPlan(
  deps: AuthDependencies,
  actor: AuthContext,
  input: CheckoutPayload,
  idempotencyKey: string | undefined,
  correlationId: string,
) {
  if (input.simulate_outcome === "DECLINED") {
    await deps.db.$transaction(async (tx) => {
      await requireLockedSession(tx, actor);
      await recordAudit(tx, {
        actorKind: accountActor,
        actorUserId: actor.userId,
        targetUserId: actor.userId,
        action: "ORGANIZER_CHECKOUT_DECLINED",
        outcome: "REJECTED",
        correlationId,
        metadata: {
          plan_code: input.plan_code,
          payment_method: input.payment_method,
        },
      });
    });
    throw new ApiError(
      402,
      "PAYMENT_DECLINED",
      "Sandbox payment was declined. Try again or switch test method.",
    );
  }

  const plan = ORGANIZER_PLANS[input.plan_code];
  const keyHash = createHash("sha256")
    .update(idempotencyKey?.trim() || randomUUID())
    .digest("hex");
  const maskedDetail =
    input.payment_method === "CARD"
      ? input.card_last4!
      : maskUpiHandle(input.upi_handle!);

  const subscription = await deps.db.$transaction(async (tx) => {
    await requireLockedSession(tx, actor);
    const user = await tx.user.findUniqueOrThrow({
      where: { id: actor.userId },
      select: { organizerCapable: true, organization: true },
    });

    const existing = await tx.organizerSubscription.findUnique({
      where: { userId: actor.userId },
    });

    let saved: OrganizerSubscription;
    if (existing) {
      if (existing.planCode === plan.code && user.organizerCapable) {
        return existing;
      }
      saved = await tx.organizerSubscription.update({
        where: { id: existing.id },
        data: {
          planCode: plan.code,
          status: "ACTIVE",
          amountInr: plan.amount_inr,
          currency: plan.currency,
          paymentMethod: input.payment_method,
          paymentLast4: maskedDetail,
          idempotencyKeyHash: keyHash,
          updatedAt: new Date(),
        },
      });
    } else {
      const year = new Date().getUTCFullYear();
      const suffix = randomBytes(3).toString("hex").toUpperCase();
      saved = await tx.organizerSubscription.create({
        data: {
          userId: actor.userId,
          planCode: plan.code,
          status: "ACTIVE",
          amountInr: plan.amount_inr,
          currency: plan.currency,
          paymentMethod: input.payment_method,
          paymentLast4: maskedDetail,
          receiptNumber: `ECC-INV-${year}-${suffix}`,
          idempotencyKeyHash: keyHash,
          workspaceBrandName: user.organization ?? null,
        },
      });
    }

    if (!user.organizerCapable) {
      await tx.user.update({
        where: { id: actor.userId },
        data: { organizerCapable: true },
      });
      await recordAudit(tx, {
        actorKind: accountActor,
        actorUserId: actor.userId,
        targetUserId: actor.userId,
        action: "ORGANIZER_CAPABILITY_GRANTED",
        outcome: "ACCEPTED",
        correlationId,
      });
    }

    await recordAudit(tx, {
      actorKind: accountActor,
      actorUserId: actor.userId,
      targetUserId: actor.userId,
      action: "ORGANIZER_PLAN_PURCHASED",
      outcome: "SUCCESS",
      correlationId,
      metadata: {
        plan_code: plan.code,
        amount_inr: plan.amount_inr,
        payment_method: input.payment_method,
        receipt_number: saved.receiptNumber,
      },
    });
    return saved;
  });

  return {
    organizer_capable: true,
    subscription: formatSubscription(subscription),
    correlation_id: correlationId,
  };
}

export async function saveWorkspaceDefaults(
  deps: AuthDependencies,
  actor: AuthContext,
  defaults: WorkspaceBrandDefaultsInput,
  correlationId: string,
) {
  const subscription = await deps.db.$transaction(async (tx) => {
    await requireLockedSession(tx, actor);
    const user = await tx.user.findUniqueOrThrow({
      where: { id: actor.userId },
      select: { organizerCapable: true },
    });
    if (!user.organizerCapable) {
      throw new ApiError(
        403,
        "FORBIDDEN",
        "Organizer workspace access is required to save brand defaults",
      );
    }

    const existing = await tx.organizerSubscription.findUnique({
      where: { userId: actor.userId },
    });

    const saved = existing
      ? await tx.organizerSubscription.update({
          where: { id: existing.id },
          data: {
            workspaceBrandName: defaults.workspace_brand_name,
            defaultSignatoryName: defaults.default_signatory_name,
            defaultSignatoryRole: defaults.default_signatory_role,
            updatedAt: new Date(),
          },
        })
      : await tx.organizerSubscription.create({
          data: {
            userId: actor.userId,
            planCode: "ORGANIZER_PRO",
            status: "ACTIVE",
            amountInr: 0,
            currency: "INR",
            paymentMethod: "LEGACY",
            paymentLast4: "0000",
            receiptNumber: `ECC-LEG-${new Date().getUTCFullYear()}-${randomBytes(3).toString("hex").toUpperCase()}`,
            idempotencyKeyHash: createHash("sha256")
              .update(`legacy:${actor.userId}`)
              .digest("hex"),
            workspaceBrandName: defaults.workspace_brand_name,
            defaultSignatoryName: defaults.default_signatory_name,
            defaultSignatoryRole: defaults.default_signatory_role,
          },
        });

    await recordAudit(tx, {
      actorKind: accountActor,
      actorUserId: actor.userId,
      targetUserId: actor.userId,
      action: "WORKSPACE_DEFAULTS_SAVED",
      outcome: "ACCEPTED",
      correlationId,
    });

    return saved;
  });

  return {
    subscription: formatSubscription(subscription),
    correlation_id: correlationId,
  };
}
