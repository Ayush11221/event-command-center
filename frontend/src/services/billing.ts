import { accountFetch } from "./account-session";
import { ProofError } from "./proof";

export type OrganizerPlanCode = "ORGANIZER_PRO" | "ORGANIZER_CAMPUS";
export type CheckoutMethod = "CARD" | "UPI";
export type CheckoutOutcome = "SUCCESS" | "DECLINED";

export interface OrganizerPlan {
  code: OrganizerPlanCode;
  name: string;
  amount_inr: number;
  currency: "INR";
  period: "monthly";
  highlights: string[];
}

export interface WorkspaceBrandDefaults {
  workspace_brand_name: string | null;
  default_signatory_name: string | null;
  default_signatory_role: string | null;
}

export interface OrganizerSubscription {
  subscription_id: string;
  plan_code: OrganizerPlanCode;
  plan_name: string;
  status: string;
  amount_inr: number;
  currency: string;
  payment_method: string;
  payment_last4: string;
  receipt_number: string;
  activated_at: string;
  updated_at: string;
  brand_defaults: WorkspaceBrandDefaults;
}

export interface AccountBillingState {
  organizer_capable: boolean;
  plans: OrganizerPlan[];
  subscription: OrganizerSubscription | null;
}

export interface OrganizerCheckoutPayload {
  plan_code: OrganizerPlanCode;
  payment_method: CheckoutMethod;
  card_last4?: string;
  upi_handle?: string;
  simulate_outcome?: CheckoutOutcome;
}

export interface CheckoutResult {
  organizer_capable: true;
  subscription: OrganizerSubscription | null;
  correlation_id: string;
}

async function billingRequest<T>(
  path: string,
  options: {
    method: "GET" | "POST";
    signal?: AbortSignal;
    csrf?: string;
    idempotencyKey?: string;
    body?: unknown;
  },
): Promise<T> {
  const origin = import.meta.env.VITE_API_ORIGIN;
  if (!origin) throw new ProofError("NETWORK", 0);
  try {
    const response = await accountFetch(
      new URL(`/api/v1/auth${path}`, origin),
      {
        method: options.method,
        credentials: "include",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        signal: options.signal,
        headers: {
          ...(options.body !== undefined
            ? { "Content-Type": "application/json" }
            : {}),
          ...(options.csrf ? { "X-CSRF-Token": options.csrf } : {}),
          ...(options.idempotencyKey
            ? { "Idempotency-Key": options.idempotencyKey }
            : {}),
        },
        body:
          options.body !== undefined ? JSON.stringify(options.body) : undefined,
      },
    );
    const parsed = (await response.json()) as Record<string, unknown>;
    if (!response.ok) {
      throw new ProofError(
        typeof parsed.code === "string" ? parsed.code : "UNKNOWN",
        response.status,
      );
    }
    return parsed as T;
  } catch (error) {
    if (error instanceof ProofError) throw error;
    throw new ProofError("NETWORK", 0);
  }
}

export function getAccountBilling(
  signal?: AbortSignal,
): Promise<AccountBillingState> {
  return billingRequest<AccountBillingState>("/account/billing", {
    method: "GET",
    signal,
  });
}

export function checkoutOrganizerPlan(
  csrf: string,
  payload: OrganizerCheckoutPayload,
  idempotencyKey: string,
  signal?: AbortSignal,
): Promise<CheckoutResult> {
  return billingRequest<CheckoutResult>("/account/organizer/checkout", {
    method: "POST",
    csrf,
    idempotencyKey,
    body: payload,
    signal,
  });
}

export function saveWorkspaceDefaults(
  csrf: string,
  defaults: WorkspaceBrandDefaults,
  signal?: AbortSignal,
): Promise<{
  subscription: OrganizerSubscription | null;
  correlation_id: string;
}> {
  return billingRequest("/account/workspace-defaults", {
    method: "POST",
    csrf,
    body: defaults,
    signal,
  });
}
