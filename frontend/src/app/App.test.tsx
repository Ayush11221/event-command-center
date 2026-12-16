import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { challenge, verify, currentActor, ProofError } from "../services/proof";
import { checkoutOrganizerPlan } from "../services/billing";
import { App } from "./App";
import { accountProfile, saveAccountProfile } from "../services/profile";
vi.mock("../services/profile", () => ({
  accountProfile: vi.fn(),
  saveAccountProfile: vi.fn(),
}));
vi.mock("../services/billing", () => ({
  getAccountBilling: vi.fn().mockResolvedValue(null),
  checkoutOrganizerPlan: vi.fn(),
  saveWorkspaceDefaults: vi.fn(),
}));

vi.mock("../services/proof", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/proof")>();
  return {
    ...actual,
    currentActor: vi.fn(),
    challenge: vi.fn(),
    verify: vi.fn(),
  };
});
vi.mock("./Workspace", () => ({
  Workspace: ({ onSessionExpired }: { onSessionExpired: () => void }) => (
    <main>
      <p>Authorized workspace</p>
      <label>
        Unfinished event name
        <input defaultValue="" />
      </label>
      <button type="button" onClick={onSessionExpired}>
        Expire access
      </button>
    </main>
  ),
}));
vi.mock("./OccupancyPage", () => ({
  OccupancyPage: ({ eventId }: { eventId: string }) => (
    <main>
      <h1>Scoped operations {eventId}</h1>
    </main>
  ),
}));
vi.mock("./PublicCatalog", () => ({
  PublicCatalog: () => <h1>Anonymous public catalog</h1>,
}));
vi.mock("./PrivateEventDetail", () => ({
  PrivateEventDetail: () => <h1>Controlled private detail</h1>,
}));
vi.mock("./PublicEventDetail", () => ({
  PublicEventDetail: ({ eventId }: { eventId: string }) => (
    <h1>Anonymous public detail {eventId}</h1>
  ),
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});

describe("application entry", () => {
  it.each(["/", "/events", "/operations/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"])(
    "keeps the synthetic environment banner visible at %s",
    async (path) => {
      vi.stubEnv("VITE_FORECAST_DEMO", "synthetic_local");
      vi.mocked(currentActor).mockResolvedValue({
        user_id: "u",
        organizer_capable: false,
        assignments: [],
        csrf_token: "csrf",
      });
      window.history.replaceState(null, "", path);
      render(<App />);
      expect(
        await screen.findByLabelText("Synthetic demo environment"),
      ).toHaveTextContent("Local demo — synthetic attendance");
    },
  );
  it("continues an ordinary account to participant guidance without privileged controls", async () => {
    vi.mocked(currentActor).mockResolvedValue({
      user_id: "u",
      organizer_capable: false,
      assignments: [],
      csrf_token: "csrf",
    });
    render(<App />);
    expect(
      await screen.findByRole("heading", { name: "Find your next event" }),
    ).toBeVisible();
    expect(screen.queryByText("Authorized workspace")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Gate scanner" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/role/i)).not.toBeInTheDocument();
  });
  it.each([
    ["FORBIDDEN", 403, "don't have permission"],
    ["DEPENDENCY_UNAVAILABLE", 503, "couldn't verify your access"],
  ])("distinguishes %s from anonymous entry", async (code, status, message) => {
    vi.mocked(currentActor).mockRejectedValue(new ProofError(code, status));
    render(<App />);
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.queryByLabelText("Email address")).not.toBeInTheDocument();
  });
  it("preserves unfinished form input across expiry and same-account reauthentication", async () => {
    const actor = {
      user_id: "u",
      organizer_capable: true,
      assignments: [],
      csrf_token: "csrf",
    };
    vi.mocked(currentActor).mockResolvedValue(actor);
    vi.mocked(challenge).mockResolvedValue();
    vi.mocked(verify).mockResolvedValue();
    vi.mocked(accountProfile).mockResolvedValue({
      display_name: "Owner",
      verified_email: "owner@example.com",
      phone_number: "9876543210",
      organization: "College",
      affiliation_id: null,
    });
    vi.mocked(saveAccountProfile).mockResolvedValue();
    render(<App />);
    const field = await screen.findByLabelText("Unfinished event name");
    fireEvent.change(field, { target: { value: "My unfinished event" } });
    fireEvent.click(screen.getByRole("button", { name: "Expire access" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Your session has expired",
    );
    expect(field).not.toBeVisible();
    expect(screen.getAllByRole("main")).toHaveLength(1);
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "owner@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    const code = await screen.findByLabelText("Verification code");
    fireEvent.change(code, { target: { value: "123456" } });
    fireEvent.click(
      screen.getByRole("button", { name: "Verify and continue" }),
    );
    await screen.findByLabelText("Full name");
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    await screen.findByRole("button", { name: "Expire access" });
    expect(screen.getByText("Authorized workspace")).toBeVisible();
    expect(screen.getByLabelText("Unfinished event name")).toHaveValue(
      "My unfinished event",
    );
  });
  it("routes an operations deep link through the internal reader with topbar theme switching and account details", async () => {
    window.history.replaceState(null, "", "/operations/internal-event");
    render(<App />);
    // Staff routes are code-split, so the screen resolves asynchronously.
    expect(
      await screen.findByRole("heading", {
        name: "Scoped operations internal-event",
      }),
    ).toBeVisible();
    const themeToggle = screen.getByRole("button", {
      name: /Switch to (dark|light) mode/,
    });
    expect(themeToggle).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(await screen.findByText("Account details")).toBeVisible();
    expect(
      screen.queryByRole("radiogroup", { name: "Appearance" }),
    ).not.toBeInTheDocument();
    expect(document.title).toContain("Live Operations");
    expect(
      screen.queryByText("Anonymous public catalog"),
    ).not.toBeInTheDocument();
  });
  it("offers keyboard bypass to main content without modifying the URL fragment", () => {
    vi.mocked(currentActor).mockReturnValue(new Promise(() => {}));
    window.history.replaceState(null, "", "/#unchanged");
    render(<App />);
    const skip = screen.getByRole("button", { name: "Skip to main content" });
    skip.focus();
    fireEvent.click(skip);
    expect(screen.getByRole("main")).toHaveFocus();
    expect(window.location.hash).toBe("#unchanged");
  });
  it("opens private entry without account or Event+Role context", () => {
    window.history.replaceState(null, "", "/private");
    render(<App />);
    expect(
      screen.getByRole("heading", { name: "Controlled private detail" }),
    ).toBeVisible();
    expect(currentActor).not.toHaveBeenCalled();
  });
  it("opens public catalog without checking an account or Event+Role context", () => {
    window.history.replaceState(null, "", "/events");
    render(<App />);
    expect(
      screen.getByRole("heading", { name: "Anonymous public catalog" }),
    ).toBeVisible();
    expect(currentActor).not.toHaveBeenCalled();
    expect(
      screen.getByRole("link", { name: "Event workspace" }),
    ).toHaveAttribute("href", "/");
  });
  it("opens directly linked public detail without account or role requirements", () => {
    window.history.replaceState(null, "", "/events/public-one");
    render(<App />);
    expect(
      screen.getByRole("heading", {
        name: "Anonymous public detail public-one",
      }),
    ).toBeVisible();
    expect(currentActor).not.toHaveBeenCalled();
  });
  it("waits for a verified session before showing the workspace", () => {
    vi.mocked(currentActor).mockReturnValue(new Promise(() => {}));
    render(<App />);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Checking your session",
    );
    expect(screen.queryByText("Authorized workspace")).not.toBeInTheDocument();
    // No header until a verified account session exists.
    expect(screen.queryByRole("banner")).not.toBeInTheDocument();
  });

  it("shows the account entry for an expired session", async () => {
    vi.mocked(currentActor).mockRejectedValue(
      new ProofError("UNAUTHENTICATED", 401),
    );
    render(<App />);
    expect(
      await screen.findByRole("heading", {
        name: /Sign in or create an account/,
      }),
    ).toBeVisible();
    expect(screen.queryByText("Authorized workspace")).not.toBeInTheDocument();
  });

  it("offers retry when session status is unknown", async () => {
    vi.mocked(currentActor)
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce({
        user_id: "u",
        organizer_capable: true,
        assignments: [],
        csrf_token: "csrf",
      });
    render(<App />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "couldn't verify your access",
    );
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Authorized workspace")).toBeVisible();
  });
});

describe("scanner navigation link", () => {
  it.each([
    [[], false],
    [[{ id: "a", event_id: "e", role: "GATE_SECURITY", gate_id: "g" }], true],
  ])(
    "on staff pages appears only for Gate/Security accounts (%#)",
    async (assignments, visible) => {
      vi.mocked(currentActor).mockResolvedValue({
        user_id: "u",
        organizer_capable: true,
        assignments,
        csrf_token: "csrf",
      });
      window.history.replaceState(null, "", "/operations/internal-event");
      render(<App />);
      await screen.findByRole("heading", {
        name: "Scoped operations internal-event",
      });
      await vi.waitFor(() =>
        expect(
          screen.queryAllByRole("link", { name: "Gate scanner" }),
        ).toHaveLength(visible ? 1 : 0),
      );
    },
  );
});

describe("sign-in screen chrome", () => {
  it("shows no header while signed out on the workspace", async () => {
    vi.mocked(currentActor).mockRejectedValue(
      new ProofError("UNAUTHENTICATED", 401),
    );
    window.history.replaceState(null, "", "/");
    render(<App />);
    expect(await screen.findByLabelText("Email address")).toBeVisible();
    expect(screen.queryByRole("banner")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Settings" }),
    ).not.toBeInTheDocument();
  });
});

describe("participant organizer upgrade", () => {
  it("transitions an ordinary account to the organizer workspace when upgraded", async () => {
    vi.mocked(currentActor)
      .mockResolvedValueOnce({
        user_id: "u",
        display_name: "Asha",
        organizer_capable: false,
        assignments: [],
        csrf_token: "csrf",
      })
      .mockResolvedValueOnce({
        user_id: "u",
        display_name: "Asha",
        organizer_capable: true,
        assignments: [],
        csrf_token: "csrf-2",
      });
    vi.mocked(checkoutOrganizerPlan).mockResolvedValue({
      organizer_capable: true,
      subscription: {
        subscription_id: "sub-1",
        plan_code: "ORGANIZER_PRO",
        plan_name: "Organizer Pro",
        status: "ACTIVE",
        amount_inr: 499,
        currency: "INR",
        payment_method: "CARD",
        payment_last4: "4242",
        receipt_number: "ECC-INV-2026-100001",
        activated_at: "2026-12-16T10:00:00Z",
        updated_at: "2026-12-16T10:00:00Z",
        brand_defaults: {
          workspace_brand_name: null,
          default_signatory_name: null,
          default_signatory_role: null,
        },
      },
      correlation_id: "corr-1",
    });
    render(<App />);
    const button = await screen.findByRole("button", {
      name: "Become an organizer",
    });
    fireEvent.click(button);
    fireEvent.click(
      await screen.findByRole("button", {
        name: /Pay ₹499 & unlock workspace/i,
      }),
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: /Open Organizer Workspace/i,
      }),
    );
    expect(await screen.findByText("Authorized workspace")).toBeVisible();
    expect(checkoutOrganizerPlan).toHaveBeenCalledWith(
      "csrf",
      expect.objectContaining({
        plan_code: "ORGANIZER_PRO",
        payment_method: "CARD",
        card_last4: "4242",
      }),
      expect.any(String),
      expect.any(AbortSignal),
    );
  });

  it("shows an error and stays on participant home when upgrade fails", async () => {
    vi.mocked(currentActor).mockResolvedValue({
      user_id: "u",
      display_name: "Asha",
      organizer_capable: false,
      assignments: [],
      csrf_token: "csrf",
    });
    vi.mocked(checkoutOrganizerPlan).mockRejectedValue(
      new ProofError("PAYMENT_DECLINED", 402),
    );
    render(<App />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Become an organizer" }),
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: /Pay ₹499 & unlock workspace/i,
      }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Sandbox payment was declined/i,
    );
    expect(screen.queryByText("Authorized workspace")).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Find your next event" }),
    ).toBeVisible();
  });
});
