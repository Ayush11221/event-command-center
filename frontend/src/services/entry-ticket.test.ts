import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildTicketFilename,
  downloadEntryTicketPng,
  normalizeQrSvg,
  renderEntryTicketPng,
} from "./entry-ticket";

describe("entry-ticket PNG generator", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("normalizes QR SVG markup with xmlns and explicit dimensions", () => {
    const out = normalizeQrSvg(
      '<svg width="33" height="33" viewBox="0 0 33 33"></svg>',
      600,
    );
    expect(out).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(out).toContain('width="600"');
    expect(out).toContain('height="600"');
    expect(out).not.toContain('width="33"');
  });

  it("throws when QR SVG markup is invalid", () => {
    expect(() => normalizeQrSvg("<div>not svg</div>", 600)).toThrow(
      "Invalid QR SVG markup.",
    );
  });

  it("slugifies and caps ticket download filenames cleanly", () => {
    expect(buildTicketFilename("Annual Design & Tech Summit 2026!")).toBe(
      "annual-design-tech-summit-2026-entry-ticket.png",
    );
    expect(buildTicketFilename("")).toBe("event-entry-ticket.png");
    expect(buildTicketFilename(null)).toBe("event-entry-ticket.png");
    expect(buildTicketFilename("A".repeat(80))).toBe(
      `${"a".repeat(48)}-entry-ticket.png`,
    );
  });

  it("renders a PNG ticket blob and triggers anchor download", async () => {
    const drawImage = vi.fn();
    const fillText = vi.fn();
    const ctxStub = {
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
      font: "",
      textAlign: "left",
      textBaseline: "top",
      imageSmoothingEnabled: true,
      fillRect: vi.fn(),
      fillText,
      stroke: vi.fn(),
      fill: vi.fn(),
      clip: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      closePath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      arcTo: vi.fn(),
      arc: vi.fn(),
      setLineDash: vi.fn(),
      drawImage,
      measureText: vi.fn((text: string) => ({ width: text.length * 10 })),
    };

    const originalCreateElement = document.createElement.bind(document);
    const clickSpy = vi.fn();
    const createdAnchors: HTMLAnchorElement[] = [];

    vi.spyOn(document, "createElement").mockImplementation(
      (tagName: string) => {
        if (tagName.toLowerCase() === "canvas") {
          return {
            width: 0,
            height: 0,
            getContext: () => ctxStub,
            toBlob: (cb: (blob: Blob | null) => void) =>
              cb(new Blob(["png-bytes"], { type: "image/png" })),
          } as unknown as HTMLCanvasElement;
        }
        if (tagName.toLowerCase() === "a") {
          const anchor = originalCreateElement("a");
          anchor.click = clickSpy;
          createdAnchors.push(anchor);
          return anchor;
        }
        return originalCreateElement(tagName);
      },
    );

    class MockImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      decoding = "async";
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal("Image", MockImage);

    const createObjectUrl = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValueOnce("blob:svg-temp")
      .mockReturnValueOnce("blob:png-ticket");
    const revokeObjectUrl = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => {});

    const filename = await downloadEntryTicketPng({
      qrSvg: "<svg viewBox='0 0 21 21'><path d='M0 0h1v1z'/></svg>",
      credentialId: "cred-1234567890",
      eventName: "Campus Demo Day",
      eventTime: "Sat, 19 Dec · 10:00",
      location: "Main Hall",
    });

    expect(filename).toBe("campus-demo-day-entry-ticket.png");
    expect(drawImage).toHaveBeenCalledTimes(1);
    const drawnTexts = fillText.mock.calls.map((c) => String(c[0]));
    expect(drawnTexts).toContain("#CRED-123");
    expect(drawnTexts).toContain("Campus Demo Day");
    expect(drawnTexts.some((t) => t.startsWith("qr1."))).toBe(false);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(createdAnchors[0]?.getAttribute("download")).toBe(
      "campus-demo-day-entry-ticket.png",
    );
    expect(createObjectUrl).toHaveBeenCalledTimes(2);
    expect(revokeObjectUrl).toHaveBeenCalledWith("blob:svg-temp");
  });

  it("throws cleanly when 2D canvas context is unavailable", async () => {
    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation(
      (tagName: string) => {
        if (tagName.toLowerCase() === "canvas") {
          return {
            width: 0,
            height: 0,
            getContext: () => null,
          } as unknown as HTMLCanvasElement;
        }
        return originalCreateElement(tagName);
      },
    );

    await expect(
      renderEntryTicketPng({
        qrSvg: "<svg></svg>",
        credentialId: "cred-1",
      }),
    ).rejects.toThrow("2D canvas context unavailable.");
  });
});
