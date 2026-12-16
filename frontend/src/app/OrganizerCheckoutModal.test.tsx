import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkoutOrganizerPlan } from "../services/billing";
import { currentActor, ProofError } from "../services/proof";
import { OrganizerCheckoutModal } from "./OrganizerCheckoutModal";

vi.mock("../services/billing", () => ({
  checkoutOrganizerPlan: vi.fn(),
}));
vi.mock("../services/proof", async (orig) => ({
  ...(await orig<typeof import("../services/proof")>()),
  currentActor: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("OrganizerCheckoutModal", () => {
  it("switches plans, sends only card last4 (never full card number/CVC), shows receipt, and unlocks workspace", async () => {
    vi.mocked(checkoutOrganizerPlan).mockResolvedValue({
      organizer_capable: true,
      subscription: {
        subscription_id: "sub-1",
        plan_code: "ORGANIZER_CAMPUS",
        plan_name: "Campus Department",
        status: "ACTIVE",
        amount_inr: 999,
        currency: "INR",
        payment_method: "CARD",
        payment_last4: "4242",
        receipt_number: "ECC-INV-2026-AB12CD",
        activated_at: "2026-12-16T10:00:00Z",
        updated_at: "2026-12-16T10:00:00Z",
        brand_defaults: {
          workspace_brand_name: "CSE Dept",
          default_signatory_name: null,
          default_signatory_role: null,
        },
      },
      correlation_id: "corr-1",
    });
    const refreshedActor = {
      user_id: "u1",
      display_name: "Dr. Rao",
      organizer_capable: true,
      assignments: [],
      csrf_token: "csrf-2",
    };
    vi.mocked(currentActor).mockResolvedValue(refreshedActor);
    const onCompleted = vi.fn();

    render(
      <OrganizerCheckoutModal
        open
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onCompleted={onCompleted}
      />,
    );

    expect(screen.getByText(/SANDBOX DEMO CHECKOUT/i)).toBeVisible();

    fireEvent.click(screen.getByRole("radio", { name: /Campus Department/i }));
    fireEvent.click(
      screen.getByRole("button", { name: /Pay ₹999 & unlock workspace/i }),
    );

    await waitFor(() => expect(checkoutOrganizerPlan).toHaveBeenCalledTimes(1));
    const [csrfArg, payloadArg] = vi.mocked(checkoutOrganizerPlan).mock
      .calls[0];
    expect(csrfArg).toBe("csrf-1");
    expect(payloadArg).toEqual({
      plan_code: "ORGANIZER_CAMPUS",
      payment_method: "CARD",
      card_last4: "4242",
      simulate_outcome: "SUCCESS",
    });
    expect(JSON.stringify(payloadArg)).not.toContain("42424242");

    expect(await screen.findByText("ECC-INV-2026-AB12CD")).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: /Open Organizer Workspace/i }),
    );
    expect(onCompleted).toHaveBeenCalledWith(refreshedActor);
  });

  it("supports UPI method and handles simulated payment decline with retry alert", async () => {
    vi.mocked(checkoutOrganizerPlan).mockRejectedValueOnce(
      new ProofError("PAYMENT_DECLINED", 402),
    );
    const onCompleted = vi.fn();

    render(
      <OrganizerCheckoutModal
        open
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onCompleted={onCompleted}
      />,
    );

    fireEvent.click(screen.getByRole("tab", { name: /Test UPI/i }));
    fireEvent.change(screen.getByLabelText("UPI handle"), {
      target: { value: "dean@upi" },
    });
    fireEvent.click(
      screen.getByLabelText("Simulate declined payment (demo test)"),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Pay ₹499 & unlock workspace/i }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Sandbox payment was declined/i,
    );
    expect(vi.mocked(checkoutOrganizerPlan).mock.calls[0][1]).toEqual({
      plan_code: "ORGANIZER_PRO",
      payment_method: "UPI",
      upi_handle: "dean@upi",
      simulate_outcome: "DECLINED",
    });
    expect(onCompleted).not.toHaveBeenCalled();
  });
});
