import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { currentActor, logout, ProofError } from "../services/proof";
import { accountProfile } from "../services/profile";
import { getAccountBilling, saveWorkspaceDefaults } from "../services/billing";
import { accountSignedOut } from "../services/account-session";
import { SettingsMenu } from "./SettingsMenu";

vi.mock("../services/proof", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/proof")>()),
  currentActor: vi.fn(),
  logout: vi.fn(),
}));
vi.mock("../services/profile", () => ({
  accountProfile: vi.fn(),
}));
vi.mock("../services/billing", () => ({
  getAccountBilling: vi.fn(),
  saveWorkspaceDefaults: vi.fn(),
}));
vi.mock("../services/account-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/account-session")>()),
  accountSignedOut: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const actor = {
  user_id: "u",
  organizer_capable: true,
  assignments: [],
  csrf_token: "fresh-csrf",
};

describe("Settings menu", () => {
  it("shows signed-in user details without theme radios and signs out with a freshly read CSRF token", async () => {
    vi.mocked(currentActor).mockResolvedValue(actor);
    vi.mocked(accountProfile).mockResolvedValue({
      display_name: "The Tester",
      verified_email: "tester@example.com",
      phone_number: "+91 9876543210",
      organization: "Event Ops Team",
      affiliation_id: "ORG-42",
    });
    vi.mocked(logout).mockResolvedValue();
    render(<SettingsMenu />);
    const trigger = screen.getByRole("button", { name: "Settings" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(await screen.findByText("tester@example.com")).toBeVisible();
    expect(screen.getByText("+91 9876543210")).toBeVisible();
    expect(screen.getByText("Event Ops Team")).toBeVisible();
    expect(screen.getByText("ORG-42")).toBeVisible();
    expect(screen.getByText("Organizer access enabled")).toBeVisible();
    expect(
      screen.queryByRole("radiogroup", { name: "Appearance" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await vi.waitFor(() => expect(logout).toHaveBeenCalledWith("fresh-csrf"));
  });

  it("shows signed-out account status and hides Sign out when no session exists", async () => {
    vi.mocked(currentActor).mockRejectedValue(
      new ProofError("UNAUTHENTICATED", 401),
    );
    render(<SettingsMenu />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(await screen.findByText("Not signed in")).toBeVisible();
    expect(
      screen.queryByRole("radiogroup", { name: "Appearance" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Sign out" }),
    ).not.toBeInTheDocument();
  });

  it("closes on Escape and returns focus to the trigger", () => {
    vi.mocked(currentActor).mockResolvedValue(actor);
    render(<SettingsMenu />);
    const trigger = screen.getByRole("button", { name: "Settings" });
    fireEvent.click(trigger);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).toHaveFocus();
  });

  it("uses a renewed CSRF token instead of the token read when opening Settings", async () => {
    vi.mocked(currentActor)
      .mockResolvedValueOnce({ ...actor, csrf_token: "menu-csrf" })
      .mockResolvedValue({ ...actor, csrf_token: "renewed-csrf" });
    vi.mocked(logout).mockResolvedValue();
    render(<SettingsMenu />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    await vi.waitFor(() => expect(logout).toHaveBeenCalledWith("renewed-csrf"));
    expect(logout).not.toHaveBeenCalledWith("menu-csrf");
  });

  it("does not send logout when the fresh session read is unavailable", async () => {
    vi.mocked(currentActor)
      .mockResolvedValueOnce(actor)
      .mockRejectedValue(new ProofError("DEPENDENCY_UNAVAILABLE", 503));
    vi.mocked(logout).mockResolvedValue();
    render(<SettingsMenu />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We couldn't verify your access right now",
    );
    expect(logout).not.toHaveBeenCalled();
    expect(accountSignedOut).not.toHaveBeenCalled();
    expect(screen.getByRole("group", { name: "Settings" })).toBeVisible();
  });

  it("keeps the session UI when the server rejects logout", async () => {
    vi.mocked(currentActor).mockResolvedValue(actor);
    vi.mocked(logout).mockRejectedValue(new ProofError("INVALID_CSRF", 403));
    render(<SettingsMenu />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You don't have permission",
    );
    expect(accountSignedOut).not.toHaveBeenCalled();
    expect(screen.getByRole("group", { name: "Settings" })).toBeVisible();
  });

  it("announces an already expired session without sending logout", async () => {
    window.history.replaceState(null, "", "/");
    vi.mocked(currentActor)
      .mockResolvedValueOnce(actor)
      .mockRejectedValue(new ProofError("SESSION_EXPIRED", 401));
    vi.mocked(logout).mockResolvedValue();
    render(<SettingsMenu />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    await vi.waitFor(() => expect(accountSignedOut).toHaveBeenCalledOnce());
    expect(logout).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("group", { name: "Settings" }),
    ).not.toBeInTheDocument();
  });

  it("shows organizer plan receipt and saves workspace certificate brand defaults", async () => {
    vi.mocked(currentActor).mockResolvedValue(actor);
    vi.mocked(accountProfile).mockResolvedValue({
      display_name: "The Tester",
      verified_email: "tester@example.com",
      phone_number: "+919876543210",
      organization: "Event Ops Team",
      affiliation_id: null,
    });
    vi.mocked(getAccountBilling).mockResolvedValue({
      organizer_capable: true,
      plans: [],
      subscription: {
        subscription_id: "sub-1",
        plan_code: "ORGANIZER_PRO",
        plan_name: "Organizer Pro",
        status: "ACTIVE",
        amount_inr: 499,
        currency: "INR",
        payment_method: "CARD",
        payment_last4: "4242",
        receipt_number: "ECC-INV-2026-AB1234",
        activated_at: "2026-12-16T10:00:00Z",
        updated_at: "2026-12-16T10:00:00Z",
        brand_defaults: {
          workspace_brand_name: "Event Ops Team",
          default_signatory_name: "Dr. Priya",
          default_signatory_role: "Chair",
        },
      },
    });
    vi.mocked(saveWorkspaceDefaults).mockResolvedValue({
      subscription: null,
      correlation_id: "corr-save",
    });

    render(<SettingsMenu />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));

    expect(
      await screen.findByText("Organizer Pro · ECC-INV-2026-AB1234"),
    ).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Certificate brand defaults" }),
    );
    fireEvent.change(screen.getByLabelText("Default organization / issuer"), {
      target: { value: "Engineering Summit Org" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save defaults" }));

    await vi.waitFor(() =>
      expect(saveWorkspaceDefaults).toHaveBeenCalledWith("fresh-csrf", {
        workspace_brand_name: "Engineering Summit Org",
        default_signatory_name: "Dr. Priya",
        default_signatory_role: "Chair",
      }),
    );
    expect(
      await screen.findByText("Certificate defaults saved."),
    ).toBeVisible();
  });
});
