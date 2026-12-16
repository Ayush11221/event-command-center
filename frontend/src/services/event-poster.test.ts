import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildPosterFilename,
  downloadEventPosterPng,
  renderEventPosterPng,
} from "./event-poster";

describe("event-poster PNG generator", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("slugifies poster filenames cleanly", () => {
    expect(buildPosterFilename("Winter Tech Summit 2026!")).toBe(
      "winter-tech-summit-2026-registration-poster.png",
    );
    expect(buildPosterFilename("")).toBe("event-registration-poster.png");
    expect(buildPosterFilename(null)).toBe("event-registration-poster.png");
  });

  it("renders a PNG poster and triggers browser download", async () => {
    const drawImage = vi.fn();
    const fillText = vi.fn();
    const ctxStub = {
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
      font: "",
      textAlign: "center",
      textBaseline: "top",
      imageSmoothingEnabled: true,
      fillRect: vi.fn(),
      fillText,
      stroke: vi.fn(),
      fill: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      closePath: vi.fn(),
      moveTo: vi.fn(),
      arcTo: vi.fn(),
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
      .mockReturnValueOnce("blob:svg-temp");
    const revokeObjectUrl = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => {});

    const blob = await renderEventPosterPng({
      qrSvg: "<svg viewBox='0 0 21 21'><path d='M0 0h1v1z'/></svg>",
      shareUrl: "https://example.test/events/evt-1",
      eventName: "Campus Demo Day",
      eventTime: "Sat, 19 Dec · 10:00",
      location: "Main Hall",
    });
    expect(blob.type).toBe("image/png");
    expect(drawImage).toHaveBeenCalledTimes(1);
    expect(fillText).toHaveBeenCalledWith(
      "Scan to register & get your entry QR pass",
      450,
      expect.any(Number),
    );

    vi.useFakeTimers();
    createObjectUrl
      .mockReturnValueOnce("blob:svg-temp-2")
      .mockReturnValueOnce("blob:png-poster-2");

    const filename = await downloadEventPosterPng({
      qrSvg: "<svg viewBox='0 0 21 21'><path d='M0 0h1v1z'/></svg>",
      shareUrl: "https://example.test/events/evt-1",
      eventName: "Campus Demo Day",
    });

    expect(filename).toBe("campus-demo-day-registration-poster.png");
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(createdAnchors[0]?.download).toBe(
      "campus-demo-day-registration-poster.png",
    );
    vi.advanceTimersByTime(1000);
    expect(revokeObjectUrl).toHaveBeenCalledWith("blob:png-poster-2");
    vi.useRealTimers();
  });
});
