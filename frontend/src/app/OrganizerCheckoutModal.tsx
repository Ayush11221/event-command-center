import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, CreditCard, ShieldCheck, Smartphone, X } from "lucide-react";
import {
  checkoutOrganizerPlan,
  type CheckoutMethod,
  type OrganizerPlan,
  type OrganizerPlanCode,
  type OrganizerSubscription,
} from "../services/billing";
import { currentActor, ProofError, type ActorState } from "../services/proof";
import { accessMessage } from "./auth-feedback";

const FALLBACK_PLANS: OrganizerPlan[] = [
  {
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
  {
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
];

function extractLast4Digits(rawCardNumber: string): string {
  const digits = rawCardNumber.replace(/\D+/g, "");
  return digits.slice(-4);
}

export function OrganizerCheckoutModal({
  open,
  csrfToken,
  onClose,
  onCompleted,
}: {
  open: boolean;
  csrfToken: string;
  onClose: () => void;
  onCompleted: (actor: ActorState) => void;
}) {
  const [selectedPlan, setSelectedPlan] =
    useState<OrganizerPlanCode>("ORGANIZER_PRO");
  const [method, setMethod] = useState<CheckoutMethod>("CARD");
  const [cardNumber, setCardNumber] = useState("4242 4242 4242 4242");
  const [cardExpiry, setCardExpiry] = useState("12/29");
  const [cardCvc, setCardCvc] = useState("424");
  const [upiHandle, setUpiHandle] = useState("demo@upi");
  const [simulateDeclined, setSimulateDeclined] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState<{
    subscription: OrganizerSubscription | null;
    refreshedActor: ActorState;
  } | null>(null);

  const headingId = useId();
  const idempotencyKeyRef = useRef<string>(crypto.randomUUID());
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open) return;
    setError("");
    setReceipt(null);
    idempotencyKeyRef.current = crypto.randomUUID();
  }, [open]);

  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy, onClose]);

  if (!open) return null;

  const activePlan =
    FALLBACK_PLANS.find((p) => p.code === selectedPlan) ?? FALLBACK_PLANS[0];

  async function submitCheckout(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError("");

    let cardLast4: string | undefined;
    if (method === "CARD") {
      const digits = cardNumber.replace(/\D+/g, "");
      if (digits.length < 12 || digits.length > 19) {
        setError("Enter a 16-digit test card number or click Fill test card.");
        return;
      }
      if (!/^(0[1-9]|1[0-2])\/\d{2}$/.test(cardExpiry.trim())) {
        setError("Enter expiry as MM/YY (for example 12/29).");
        return;
      }
      if (!/^\d{3,4}$/.test(cardCvc.trim())) {
        setError("Enter a 3- or 4-digit test CVC.");
        return;
      }
      cardLast4 = extractLast4Digits(digits);
    } else if (
      !/^[a-zA-Z0-9._-]{2,32}@[a-zA-Z]{2,20}$/.test(upiHandle.trim())
    ) {
      setError("Enter a valid test UPI ID (for example demo@upi).");
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    try {
      const result = await checkoutOrganizerPlan(
        csrfToken,
        {
          plan_code: selectedPlan,
          payment_method: method,
          ...(method === "CARD"
            ? { card_last4: cardLast4 }
            : { upi_handle: upiHandle.trim() }),
          simulate_outcome: simulateDeclined ? "DECLINED" : "SUCCESS",
        },
        idempotencyKeyRef.current,
        controller.signal,
      );
      const refreshed = await currentActor();
      if (!controller.signal.aborted) {
        setReceipt({
          subscription: result.subscription,
          refreshedActor: refreshed,
        });
      }
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (
        failure instanceof ProofError &&
        failure.code === "PAYMENT_DECLINED"
      ) {
        idempotencyKeyRef.current = crypto.randomUUID();
        setError(
          "Sandbox payment was declined. Clear Simulate declined payment or switch payment method and try again.",
        );
      } else {
        setError(accessMessage(failure));
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  const content = (
    <div
      className="checkout-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) {
          onClose();
        }
      }}
    >
      <div
        className="checkout-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
      >
        <div className="checkout-head">
          <div>
            <span className="checkout-sandbox-badge">
              SANDBOX DEMO CHECKOUT · NO REAL CHARGE
            </span>
            <h2 id={headingId}>
              {receipt
                ? "Organizer workspace unlocked"
                : "Unlock your Organizer Workspace"}
            </h2>
          </div>
          <button
            type="button"
            className="v3-btn v3-btn-sm v3-btn-outline v3-btn-icon"
            aria-label="Close organizer checkout"
            disabled={busy}
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        {receipt ? (
          <div className="checkout-receipt-box">
            <div className="checkout-receipt-status">
              <span className="checkout-check-circle" aria-hidden="true">
                <Check size={16} />
              </span>
              <div>
                <strong>Payment verified (Sandbox)</strong>
                <p>
                  Your dedicated organizer workspace is ready to create events,
                  configure entry gates, and issue certificates.
                </p>
              </div>
            </div>
            {receipt.subscription && (
              <dl className="checkout-receipt-meta">
                <div>
                  <dt>Plan</dt>
                  <dd>{receipt.subscription.plan_name}</dd>
                </div>
                <div>
                  <dt>Receipt ID</dt>
                  <dd>{receipt.subscription.receipt_number}</dd>
                </div>
                <div>
                  <dt>Amount</dt>
                  <dd>
                    {receipt.subscription.currency}{" "}
                    {receipt.subscription.amount_inr}/mo
                  </dd>
                </div>
                <div>
                  <dt>Method</dt>
                  <dd>
                    {receipt.subscription.payment_method} ·{" "}
                    {receipt.subscription.payment_last4}
                  </dd>
                </div>
              </dl>
            )}
            <div className="checkout-actions">
              <button
                type="button"
                className="v3-btn v3-btn-lg v3-btn-primary checkout-submit-btn"
                onClick={() => onCompleted(receipt.refreshedActor)}
              >
                Open Organizer Workspace
                <span aria-hidden="true"> →</span>
              </button>
            </div>
          </div>
        ) : (
          <form
            className="checkout-form"
            onSubmit={(e) => void submitCheckout(e)}
          >
            <div
              className="checkout-plan-grid"
              role="radiogroup"
              aria-label="Workspace plan"
            >
              {FALLBACK_PLANS.map((plan) => {
                const selected = plan.code === selectedPlan;
                return (
                  <button
                    key={plan.code}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={`checkout-plan-card${selected ? " is-selected" : ""}`}
                    onClick={() => {
                      setSelectedPlan(plan.code);
                      setError("");
                    }}
                  >
                    <div className="checkout-plan-top">
                      <strong>{plan.name}</strong>
                      <span className="checkout-plan-price">
                        ₹{plan.amount_inr}
                        <small>/mo</small>
                      </span>
                    </div>
                    <ul className="checkout-plan-list">
                      {plan.highlights.map((item) => (
                        <li key={item}>
                          <Check size={13} aria-hidden="true" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </button>
                );
              })}
            </div>

            <div
              className="checkout-method-tabs"
              role="tablist"
              aria-label="Test payment method"
            >
              <button
                type="button"
                role="tab"
                aria-selected={method === "CARD"}
                className={method === "CARD" ? "is-active" : undefined}
                onClick={() => {
                  setMethod("CARD");
                  setError("");
                }}
              >
                <CreditCard size={15} aria-hidden="true" />
                <span>Test Card</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={method === "UPI"}
                className={method === "UPI" ? "is-active" : undefined}
                onClick={() => {
                  setMethod("UPI");
                  setError("");
                }}
              >
                <Smartphone size={15} aria-hidden="true" />
                <span>Test UPI</span>
              </button>
            </div>

            {method === "CARD" ? (
              <div className="checkout-fields">
                <div className="checkout-field-header">
                  <label htmlFor="checkout-card-number">Card number</label>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => {
                      setCardNumber("4242 4242 4242 4242");
                      setCardExpiry("12/29");
                      setCardCvc("424");
                      setError("");
                    }}
                  >
                    Fill test card
                  </button>
                </div>
                <input
                  id="checkout-card-number"
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  value={cardNumber}
                  onChange={(e) => setCardNumber(e.target.value)}
                  placeholder="4242 4242 4242 4242"
                />
                <div className="checkout-field-split">
                  <div>
                    <label htmlFor="checkout-card-expiry">Expiry (MM/YY)</label>
                    <input
                      id="checkout-card-expiry"
                      type="text"
                      autoComplete="off"
                      value={cardExpiry}
                      onChange={(e) => setCardExpiry(e.target.value)}
                      placeholder="12/29"
                    />
                  </div>
                  <div>
                    <label htmlFor="checkout-card-cvc">CVC</label>
                    <input
                      id="checkout-card-cvc"
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      value={cardCvc}
                      onChange={(e) => setCardCvc(e.target.value)}
                      placeholder="424"
                    />
                  </div>
                </div>
              </div>
            ) : (
              <div className="checkout-fields">
                <div className="checkout-field-header">
                  <label htmlFor="checkout-upi-handle">UPI handle</label>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => {
                      setUpiHandle("demo@upi");
                      setError("");
                    }}
                  >
                    Fill test UPI
                  </button>
                </div>
                <input
                  id="checkout-upi-handle"
                  type="text"
                  autoComplete="off"
                  value={upiHandle}
                  onChange={(e) => setUpiHandle(e.target.value)}
                  placeholder="demo@upi"
                />
              </div>
            )}

            <label className="checkout-decline-toggle">
              <input
                type="checkbox"
                checked={simulateDeclined}
                onChange={(e) => {
                  setSimulateDeclined(e.target.checked);
                  setError("");
                }}
              />
              <span>Simulate declined payment (demo test)</span>
            </label>

            {error && (
              <p className="field-error" role="alert">
                {error}
              </p>
            )}

            <div className="checkout-actions">
              <button
                type="submit"
                className="v3-btn v3-btn-lg v3-btn-primary checkout-submit-btn"
                disabled={busy}
              >
                {busy
                  ? "Authorizing sandbox payment…"
                  : `Pay ₹${activePlan.amount_inr} & unlock workspace`}
              </button>
              <p className="checkout-security-note">
                <ShieldCheck size={14} aria-hidden="true" />
                <span>
                  Only the last 4 digits are recorded for your demo receipt.
                  Keep attending events on the same account.
                </span>
              </p>
            </div>
          </form>
        )}
      </div>
    </div>
  );

  return typeof document !== "undefined"
    ? createPortal(content, document.body)
    : content;
}
