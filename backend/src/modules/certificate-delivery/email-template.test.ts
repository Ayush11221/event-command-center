import { describe, expect, it } from "vitest";
import {
  buildFailureAlertEmail,
  renderCertificateEmail,
  validateEmailBody,
  validateEmailSubject,
} from "./email-template.js";

describe("Certificate email template builder", () => {
  it("neutralizes HTML and script injection while substituting placeholders", () => {
    const rendered = renderCertificateEmail({
      subject: "Your badge for {{event_name}} — {{recipient_name}}",
      body: "Hello {{recipient_name}},\n\nWelcome to {{event_name}} <img src=x onerror=alert(1)>.\nRef: {{certificate_number}}",
      recipientName: 'Ada <script>alert("xss")</script> Lovelace',
      eventName: "Summit & Expo <2026>",
      certificateNumber: "cert-123",
      organizerName: 'Dr. Grace <"Hopper">',
    });

    expect(rendered.subject).toBe(
      'Your badge for Summit & Expo <2026> — Ada <script>alert("xss")</script> Lovelace',
    );
    expect(rendered.text).toContain("Hello Ada <script>");
    expect(rendered.html).not.toContain("<script>");
    expect(rendered.html).not.toContain("<img src=x");
    expect(rendered.html).toContain("&lt;script&gt;");
    expect(rendered.html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(rendered.html).toContain("Summit &amp; Expo &lt;2026&gt;");
    expect(rendered.html).toContain("Dr. Grace &lt;&quot;Hopper&quot;&gt;");
  });

  it("rejects header injection (CRLF) and invalid email fields", () => {
    expect(() =>
      validateEmailSubject("Hello\r\nBcc: evil@x.invalid"),
    ).toThrow();
    expect(() => validateEmailSubject("A")).toThrow();
    expect(() => validateEmailSubject("x".repeat(201))).toThrow();
    expect(validateEmailSubject("  Clean Subject  ")).toBe("Clean Subject");
    expect(validateEmailSubject(null)).toBeNull();

    expect(() => validateEmailBody("ok")).toThrow();
    expect(() => validateEmailBody("Bad\u0000Body here")).toThrow();
    expect(validateEmailBody("Line 1\r\n\r\nLine 2")).toBe("Line 1\n\nLine 2");
  });

  it("renders organizer failure alert digest without participant PII", () => {
    const alert = buildFailureAlertEmail({
      eventName: "Winter Gala & Hackathon",
      scopeLabel: "certificates",
      failedCount: 3,
      failureSummary: [
        { code: "SUBMISSION_REJECTED", count: 2 },
        { code: "NOT_DELIVERABLE", count: 1 },
      ],
      studioUrl: "https://app.example.invalid/certificates/evt-1",
    });

    expect(alert.subject).toContain("3 failed");
    expect(alert.text).toContain("SUBMISSION_REJECTED: 2");
    expect(alert.html).toContain("Winter Gala &amp; Hackathon");
    expect(alert.html).toContain(
      "https://app.example.invalid/certificates/evt-1",
    );
  });
});
