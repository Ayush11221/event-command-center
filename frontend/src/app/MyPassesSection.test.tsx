import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MyPassesSection } from "./MyPassesSection";
import {
  listMyRegistrations,
  registrationRequest,
} from "../services/registrations";
import { certificateRequest } from "../services/certificates";
import { downloadEntryTicketPng } from "../services/entry-ticket";
import { downloadEventIcs } from "../services/calendar";

vi.mock("../services/registrations", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../services/registrations")>();
  return {
    ...actual,
    listMyRegistrations: vi.fn(),
    registrationRequest: vi.fn(),
  };
});

vi.mock("../services/certificates", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../services/certificates")>();
  return {
    ...actual,
    certificateRequest: vi.fn(),
  };
});

vi.mock("../services/entry-ticket", () => ({
  downloadEntryTicketPng: vi.fn(),
}));

vi.mock("../services/calendar", () => ({
  downloadEventIcs: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("MyPassesSection", () => {
  it("renders the fallback help card when there are no active registrations", async () => {
    vi.mocked(listMyRegistrations).mockResolvedValue([]);
    render(<MyPassesSection />);
    expect(
      await screen.findByText("View my registration & entry QR"),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: /Find event/i })).toHaveAttribute(
      "href",
      "/events",
    );
  });

  it("renders registered passes and triggers Ticket PNG, Calendar .ics, Certificate PDF, and Verify link", async () => {
    vi.mocked(listMyRegistrations).mockResolvedValue([
      {
        registration_id: "reg-101",
        event_id: "evt-202",
        state: "REGISTERED",
        created_at: "2026-12-01T08:00:00Z",
        checked_in: true,
        checked_in_at: "2026-12-02T09:10:00Z",
        event: {
          event_id: "evt-202",
          name: "Campus Design Summit",
          event_state: "COMPLETED",
          start_at: "2026-12-02T09:00:00Z",
          end_at: "2026-12-02T17:00:00Z",
          time_zone: "Asia/Kolkata",
          public_location: "Auditorium B",
          visibility: "PUBLIC",
        },
        certificate: {
          status: "ISSUED",
          certificate_number: "11111111-2222-4333-8444-555555555555",
          issued_at: "2026-12-03T12:00:00Z",
        },
      },
    ]);
    vi.mocked(registrationRequest).mockResolvedValue({
      credential_id: "cred-1",
      registration_id: "reg-101",
      status: "ACTIVE",
      expires_at: null,
      qr_svg: "<svg></svg>",
    });
    vi.mocked(downloadEntryTicketPng).mockResolvedValue(
      "campus-design-summit-entry-ticket.png",
    );
    vi.mocked(certificateRequest).mockResolvedValue(
      new Blob(["%PDF-1.4"], { type: "application/pdf" }),
    );
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:cert-pdf");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    render(<MyPassesSection />);

    expect(await screen.findByText("Campus Design Summit")).toBeVisible();
    expect(screen.getByText(/Checked in/i)).toBeVisible();
    expect(screen.getByRole("link", { name: /View pass/i })).toHaveAttribute(
      "href",
      "/registrations/reg-101",
    );
    expect(screen.getByRole("link", { name: /Verify/i })).toHaveAttribute(
      "href",
      "/verify/11111111-2222-4333-8444-555555555555",
    );

    fireEvent.click(screen.getByRole("button", { name: /Ticket PNG/i }));
    await waitFor(() =>
      expect(downloadEntryTicketPng).toHaveBeenCalledWith(
        expect.objectContaining({
          credentialId: "cred-1",
          eventName: "Campus Design Summit",
          location: "Auditorium B",
        }),
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: /Add to calendar/i }));
    expect(downloadEventIcs).toHaveBeenCalledWith(
      expect.objectContaining({
        eventId: "evt-202",
        name: "Campus Design Summit",
        startAt: "2026-12-02T09:00:00Z",
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: /Certificate PDF/i }));
    await waitFor(() =>
      expect(certificateRequest).toHaveBeenCalledWith(
        "/registrations/reg-101/certificate/artifact",
        expect.any(AbortSignal),
      ),
    );
  });
});
