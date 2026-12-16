import { describe, expect, it, vi } from "vitest";
import { PDFDocument, PDFPage, rgb } from "pdf-lib";
import { normalizeName, selection, issueDate } from "./contract.js";
import { renderDocument, type RenderInput } from "./pdf.js";
import { renderPdf } from "./renderer.js";
import { makeSyntheticPng } from "./assets.test.js";

const input: RenderInput = {
  template_id: "classic",
  template_version: 1,
  font_id: "sans",
  recipientName: "Zoë O’Neil",
  eventName: "Attendance event",
  eventStartAt: "2026-10-03T12:00:00Z",
  eventTimeZone: "Asia/Kolkata",
  issuedAt: "2026-10-03T13:00:00Z",
  certificateNumber: "PREVIEW",
  preview: true,
};
describe("Slice 9 bounded PDF and recipient input", () => {
  it("normalizes without silently replacing unsupported characters", async () => {
    expect(
      await normalizeName({ recipient_name: "  Zoe\u0308 O’Neil  " }),
    ).toBe("Zoë O’Neil");
    for (const recipient_name of ["", "A", "A".repeat(101)])
      await expect(normalizeName({ recipient_name })).rejects.toMatchObject({
        status: 400,
        code: "VALIDATION",
      });
    for (const recipient_name of [
      "你好",
      "Alice\nSmith",
      "Alice 😀",
      "Łukasz",
      "--",
      "A<script>",
    ])
      await expect(normalizeName({ recipient_name })).rejects.toMatchObject({
        status: 422,
        code: "NAME_NOT_RENDERABLE",
      });
    await expect(
      normalizeName({ recipient_name: "Alice", staff: true }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
  });
  it("accepts only the exact code-defined selection", () => {
    expect(
      selection({
        template_id: "minimal",
        template_version: 1,
        font_id: "serif",
      }).font_id,
    ).toBe("serif");
    for (const body of [
      {},
      { template_id: "upload", template_version: 1, font_id: "sans" },
      { template_id: "classic", template_version: 2, font_id: "sans" },
      {
        template_id: "classic",
        template_version: 1,
        font_id: "sans",
        recipient_name: "Substitute",
      },
    ])
      expect(() => selection(body)).toThrow();
  });
  it.each(["classic", "modern", "minimal"] as const)(
    "renders %s with both fonts into one bounded PDF page",
    async (template_id) => {
      for (const font_id of ["sans", "serif"] as const) {
        const bytes = await renderDocument({ ...input, template_id, font_id });
        expect(Buffer.from(bytes).subarray(0, 4).toString()).toBe("%PDF");
        expect(bytes.length).toBeLessThan(1048576);
        const doc = await PDFDocument.load(bytes);
        expect(doc.getPageCount()).toBe(1);
        expect(doc.getPage(0).getWidth()).toBeGreaterThan(
          doc.getPage(0).getHeight(),
        );
      }
    },
  );
  it("returns safe permanent errors for unrenderable event and recipient text", async () => {
    await expect(
      renderDocument({ ...input, recipientName: "你好" }),
    ).rejects.toMatchObject({ code: "NAME_NOT_RENDERABLE" });
    await expect(
      renderDocument({ ...input, eventName: "你好" }),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      details: { field: "event_name" },
    });
  });
  it("wraps maximum-length supported names and event names without truncation or page growth", async () => {
    const bytes = await renderDocument({
      ...input,
      recipientName: "W".repeat(100),
      eventName: "W".repeat(200),
    });
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
  });
  it("uses the event time zone across day boundaries", () => {
    expect(issueDate("2026-10-03T23:00:00Z", "Asia/Kolkata")).toBe(
      "2026-10-04",
    );
  });
  it("keeps wrapped recipient and event text clear of adjoining printed fields", async () => {
    const drawing = vi.spyOn(PDFPage.prototype, "drawText");
    try {
      await renderDocument({
        ...input,
        recipientName: "A".repeat(100),
        eventName: "B".repeat(200),
      });
      const names = drawing.mock.calls.filter(([text]) => /^A+$/.test(text));
      const events = drawing.mock.calls.filter(([text]) => /^B+$/.test(text));
      expect(names.map(([text]) => text).join("")).toBe("A".repeat(100));
      expect(events.map(([text]) => text).join("")).toBe("B".repeat(200));
      const attended = drawing.mock.calls.find(
        ([text]) => text === "attended",
      )![1]!;
      const date = drawing.mock.calls.find(([text]) =>
        text.startsWith("Event date:"),
      )![1]!;
      expect(
        Math.min(...names.map(([, options]) => options!.y!)),
      ).toBeGreaterThan(attended.y! + attended.size!);
      expect(
        Math.min(...events.map(([, options]) => options!.y!)),
      ).toBeGreaterThan(date.y! + date.size!);
    } finally {
      drawing.mockRestore();
    }
  });
  it("renders through the isolated production worker and enforces one active renderer", async () => {
    const first = renderPdf(input);
    await expect(renderPdf(input)).rejects.toMatchObject({ status: 503 });
    expect((await first).byteLength).toBeGreaterThan(0);
  });
  it("renders all 12 built-in templates and representative fonts across all 5 categories under 1 MiB", async () => {
    const sampleFonts = [
      "playfair-display",
      "plus-jakarta-sans",
      "abril-fatface",
      "great-vibes",
      "jetbrains-mono",
    ];
    const allTemplates = [
      "classic",
      "modern",
      "minimal",
      "editorial-serif",
      "executive-navy",
      "swiss-grid",
      "summit-badge",
      "atelier-gold",
      "botanical-sage",
      "monochrome-press",
      "horizon-slate",
      "honor-scroll",
    ];
    for (let i = 0; i < allTemplates.length; i++) {
      const template_id = allTemplates[i];
      const font_id = sampleFonts[i % sampleFonts.length];
      const bytes = await renderDocument({
        ...input,
        template_id,
        font_id,
        customization: {
          title: "Certificate of Excellence",
          subtitle: "PROUDLY PRESENTED TO",
          body: "Completed {{event_name}} held on {{event_date}}.",
          issuer: "ACM Student Chapter",
          signatory_name: "Ananya Rao",
          signatory_role: "Program Chair",
          accent_color: "#3B60D1",
          show_qr_seal: true,
        },
      });
      expect(Buffer.from(bytes).subarray(0, 4).toString()).toBe("%PDF");
      expect(bytes.length).toBeLessThan(1048576);
    }
  }, 15000);
  it("renders heavy custom Google Font + QR vector seal + signature PNG inside the isolated worker thread", async () => {
    const sigPng = makeSyntheticPng(260, 90);
    const bytes = await renderPdf({
      ...input,
      template_id: "executive-navy",
      font_id: "cormorant-garamond",
      customization: {
        title: "Annual Convocation Award",
        signatory_name: "Dr. R. Subramanian",
        show_qr_seal: true,
      },
      signatureAsset: {
        mimeType: "image/png",
        bytes: new Uint8Array(sigPng),
        width: 260,
        height: 90,
      },
    });
    expect(Buffer.from(bytes).subarray(0, 4).toString()).toBe("%PDF");
    expect(bytes.length).toBeLessThan(2 * 1024 * 1024);
  });
  it("composites custom uploaded PNG and sanitized 1-page PDF backgrounds with overlay fields and signature inside worker", async () => {
    const bgPng = makeSyntheticPng(1200, 850);
    const sigPng = makeSyntheticPng(220, 80);
    const pngCert = await renderPdf({
      ...input,
      recipientName: "Alexandria Bartholomew-Montague-Featherstone",
      template_id: "custom-uploaded",
      font_id: "playfair-display",
      customization: {
        signatory_name: "Dean Maya Lin",
        custom_layout: {
          orientation: "auto",
          fields: {
            recipient_name: {
              enabled: true,
              x_pct: 50,
              y_pct: 48,
              font_size_pt: 32,
              max_width_pct: 70,
              align: "center",
              color: "#111827",
            },
            signatory: {
              enabled: true,
              x_pct: 28,
              y_pct: 80,
              align: "center",
              color: "#111827",
            },
            qr_seal: { enabled: true, x_pct: 88, y_pct: 82 },
          },
        },
      },
      signatureAsset: {
        mimeType: "image/png",
        bytes: new Uint8Array(sigPng),
        width: 220,
        height: 80,
      },
      customTemplateAsset: {
        mimeType: "image/png",
        bytes: new Uint8Array(bgPng),
        width: 1200,
        height: 850,
      },
    });
    expect(Buffer.from(pngCert).subarray(0, 4).toString()).toBe("%PDF");

    // Portrait 1-page PDF background template embedding inside worker
    const portraitDoc = await PDFDocument.create();
    const pPage = portraitDoc.addPage([595.28, 841.89]);
    pPage.drawRectangle({
      x: 20,
      y: 20,
      width: 555,
      height: 801,
      borderWidth: 2,
      borderColor: rgb(0.2, 0.2, 0.2),
    });
    const bgPdfBytes = await portraitDoc.save();

    const pdfCert = await renderPdf({
      ...input,
      template_id: "custom-uploaded",
      font_id: "lora",
      customization: {
        custom_layout: { orientation: "portrait" },
      },
      customTemplateAsset: {
        mimeType: "application/pdf",
        bytes: bgPdfBytes,
        width: 595,
        height: 842,
      },
    });
    const parsedOut = await PDFDocument.load(pdfCert);
    expect(parsedOut.getPageCount()).toBe(1);
    expect(parsedOut.getPage(0).getHeight()).toBeGreaterThan(
      parsedOut.getPage(0).getWidth(),
    );
  });
  it("renders custom overlay layers with their own font family and weight", async () => {
    const bgPng = makeSyntheticPng(1200, 850);
    const bytes = await renderDocument({
      ...input,
      template_id: "custom-uploaded",
      font_id: "plus-jakarta-sans",
      customization: {
        title: "Certificate of Excellence",
        signatory_name: "Dean Maya Lin",
        custom_layout: {
          fields: {
            recipient_name: {
              enabled: true,
              x_pct: 50,
              y_pct: 50,
              font_id: "playfair-display",
              font_weight: "bold",
            },
            title: {
              enabled: true,
              x_pct: 50,
              y_pct: 22,
              font_id: "lora",
              font_weight: "normal",
            },
            signatory: {
              enabled: true,
              x_pct: 30,
              y_pct: 80,
              font_weight: "normal",
            },
          },
        },
      },
      customTemplateAsset: {
        mimeType: "image/png",
        bytes: new Uint8Array(bgPng),
        width: 1200,
        height: 850,
      },
    });
    const parsed = await PDFDocument.load(bytes);
    expect(parsed.getPageCount()).toBe(1);
    const fontNames = parsed.context
      .enumerateIndirectObjects()
      .map(([, obj]) => String(obj))
      .join(" ");
    expect(fontNames).toMatch(/Playfair/i);
    expect(fontNames).toMatch(/Lora/i);
  });
  it("rejects unknown per-field font ids and font weights", () => {
    const base = {
      template_id: "custom-uploaded",
      template_version: 1,
      font_id: "plus-jakarta-sans",
    };
    const withField = (field: Record<string, unknown>) => ({
      ...base,
      customization: {
        custom_template_asset_id: "11111111-1111-4111-8111-111111111111",
        custom_layout: {
          fields: {
            recipient_name: { enabled: true, x_pct: 50, y_pct: 50, ...field },
          },
        },
      },
    });
    expect(() => selection(withField({ font_id: "comic-sans" }))).toThrow();
    expect(() => selection(withField({ font_weight: "heavy" }))).toThrow();
    const ok = selection(
      withField({ font_id: "lora", font_weight: "bold" }),
    );
    expect(
      ok.customization?.custom_layout?.fields?.recipient_name,
    ).toMatchObject({ font_id: "lora", font_weight: "bold" });
  });
});
