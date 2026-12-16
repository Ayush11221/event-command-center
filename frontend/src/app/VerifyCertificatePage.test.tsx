import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VerifyCertificatePage } from "./VerifyCertificatePage";
import {
  CertificateError,
  verifyPublicCertificate,
} from "../services/certificates";

vi.mock("../services/certificates", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../services/certificates")>();
  return {
    ...actual,
    verifyPublicCertificate: vi.fn(),
  };
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("VerifyCertificatePage", () => {
  const sampleId = "11111111-2222-4333-8444-555555555555";

  it("auto-verifies initialNumber and shows ISSUED authentic verdict", async () => {
    vi.mocked(verifyPublicCertificate).mockResolvedValue({
      verified: true,
      status: "ISSUED",
      certificate_number: sampleId,
      recipient_name: "Asha Rao",
      event_name: "Winter Summit",
      event_start_at: "2026-12-02T09:00:00Z",
      event_time_zone: "Asia/Kolkata",
      issued_at: "2026-12-03T12:00:00Z",
      revoked_at: null,
      issuer_organization: "Engineering School",
    });

    render(<VerifyCertificatePage initialNumber={sampleId} />);

    expect(await screen.findByText("Authentic · Issued")).toBeVisible();
    expect(screen.getByText("Asha Rao")).toBeVisible();
    expect(screen.getByText("Winter Summit")).toBeVisible();
    expect(screen.getByText("Engineering School")).toBeVisible();
    expect(screen.getByText(sampleId)).toBeVisible();
  });

  it("renders Revoked verdict for a REVOKED certificate", async () => {
    vi.mocked(verifyPublicCertificate).mockResolvedValue({
      verified: false,
      status: "REVOKED",
      certificate_number: sampleId,
      recipient_name: "Asha Rao",
      event_name: "Winter Summit",
      event_start_at: null,
      event_time_zone: null,
      issued_at: "2026-12-03T12:00:00Z",
      revoked_at: "2026-12-04T09:00:00Z",
      issuer_organization: null,
    });

    render(<VerifyCertificatePage initialNumber={sampleId} />);

    expect(await screen.findByText("Revoked")).toBeVisible();
    expect(screen.getByText(/no longer valid/i)).toBeVisible();
  });

  it("renders Certificate not found on 404 and supports manual submission", async () => {
    vi.mocked(verifyPublicCertificate)
      .mockRejectedValueOnce(new CertificateError("CERTIFICATE_NOT_FOUND", 404))
      .mockResolvedValueOnce({
        verified: true,
        status: "ISSUED",
        certificate_number: sampleId,
        recipient_name: "Rohan Mehta",
        event_name: "Design Day",
        event_start_at: null,
        event_time_zone: null,
        issued_at: "2026-12-05T10:00:00Z",
        revoked_at: null,
        issuer_organization: null,
      });

    render(<VerifyCertificatePage />);

    const input = screen.getByLabelText("Certificate number");
    fireEvent.change(input, {
      target: { value: "00000000-0000-4000-8000-000000000000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));

    expect(await screen.findByText("Certificate not found")).toBeVisible();

    fireEvent.change(input, { target: { value: sampleId } });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));

    await waitFor(() => expect(screen.getByText("Rohan Mehta")).toBeVisible());
    expect(window.location.pathname).toBe(`/verify/${sampleId}`);
  });
});
