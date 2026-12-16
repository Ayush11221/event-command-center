import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  certificateRequest,
  fetchEventAssets,
  uploadCertificateAsset,
  type OwnerCertificateStatus,
} from "../services/certificates";
import { currentActor, ProofError } from "../services/proof";
import { OwnerCertificatePanel } from "./OwnerCertificatePanel";
import { CertificatesPage } from "./CertificatesPage";
vi.mock("../services/certificates", async (original) => ({
  ...(await original<typeof import("../services/certificates")>()),
  certificateRequest: vi.fn(),
  fetchEventAssets: vi.fn(),
  uploadCertificateAsset: vi.fn(),
  fetchCertificateAssetBytes: vi.fn().mockResolvedValue({
    bytes: new Uint8Array([137, 80, 78, 71]),
    mimeType: "image/png",
  }),
}));
vi.mock("../services/proof", async (original) => ({
  ...(await original<typeof import("../services/proof")>()),
  currentActor: vi.fn(),
}));
const base: OwnerCertificateStatus = {
  event_id: "event",
  registration_id: "registration",
  state: "ELIGIBLE",
  eligibility_rule_version: "CERT_ELIGIBILITY_V1",
  recipient_name_set: false,
  recipient_name: null,
  recipient_name_updated_at: null,
  recipient_name_locked: false,
  certificate: null,
};
const cert = {
  certificate_id: "certificate",
  certificate_number: "certificate",
  status: "ISSUED" as const,
  template_id: "classic",
  template_version: 1,
  font_id: "sans",
  eligibility_rule_version: "CERT_ELIGIBILITY_V1",
  issued_at: "2026-10-03T12:00:00Z",
  revoked_at: null,
};
beforeEach(() => {
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:protected");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.mocked(fetchEventAssets).mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});
describe("Slice 9 certificate UI", () => {
  it.each([
    ["NOT_ELIGIBLE", false, /Check in at the entry gate/],
    ["ELIGIBLE", false, /Save the name you want/],
    ["ELIGIBLE", true, /Ask the organizer to issue/],
    ["ISSUED", true, /Your certificate PDF is ready/],
  ] as const)(
    "explains the next step for %s with saved name %s",
    async (state, saved, guidance) => {
      vi.mocked(certificateRequest).mockResolvedValue({
        ...base,
        state,
        recipient_name_set: saved,
        recipient_name: saved ? "Synthetic Attendee" : null,
        recipient_name_locked: state === "ISSUED",
        certificate: state === "ISSUED" ? cert : null,
      });
      render(
        <OwnerCertificatePanel
          registrationId="registration"
          registrationState="REGISTERED"
          csrf="csrf"
          onOwnershipLost={vi.fn()}
        />,
      );
      expect(await screen.findByText(guidance)).toBeVisible();
      expect(
        vi
          .mocked(certificateRequest)
          .mock.calls.every((call) => call[2] === undefined),
      ).toBe(true);
    },
  );
  it("shows event empty state when no Completed/Live events exist without exposing link-paste controls", async () => {
    vi.mocked(currentActor).mockResolvedValue({
      csrf_token: "staff-csrf",
    } as Awaited<ReturnType<typeof currentActor>>);
    vi.mocked(certificateRequest).mockImplementation(async (path) => {
      if (path === "/certificate-studio/catalog") {
        return {
          templates: [{ template_id: "classic", template_version: 1 }],
          fonts: [{ font_id: "sans" }],
        };
      }
      if (path.includes("/certificate-assets")) return { items: [] };
      return { items: [] };
    });
    render(<CertificatesPage />);
    expect(
      await screen.findByText("No Completed or Live events available"),
    ).toBeInTheDocument();
    expect(
      screen.queryByLabelText("Participant registration link or ID"),
    ).toBeNull();
  });
  it("captures own name in a separate command without a registration-create change", async () => {
    vi.mocked(certificateRequest).mockResolvedValue(base);
    render(
      <OwnerCertificatePanel
        registrationId="registration"
        registrationState="REGISTERED"
        csrf="csrf"
        onOwnershipLost={vi.fn()}
      />,
    );
    await screen.findByRole("textbox", { name: "Certificate recipient name" });
    fireEvent.change(screen.getByLabelText("Certificate recipient name"), {
      target: { value: "Alice" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Save recipient name" }),
    );
    await waitFor(() =>
      expect(certificateRequest).toHaveBeenCalledWith(
        "/registrations/registration/certificate/recipient-name",
        expect.anything(),
        expect.objectContaining({
          csrf: "csrf",
          body: { recipient_name: "Alice" },
          key: expect.any(String),
        }),
      ),
    );
  });
  it.each([0, 503])(
    "keeps an uncertain name command frozen under the same key after status %s",
    async (status) => {
      vi.mocked(certificateRequest)
        .mockResolvedValueOnce(base)
        .mockRejectedValue(
          new ProofError(
            status === 0 ? "NETWORK" : "DEPENDENCY_UNAVAILABLE",
            status,
          ),
        );
      render(
        <OwnerCertificatePanel
          registrationId="registration"
          registrationState="REGISTERED"
          csrf="csrf"
          onOwnershipLost={vi.fn()}
        />,
      );
      fireEvent.change(
        await screen.findByLabelText("Certificate recipient name"),
        { target: { value: "Alice" } },
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Save recipient name" }),
      );
      fireEvent.click(
        await screen.findByRole("button", { name: "Retry same name command" }),
      );
      await waitFor(() =>
        expect(
          vi.mocked(certificateRequest).mock.calls.filter((call) => call[2]),
        ).toHaveLength(2),
      );
      const calls = vi
        .mocked(certificateRequest)
        .mock.calls.filter((call) => call[2]);
      expect(calls[1][2]).toEqual(calls[0][2]);
    },
  );
  it("locks issued/revoked names, denies cancelled edits and clears binary access on pagehide", async () => {
    vi.mocked(certificateRequest)
      .mockResolvedValueOnce({
        ...base,
        state: "ISSUED",
        recipient_name: "Alice",
        recipient_name_locked: true,
        certificate: cert,
      })
      .mockResolvedValue(new Blob(["%PDF"]));
    const view = render(
      <OwnerCertificatePanel
        registrationId="registration"
        registrationState="REGISTERED"
        csrf="csrf"
        onOwnershipLost={vi.fn()}
      />,
    );
    expect(
      await screen.findByLabelText("Certificate recipient name"),
    ).toBeDisabled();
    fireEvent.click(
      screen.getByRole("button", { name: "Prepare certificate download" }),
    );
    expect(
      await screen.findByRole("link", { name: "Download my certificate PDF" }),
    ).toHaveAttribute("href", "blob:protected");
    fireEvent(window, new Event("pagehide"));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:protected");
    expect(
      screen.queryByRole("link", { name: "Download my certificate PDF" }),
    ).toBeNull();
    view.unmount();
    vi.mocked(certificateRequest).mockResolvedValue({
      ...base,
      state: "REVOKED",
      recipient_name_locked: true,
      certificate: { ...cert, status: "REVOKED" },
    });
    render(
      <OwnerCertificatePanel
        registrationId="registration"
        registrationState="CANCELLED"
        csrf="csrf"
        onOwnershipLost={vi.fn()}
      />,
    );
    expect(
      await screen.findByLabelText("Certificate recipient name"),
    ).toBeDisabled();
    expect(screen.queryByText("Save recipient name")).toBeNull();
    expect(screen.queryByText("Prepare certificate download")).toBeNull();
  });
  it("clears own data when proof expires", async () => {
    const lost = vi.fn();
    vi.mocked(certificateRequest).mockRejectedValue(
      new ProofError("UNAUTHENTICATED", 401),
    );
    render(
      <OwnerCertificatePanel
        registrationId="registration"
        registrationState="REGISTERED"
        csrf="csrf"
        onOwnershipLost={lost}
      />,
    );
    await waitFor(() => expect(lost).toHaveBeenCalled());
    expect(screen.queryByLabelText("Certificate recipient name")).toBeNull();
  });
  it("loads Completed/Live event dropdown, masked attendee roster, Google Font modal, email composer, and dispatches with animated failure alert banner", async () => {
    vi.mocked(currentActor).mockResolvedValue({
      csrf_token: "staff-csrf",
      display_name: "Dr. Grace Hopper",
    } as Awaited<ReturnType<typeof currentActor>>);

    const mockCatalogue = {
      templates: [
        {
          template_id: "classic",
          template_version: 1,
          name: "Classic Parchment",
          category: "academic" as const,
          description: "Parchment layout",
          default_title: "Certificate of Participation",
          default_subtitle: "THIS IS TO CERTIFY THAT",
          default_body: "attended {{event_name}}.",
          accent_color: "#9A7B3E",
          default_font_id: "playfair-display",
        },
        {
          template_id: "executive-navy",
          template_version: 1,
          name: "Executive Navy",
          category: "executive" as const,
          description: "Deep navy bar",
          default_title: "Certificate of Merit",
          default_subtitle: "CONFERRED UPON",
          default_body: "for {{event_name}}.",
          accent_color: "#B45309",
          default_font_id: "cormorant-garamond",
        },
      ],
      fonts: [
        {
          font_id: "playfair-display",
          family: "Playfair Display",
          category: "serif" as const,
          weights: [400, 700],
          woff2_path: "/fonts/playfair-display-400.woff2",
          sample_text: "Sample",
        },
        {
          font_id: "cormorant-garamond",
          family: "Cormorant Garamond",
          category: "serif" as const,
          weights: [400, 700],
          woff2_path: "/fonts/cormorant-garamond-400.woff2",
          sample_text: "Sample",
        },
      ],
    };

    const completedEv = {
      event_id: "11111111-1111-4111-8111-111111111111",
      name: "AI & Systems Symposium",
      state: "COMPLETED" as const,
      relationship: "owned" as const,
      start_at: "2026-10-03T10:00:00Z",
      end_at: "2026-10-03T18:00:00Z",
      time_zone: "UTC",
      checked_in_count: 1,
      ready_count: 1,
      issued_count: 0,
      failed_delivery_count: 0,
    };

    const candidatesPayload = {
      event: completedEv,
      summary: {
        checked_in: 1,
        ready: 1,
        issued: 0,
        failed_delivery: 0,
        missing_name: 0,
      },
      items: [
        {
          registration_id: "22222222-2222-4222-8222-222222222222",
          checked_in_at: "2026-10-03T10:15:00Z",
          resolved_recipient_name: "Ada Lovelace",
          name_source: "account_profile" as const,
          email_deliverable: true,
          masked_email: "a***@example.edu",
          certificate_state: "ELIGIBLE" as const,
          certificate_id: null,
          certificate_number: null,
          delivery_status: null,
          delivery_reason_code: null,
        },
      ],
      next_cursor: null,
    };

    vi.mocked(certificateRequest).mockImplementation(
      async (path, _sig, cmd) => {
        if (path === "/certificate-studio/catalog") return mockCatalogue;
        if (path === "/certificates/events") return { items: [completedEv] };
        if (path.includes("certificate-candidates")) return candidatesPayload;
        if (path.includes("/certificate-assets")) return { items: [] };
        if (path.endsWith("/certificate-batches") && cmd) {
          return {
            batch: {
              batch_id: "33333333-3333-4333-8333-333333333333",
              event_id: completedEv.event_id,
              status: "PARTIAL_FAILED",
              template_id: "executive-navy",
              template_version: 1,
              font_id: "cormorant-garamond",
              selected_count: 1,
              eligible_count: 1,
              generated_count: 1,
              already_satisfied_count: 0,
              successful_count: 1,
              failed_count: 0,
              pending_count: 0,
              delivery_counts: {
                not_required: 0,
                pending: 0,
                sending: 0,
                sent: 0,
                unknown: 0,
                failed: 1,
              },
              failure_alert_status: "SENT",
              created_at: "2026-10-03T19:00:00Z",
              started_at: "2026-10-03T19:00:01Z",
              completed_at: "2026-10-03T19:00:05Z",
            },
          };
        }
        throw new Error(`Unexpected path: ${path}`);
      },
    );

    render(<CertificatesPage eventId={completedEv.event_id} />);

    // Event dropdown + masked attendee loaded without pasting links
    expect(
      await screen.findByLabelText("SELECT COMPLETED OR LIVE EVENT"),
    ).toBeInTheDocument();
    expect(
      (await screen.findAllByText("Ada Lovelace")).length,
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("a***@example.edu")).toBeInTheDocument();
    expect(
      screen.queryByLabelText("Participant registration link or ID"),
    ).toBeNull();

    // Select attendee
    fireEvent.click(
      screen.getByRole("button", { name: "Select Ada Lovelace" }),
    );

    // Customize Design & Font via Template & Font popups
    fireEvent.click(screen.getByRole("tab", { name: /2\. Design & Fonts/ }));
    fireEvent.click(
      screen.getByRole("button", { name: /Browse templates \(2 \+ Custom\)/i }),
    );
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Executive Navy/i }));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: /Browse Google Fonts/i }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: /Cormorant Garamond/i }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();

    // Customize email message via Email Composer popup
    fireEvent.click(screen.getByRole("tab", { name: /3\. Email & Send/ }));
    fireEvent.click(
      screen.getByRole("button", { name: /Write \/ edit email/i }),
    );
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Email subject"), {
      target: { value: "Temporary unsaved draft" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("Temporary unsaved draft")).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: /Write \/ edit email/i }),
    );
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Email subject"), {
      target: { value: "Congrats {{recipient_name}}!" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Save email/i }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText(/Congrats .+!/i)).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: /Send & Distribute Certificates/i }),
    );

    await waitFor(() =>
      expect(certificateRequest).toHaveBeenCalledWith(
        `/events/${completedEv.event_id}/certificate-batches`,
        expect.anything(),
        expect.objectContaining({
          csrf: "staff-csrf",
          body: expect.objectContaining({
            registration_ids: ["22222222-2222-4222-8222-222222222222"],
            template_id: "executive-navy",
            font_id: "cormorant-garamond",
            email_subject: "Congrats {{recipient_name}}!",
          }),
        }),
      ),
    );

    // Live dispatch animation + failure alert notice displayed
    expect(
      await screen.findByText(
        /Failure alert emailed to your verified organizer account/i,
      ),
    ).toBeInTheDocument();
  });

  it("supports custom template selection, overlay presets, Arrow-key nudging, longest-name preview, and drawing a signatory signature", async () => {
    vi.mocked(currentActor).mockResolvedValue({
      csrf_token: "staff-csrf",
      display_name: "Dr. Grace Hopper",
    } as Awaited<ReturnType<typeof currentActor>>);

    const sigAssetId = "44444444-4444-4444-8444-444444444444";
    const tplAssetId = "55555555-5555-4555-8555-555555555555";
    const evId = "11111111-1111-4111-8111-111111111111";

    const ctxStub = {
      save: vi.fn(),
      restore: vi.fn(),
      scale: vi.fn(),
      clearRect: vi.fn(),
      beginPath: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      quadraticCurveTo: vi.fn(),
      stroke: vi.fn(),
      drawImage: vi.fn(),
      getImageData: vi.fn(() => {
        const data = new Uint8ClampedArray(600 * 220 * 4);
        // Mark an inked region in the center
        for (let y = 80; y < 110; y++) {
          for (let x = 120; x < 200; x++) {
            data[(y * 600 + x) * 4 + 3] = 255;
          }
        }
        return { data, width: 600, height: 220 };
      }),
      lineCap: "round",
      lineJoin: "round",
      strokeStyle: "#14161C",
      fillStyle: "#14161C",
      lineWidth: 2,
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      () => ctxStub as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    );

    const mockCatalogue = {
      templates: [
        {
          template_id: "classic",
          template_version: 1,
          name: "Classic Parchment",
          category: "academic" as const,
          description: "Parchment layout",
          accent_color: "#9A7B3E",
          default_font_id: "playfair-display",
        },
      ],
      fonts: [
        {
          font_id: "playfair-display",
          family: "Playfair Display",
          category: "serif" as const,
          weights: [400, 700],
          woff2_path: "/fonts/playfair-display-400.woff2",
          sample_text: "Sample",
        },
      ],
    };

    const completedEv = {
      event_id: evId,
      name: "Convocation Honors",
      state: "COMPLETED" as const,
      relationship: "owned" as const,
      start_at: "2026-10-03T10:00:00Z",
      end_at: "2026-10-03T18:00:00Z",
      time_zone: "UTC",
      checked_in_count: 2,
      ready_count: 2,
      issued_count: 0,
      failed_delivery_count: 0,
    };

    vi.mocked(uploadCertificateAsset).mockImplementation(
      async (_eventId, _csrf, payload) => ({
        asset_id: payload.kind === "SIGNATURE" ? sigAssetId : tplAssetId,
        kind: payload.kind,
        mime_type: "image/png",
        byte_length: 120,
        width: payload.kind === "SIGNATURE" ? 320 : 1200,
        height: payload.kind === "SIGNATURE" ? 120 : 848,
        created_at: "2026-10-03T19:00:00Z",
      }),
    );

    vi.mocked(certificateRequest).mockImplementation(
      async (path, _sig, cmd) => {
        if (path === "/certificate-studio/catalog") return mockCatalogue;
        if (path === "/certificates/events") return { items: [completedEv] };
        if (path.includes("certificate-candidates")) {
          return {
            event: completedEv,
            summary: {
              checked_in: 2,
              ready: 2,
              issued: 0,
              failed_delivery: 0,
              missing_name: 0,
            },
            items: [
              {
                registration_id: "22222222-2222-4222-8222-222222222222",
                checked_in_at: "2026-10-03T10:15:00Z",
                resolved_recipient_name: "Ada",
                name_source: "owner_set" as const,
                email_deliverable: true,
                masked_email: "a***@example.edu",
                certificate_state: "ELIGIBLE" as const,
                certificate_id: null,
                certificate_number: null,
                delivery_status: null,
                delivery_reason_code: null,
              },
              {
                registration_id: "22222222-2222-4222-8222-222222222223",
                checked_in_at: "2026-10-03T10:16:00Z",
                resolved_recipient_name:
                  "Dr. Bartholomew Fitzwilliam-Montgomery",
                name_source: "owner_set" as const,
                email_deliverable: true,
                masked_email: "b***@example.edu",
                certificate_state: "ELIGIBLE" as const,
                certificate_id: null,
                certificate_number: null,
                delivery_status: null,
                delivery_reason_code: null,
              },
            ],
            next_cursor: null,
          };
        }
        if (path.includes("/certificate-assets") && !cmd) {
          return { items: [] };
        }
        if (path.endsWith("/certificate-assets") && cmd) {
          const kind = cmd.body.kind;
          return {
            asset: {
              asset_id: kind === "SIGNATURE" ? sigAssetId : tplAssetId,
              kind,
              mime_type: "image/png",
              byte_length: 120,
              width: kind === "SIGNATURE" ? 320 : 1200,
              height: kind === "SIGNATURE" ? 120 : 848,
              created_at: "2026-10-03T19:00:00Z",
            },
          };
        }
        if (path.endsWith("/certificate-batches") && cmd) {
          return {
            batch: {
              batch_id: "33333333-3333-4333-8333-333333333333",
              event_id: evId,
              status: "COMPLETED",
              template_id: "custom-uploaded",
              template_version: 1,
              font_id: "playfair-display",
              selected_count: 1,
              eligible_count: 1,
              generated_count: 1,
              already_satisfied_count: 0,
              successful_count: 1,
              failed_count: 0,
              pending_count: 0,
              delivery_counts: {
                not_required: 0,
                pending: 0,
                sending: 0,
                sent: 1,
                unknown: 0,
                failed: 0,
              },
              failure_alert_status: "NOT_NEEDED",
              created_at: "2026-10-03T19:00:00Z",
              started_at: "2026-10-03T19:00:01Z",
              completed_at: "2026-10-03T19:00:05Z",
            },
          };
        }
        throw new Error(`Unexpected path: ${path}`);
      },
    );

    render(<CertificatesPage eventId={evId} />);

    // Select first attendee
    fireEvent.click(await screen.findByRole("button", { name: "Select Ada" }));

    // Toggle longest roster name preview
    const longestCheckbox = screen.getByLabelText(
      /Preview longest roster name/i,
    );
    fireEvent.click(longestCheckbox);
    expect(
      screen.getByText("Dr. Bartholomew Fitzwilliam-Montgomery", {
        selector: ".cert-specimen-name",
      }),
    ).toBeInTheDocument();

    // Switch to 2. Design & Fonts and open Draw/Upload Signature modal
    fireEvent.click(screen.getByRole("tab", { name: /2\. Design & Fonts/ }));
    fireEvent.click(
      screen.getByRole("button", { name: /Draw \/ upload signature/i }),
    );
    const sigCanvas = await screen.findByLabelText(
      "Blank signature drawing canvas",
    );
    fireEvent.pointerDown(sigCanvas, { clientX: 50, clientY: 60, button: 0 });
    fireEvent.pointerMove(sigCanvas, { clientX: 150, clientY: 85 });
    fireEvent.pointerUp(sigCanvas);
    fireEvent.click(screen.getByRole("button", { name: /Use Signature/i }));

    await waitFor(() =>
      expect(uploadCertificateAsset).toHaveBeenCalledWith(
        evId,
        "staff-csrf",
        expect.objectContaining({ kind: "SIGNATURE" }),
        expect.anything(),
      ),
    );
    expect(await screen.findByRole("button", { name: "Remove" })).toBeVisible();

    // Select Custom College / Org Template via popup
    fireEvent.click(
      screen.getByRole("button", { name: /Browse templates \(1 \+ Custom\)/i }),
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: /Custom College \/ Org Template/i,
      }),
    );

    // Upload a valid PNG file into CustomTemplateSection
    const pngFile = new File(
      [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])],
      "college-template.png",
      { type: "image/png" },
    );
    const fileInput = screen.getByLabelText(
      "Upload custom certificate template",
    );
    fireEvent.change(fileInput, { target: { files: [pngFile] } });

    await waitFor(() =>
      expect(uploadCertificateAsset).toHaveBeenCalledWith(
        evId,
        "staff-csrf",
        expect.objectContaining({ kind: "CUSTOM_TEMPLATE" }),
        expect.anything(),
      ),
    );

    // Apply Blank Paper: All Fields preset + Shift+ArrowRight nudge on Recipient Name overlay handle
    fireEvent.click(
      screen.getByRole("button", { name: /Blank Paper: All Fields/i }),
    );
    const overlayHandle = screen.getByRole("button", {
      name: /Position Recipient Name/i,
    });
    fireEvent.keyDown(overlayHandle, { key: "ArrowRight", shiftKey: true });
    expect(screen.getByLabelText("X position (%)")).toHaveValue(52);

    // Open the Visual Layout Editor, give Recipient Name its own font + regular weight
    fireEvent.click(
      screen.getByRole("button", { name: /Open Visual Layout Editor/i }),
    );
    const canvasDialog = await screen.findByRole("dialog", {
      name: "Visual Certificate Layout Editor",
    });
    fireEvent.change(within(canvasDialog).getByLabelText("Layer font family"), {
      target: { value: "playfair-display" },
    });
    fireEvent.click(
      within(canvasDialog).getByRole("button", { name: "Regular" }),
    );
    fireEvent.click(
      within(canvasDialog).getByRole("button", { name: /Center X \(50%\)/ }),
    );
    fireEvent.click(within(canvasDialog).getByRole("button", { name: "Done" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", {
          name: "Visual Certificate Layout Editor",
        }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByLabelText("X position (%)")).toHaveValue(50);

    // Dispatch custom batch & confirm signature + template assets + layout included
    fireEvent.click(
      screen.getByRole("button", { name: /Send & Distribute Certificates/i }),
    );
    await waitFor(() =>
      expect(certificateRequest).toHaveBeenCalledWith(
        `/events/${evId}/certificate-batches`,
        expect.anything(),
        expect.objectContaining({
          body: expect.objectContaining({
            template_id: "custom-uploaded",
            customization: expect.objectContaining({
              signature_asset_id: sigAssetId,
              custom_template_asset_id: tplAssetId,
              custom_layout: expect.objectContaining({
                fields: expect.objectContaining({
                  recipient_name: expect.objectContaining({
                    x_pct: 50,
                    font_id: "playfair-display",
                    font_weight: "normal",
                  }),
                }),
              }),
            }),
          }),
        }),
      ),
    );
  }, 15_000);
});
