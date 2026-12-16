import { accountFetch } from "./account-session";
import { ProofError } from "./proof";

export class CertificateError extends ProofError {
  constructor(
    code: string,
    status: number,
    public readonly retryable?: boolean,
  ) {
    super(code, status);
  }
}

export function certificateOutcomeUnknown(error: unknown) {
  return (
    error instanceof ProofError &&
    (error.status === 0 ||
      (error.status === 503 &&
        !(error instanceof CertificateError && error.retryable === false)))
  );
}

export interface CertificateMetadata {
  certificate_id: string;
  certificate_number: string;
  status: "ISSUED" | "REVOKED";
  template_id: string;
  template_version: number;
  font_id: string;
  eligibility_rule_version: string;
  issued_at: string;
  revoked_at: string | null;
  issued_by_user_id?: string;
  revoked_by_user_id?: string | null;
  revoke_reason?: string | null;
  attendance_transition_id?: string;
  first_accepted_check_in_at?: string;
  pdf_sha256?: string;
}
export interface IssueWork {
  issue_work_id: string;
  status: "PENDING" | "COMPLETED" | "FAILED";
  generation_cycle: number;
  attempt_count: number;
  retry_at: string | null;
  last_error_code: string | null;
}
export interface CertificateStatus {
  event_id: string;
  registration_id: string;
  state: "NOT_ELIGIBLE" | "ELIGIBLE" | "ISSUED" | "REVOKED";
  eligibility_rule_version: string;
  recipient_name_set: boolean;
  certificate: CertificateMetadata | null;
}
export interface OwnerCertificateStatus extends CertificateStatus {
  recipient_name: string | null;
  recipient_name_updated_at: string | null;
  recipient_name_locked: boolean;
}
export interface StaffCertificateStatus extends CertificateStatus {
  issue_work: IssueWork | null;
}
export interface StudioTemplate {
  template_id: string;
  template_version: number;
  name?: string;
  category?:
    "academic" | "modern" | "editorial" | "executive" | "minimal" | "custom";
  description?: string;
  default_title?: string;
  default_subtitle?: string;
  default_body?: string;
  accent_color?: string;
  default_font_id?: string;
}

export type StudioAssetKind = "CUSTOM_TEMPLATE" | "SIGNATURE";
export type StudioAssetMime = "image/png" | "image/jpeg" | "application/pdf";

export interface StudioAssetDescriptor {
  asset_id: string;
  kind: StudioAssetKind;
  mime_type: StudioAssetMime;
  byte_length: number;
  width: number;
  height: number;
  created_at: string;
}

export const CUSTOM_OVERLAY_KEYS = [
  "recipient_name",
  "title",
  "subtitle",
  "body",
  "issuer",
  "signatory",
  "issued_at",
  "certificate_number",
  "qr_seal",
] as const;

export type CustomOverlayFieldKey = (typeof CUSTOM_OVERLAY_KEYS)[number];

export type CustomOverlayAlign = "left" | "center" | "right";
export type CustomOverlayFontWeight = "normal" | "bold";
export type CustomLayoutOrientation = "auto" | "landscape" | "portrait";

export interface CustomOverlayField {
  enabled: boolean;
  x_pct: number;
  y_pct: number;
  font_size_pt?: number;
  max_width_pct?: number;
  align?: CustomOverlayAlign;
  color?: string;
  font_id?: string;
  font_weight?: CustomOverlayFontWeight;
}

export interface CustomOverlayLayout {
  orientation?: CustomLayoutOrientation;
  fields?: Partial<Record<CustomOverlayFieldKey, CustomOverlayField>>;
}

export const DEFAULT_CUSTOM_OVERLAY_FIELDS: Record<
  CustomOverlayFieldKey,
  Required<CustomOverlayField>
> = {
  recipient_name: {
    enabled: true,
    x_pct: 50,
    y_pct: 48,
    font_size_pt: 30,
    max_width_pct: 76,
    align: "center",
    color: "#14161C",
    font_id: "",
    font_weight: "bold",
  },
  title: {
    enabled: false,
    x_pct: 50,
    y_pct: 22,
    font_size_pt: 22,
    max_width_pct: 78,
    align: "center",
    color: "#14161C",
    font_id: "",
    font_weight: "bold",
  },
  subtitle: {
    enabled: false,
    x_pct: 50,
    y_pct: 36,
    font_size_pt: 11,
    max_width_pct: 70,
    align: "center",
    color: "#5C5D68",
    font_id: "",
    font_weight: "normal",
  },
  body: {
    enabled: false,
    x_pct: 50,
    y_pct: 60,
    font_size_pt: 13,
    max_width_pct: 76,
    align: "center",
    color: "#363842",
    font_id: "",
    font_weight: "normal",
  },
  issuer: {
    enabled: false,
    x_pct: 50,
    y_pct: 14,
    font_size_pt: 11,
    max_width_pct: 60,
    align: "center",
    color: "#5C5D68",
    font_id: "",
    font_weight: "bold",
  },
  signatory: {
    enabled: false,
    x_pct: 24,
    y_pct: 80,
    font_size_pt: 11,
    max_width_pct: 28,
    align: "center",
    color: "#14161C",
    font_id: "",
    font_weight: "bold",
  },
  issued_at: {
    enabled: false,
    x_pct: 50,
    y_pct: 78,
    font_size_pt: 10,
    max_width_pct: 36,
    align: "center",
    color: "#5C5D68",
    font_id: "",
    font_weight: "normal",
  },
  certificate_number: {
    enabled: false,
    x_pct: 50,
    y_pct: 83,
    font_size_pt: 9.5,
    max_width_pct: 48,
    align: "center",
    color: "#5C5D68",
    font_id: "",
    font_weight: "normal",
  },
  qr_seal: {
    enabled: true,
    x_pct: 88,
    y_pct: 82,
    font_size_pt: 10,
    max_width_pct: 15,
    align: "center",
    color: "#14161C",
    font_id: "",
    font_weight: "normal",
  },
};

export interface CertificateCustomization {
  title?: string | null;
  subtitle?: string | null;
  body?: string | null;
  issuer?: string | null;
  signatory_name?: string | null;
  signatory_role?: string | null;
  accent_color?: string | null;
  show_qr_seal?: boolean;
  signature_asset_id?: string | null;
  custom_template_asset_id?: string | null;
  custom_layout?: CustomOverlayLayout | null;
}

export interface StudioFont {
  font_id: string;
  family?: string;
  category?: "serif" | "sans-serif" | "display" | "handwriting" | "monospace";
  weights?: number[];
  woff2_path?: string;
  sample_text?: string;
}

export interface Catalogue {
  templates: StudioTemplate[];
  fonts: StudioFont[];
}

export interface CertificateEventSummary {
  event_id: string;
  name: string;
  state: "LIVE" | "COMPLETED";
  relationship: "owned" | "assigned";
  start_at: string | null;
  end_at: string | null;
  time_zone: string | null;
  checked_in_count: number;
  ready_count: number;
  issued_count: number;
  failed_delivery_count: number;
}

export interface CandidateRow {
  registration_id: string;
  checked_in_at: string;
  resolved_recipient_name: string | null;
  name_source: "owner_set" | "account_profile" | "missing";
  email_deliverable: boolean;
  masked_email: string | null;
  certificate_state: "ELIGIBLE" | "ISSUED" | "REVOKED";
  certificate_id: string | null;
  certificate_number: string | null;
  delivery_status:
    | "NOT_REQUIRED"
    | "PENDING"
    | "SENDING"
    | "SENT"
    | "FAILED"
    | "UNKNOWN"
    | null;
  delivery_reason_code: string | null;
}

export interface CandidatesResponse {
  event: CertificateEventSummary;
  summary: {
    checked_in: number;
    ready: number;
    issued: number;
    failed_delivery: number;
    missing_name: number;
  };
  items: CandidateRow[];
  next_cursor: string | null;
}
export interface CertificateCommand {
  csrf: string;
  body: Record<string, unknown>;
  key?: string;
}
async function response(
  path: string,
  signal: AbortSignal,
  command?: CertificateCommand,
) {
  const origin = import.meta.env.VITE_API_ORIGIN;
  if (!origin) throw new ProofError("NETWORK", 0);
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) abort();
  signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, 15000);
  try {
    const result = await accountFetch(new URL(`/api/v1${path}`, origin), {
      method: command ? "POST" : "GET",
      credentials: "include",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal: controller.signal,
      headers: command
        ? {
            "Content-Type": "application/json",
            "X-CSRF-Token": command.csrf,
            ...(command.key ? { "Idempotency-Key": command.key } : {}),
          }
        : {},
      body: command ? JSON.stringify(command.body) : undefined,
    });
    if (!result.ok) {
      const body = (await result.json()) as {
        code?: string;
        retryable?: boolean;
      };
      throw new CertificateError(
        body.code ?? "UNKNOWN",
        result.status,
        body.retryable,
      );
    }
    const type = result.headers.get("Content-Type") ?? "";
    if (type.includes("application/pdf")) {
      const blob = await result.blob();
      if (blob.size < 1 || blob.size > 2097152)
        throw new ProofError("INVALID_RESPONSE", 0);
      return blob;
    }
    return (await result.json()) as unknown;
  } catch (error) {
    if (error instanceof ProofError) throw error;
    throw new ProofError("NETWORK", 0);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  }
}
export async function certificateRequest<T>(
  path: string,
  signal: AbortSignal,
  command?: CertificateCommand,
): Promise<T> {
  return (await response(path, signal, command)) as T;
}
export const ownerCertificatePath = (id: string) =>
  `/registrations/${encodeURIComponent(id)}/certificate`;
export const staffCertificatePath = (eventId: string, id: string) =>
  `/events/${encodeURIComponent(eventId)}/registrations/${encodeURIComponent(id)}/certificate`;
export function certificateMessage(error: unknown) {
  const code = error instanceof ProofError ? error.code : "NETWORK";
  const messages: Record<string, string> = {
    NAME_MISSING:
      "The registration owner must set a recipient name before preview or issue.",
    NAME_NOT_RENDERABLE:
      "Use Latin letters supported by the standard fonts, spaces, apostrophes, hyphens or periods.",
    NAME_LOCKED: "The recipient name is permanently locked after issuance.",
    ALREADY_CANCELLED:
      "A cancelled registration cannot change its recipient name.",
    NOT_ELIGIBLE: "A matching accepted check-in is required before issue.",
    EVENT_STATE_NOT_ALLOWED:
      "Preview and issue require a Live or Completed event.",
    ISSUE_IN_PROGRESS: "An issue is already in progress. Refresh its status.",
    ALREADY_ISSUED: "A certificate already exists. Reissue is unavailable.",
    VERSION_CONFLICT:
      "The name or rendering data changed. Refresh and try again.",
    CERTIFICATE_NOT_FOUND: "The certificate is unavailable or revoked.",
    UNAUTHENTICATED: "Your verification expired. Verify again.",
    REGISTRATION_NOT_FOUND:
      "This registration is unavailable in your current scope.",
    EVENT_NOT_FOUND: "This event is unavailable in your current scope.",
    VALIDATION: "Check the input and supported certificate text.",
    PAYLOAD_TOO_LARGE: "The uploaded file exceeds the size limit.",
    CERTIFICATE_ASSET_NOT_FOUND:
      "The selected signature or custom template asset is unavailable for this event.",
    ASSET_NOT_FOUND: "That saved asset could not be found.",
    ASSET_IN_USE:
      "This asset is referenced by an issued or queued certificate and cannot be removed.",
    PROVIDER_RATE_LIMITED:
      "Email provider rate limit persisted after retries. Retry later.",
    DELIVERY_NOT_RETRYABLE:
      "Only failed deliveries for active issued certificates can be retried.",
    ATTEMPT_LIMIT_REACHED:
      "Maximum email delivery retry attempts reached for this pass.",
    DEPENDENCY_UNAVAILABLE:
      "The service is unavailable. Refresh status before retrying.",
    IDEMPOTENCY_CONFLICT:
      "This retry differs from its original command. Refresh status.",
    NETWORK:
      "The outcome is unknown. Retry the same command or refresh status.",
  };
  return (
    messages[code] ??
    "The certificate action could not be completed. Refresh status."
  );
}

export const CUSTOM_TEMPLATE_ID = "custom-uploaded";

export function certificateAssetUrl(eventId: string, assetId: string): string {
  const path = `/api/v1/events/${encodeURIComponent(eventId)}/certificate-assets/${encodeURIComponent(assetId)}`;
  const origin = import.meta.env.VITE_API_ORIGIN;
  if (!origin) return path;
  return new URL(path, origin).toString();
}

export async function fetchEventAssets(
  eventId: string,
  kind: StudioAssetKind | undefined,
  signal: AbortSignal,
): Promise<StudioAssetDescriptor[]> {
  const query = kind ? `?kind=${encodeURIComponent(kind)}` : "";
  const payload = await certificateRequest<{ items: StudioAssetDescriptor[] }>(
    `/events/${encodeURIComponent(eventId)}/certificate-assets${query}`,
    signal,
  );
  return payload.items ?? [];
}

export async function uploadCertificateAsset(
  eventId: string,
  csrf: string,
  payload: {
    kind: StudioAssetKind;
    mime_type: StudioAssetMime;
    data_base64: string;
  },
  signal: AbortSignal,
): Promise<StudioAssetDescriptor> {
  const res = await certificateRequest<{ asset: StudioAssetDescriptor }>(
    `/events/${encodeURIComponent(eventId)}/certificate-assets`,
    signal,
    {
      csrf,
      body: payload,
    },
  );
  return res.asset;
}

export async function deleteCertificateAsset(
  eventId: string,
  csrf: string,
  assetId: string,
  signal: AbortSignal,
): Promise<{ deleted: boolean; asset_id: string }> {
  const origin = import.meta.env.VITE_API_ORIGIN;
  if (!origin) throw new ProofError("NETWORK", 0);
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) abort();
  signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, 15000);
  try {
    const result = await accountFetch(
      new URL(
        `/api/v1/events/${encodeURIComponent(eventId)}/certificate-assets/${encodeURIComponent(assetId)}`,
        origin,
      ),
      {
        method: "DELETE",
        credentials: "include",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        signal: controller.signal,
        headers: {
          "X-CSRF-Token": csrf,
        },
      },
    );
    if (!result.ok) {
      let code = "UNKNOWN";
      try {
        const body = (await result.json()) as { code?: string };
        code = body.code ?? code;
      } catch {
        // non-JSON error
      }
      throw new CertificateError(code, result.status);
    }
    return (await result.json()) as { deleted: boolean; asset_id: string };
  } catch (error) {
    if (error instanceof ProofError) throw error;
    throw new ProofError("NETWORK", 0);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  }
}

export async function fetchCertificateAssetBytes(
  eventId: string,
  assetId: string,
  signal: AbortSignal,
): Promise<{ bytes: Uint8Array; mimeType: string }> {
  const origin = import.meta.env.VITE_API_ORIGIN;
  if (!origin) throw new ProofError("NETWORK", 0);
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) abort();
  signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, 15000);
  try {
    const result = await accountFetch(
      new URL(
        `/api/v1/events/${encodeURIComponent(eventId)}/certificate-assets/${encodeURIComponent(assetId)}`,
        origin,
      ),
      {
        method: "GET",
        credentials: "include",
        cache: "force-cache",
        referrerPolicy: "no-referrer",
        signal: controller.signal,
      },
    );
    if (!result.ok) {
      let code = "UNKNOWN";
      try {
        const body = (await result.json()) as { code?: string };
        code = body.code ?? code;
      } catch {
        // non-JSON error
      }
      throw new CertificateError(code, result.status);
    }
    const buf = await result.arrayBuffer();
    const mimeType =
      result.headers.get("Content-Type")?.split(";")[0]?.trim() || "image/png";
    return { bytes: new Uint8Array(buf), mimeType };
  } catch (error) {
    if (error instanceof ProofError) throw error;
    throw new ProofError("NETWORK", 0);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  }
}

export function bytesToBase64(bytes: Uint8Array): string {
  const chunk = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function bytesToDataUrl(bytes: Uint8Array, mimeType: string): string {
  return `data:${mimeType};base64,${bytesToBase64(bytes)}`;
}

export interface PublicCertificateVerification {
  verified: boolean;
  status: "ISSUED" | "REVOKED";
  certificate_number: string;
  recipient_name: string;
  event_name: string;
  event_start_at: string | null;
  event_time_zone: string | null;
  issued_at: string;
  revoked_at: string | null;
  issuer_organization: string | null;
}

export async function verifyPublicCertificate(
  certificateNumber: string,
  signal: AbortSignal,
): Promise<PublicCertificateVerification> {
  const origin = import.meta.env.VITE_API_ORIGIN;
  if (!origin) throw new ProofError("NETWORK", 0);
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) abort();
  signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, 15000);
  try {
    const response = await fetch(
      new URL(
        `/api/v1/public/certificates/verify/${encodeURIComponent(certificateNumber.trim())}`,
        origin,
      ),
      {
        method: "GET",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        signal: controller.signal,
      },
    );
    const body = (await response.json()) as Record<string, unknown>;
    if (!response.ok) {
      throw new CertificateError(
        typeof body.code === "string" ? body.code : "UNKNOWN",
        response.status,
      );
    }
    return body as unknown as PublicCertificateVerification;
  } catch (error) {
    if (error instanceof ProofError) throw error;
    throw new ProofError("NETWORK", 0);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  }
}
