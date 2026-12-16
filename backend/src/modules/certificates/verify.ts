import { ApiError } from "../auth/errors.js";
import type { AuthDependencies } from "../auth/http.js";

const CERTIFICATE_NUMBER_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

const notFound = () =>
  new ApiError(404, "CERTIFICATE_NOT_FOUND", "Certificate not found");

/**
 * Looks up non-PII authenticity facts for a certificate number without authentication.
 * Returns ISSUED or REVOKED metadata, or throws 404 CERTIFICATE_NOT_FOUND.
 */
export async function verifyPublicCertificate(
  deps: AuthDependencies,
  rawNumber: string,
): Promise<PublicCertificateVerification> {
  const normalized = rawNumber.trim().toLowerCase();
  if (!CERTIFICATE_NUMBER_RE.test(normalized)) {
    throw notFound();
  }

  const cert = await deps.db.certificate.findUnique({
    where: { certificateNumber: normalized },
    select: {
      status: true,
      certificateNumber: true,
      recipientName: true,
      eventId: true,
      customization: true,
      issuedAt: true,
      revokedAt: true,
    },
  });
  if (!cert) {
    throw notFound();
  }

  const event = await deps.db.event.findUnique({
    where: { id: cert.eventId },
    select: {
      name: true,
      startAt: true,
      timeZone: true,
    },
  });

  let issuerOrganization: string | null = null;
  if (
    cert.customization &&
    typeof cert.customization === "object" &&
    !Array.isArray(cert.customization)
  ) {
    const rawIssuer = (cert.customization as Record<string, unknown>).issuer;
    if (typeof rawIssuer === "string" && rawIssuer.trim().length > 0) {
      issuerOrganization = rawIssuer.trim();
    }
  }

  return {
    verified: cert.status === "ISSUED",
    status: cert.status,
    certificate_number: cert.certificateNumber.trim(),
    recipient_name: cert.recipientName,
    event_name: event?.name ?? "Event",
    event_start_at: event?.startAt?.toISOString() ?? null,
    event_time_zone: event?.timeZone ?? null,
    issued_at: cert.issuedAt.toISOString(),
    revoked_at: cert.revokedAt?.toISOString() ?? null,
    issuer_organization: issuerOrganization,
  };
}
