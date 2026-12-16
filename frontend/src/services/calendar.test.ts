import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildEventIcs,
  downloadEventIcs,
  escapeIcsText,
  formatIcsUtc,
} from "./calendar";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("calendar .ics generator", () => {
  it("escapes commas, semicolons, backslashes, and newlines per RFC 5545", () => {
    expect(escapeIcsText("Hall A, Block 2; Floor\\3\nBring ID")).toBe(
      "Hall A\\, Block 2\\; Floor\\\\3\\nBring ID",
    );
  });

  it("formats UTC timestamps and rejects invalid dates", () => {
    expect(formatIcsUtc("2026-12-20T09:30:00.000Z")).toBe("20261220T093000Z");
    expect(() => formatIcsUtc("not-a-date")).toThrow();
  });

  it("builds valid CRLF VCALENDAR output with 2-hour fallback and 30m VALARM", () => {
    const ics = buildEventIcs({
      eventId: "evt-123",
      name: "Winter Summit; Day 1",
      startAt: "2026-12-20T09:00:00Z",
      endAt: null,
      location: "Main Hall, West Wing",
      description: "Line 1\nLine 2",
      url: "https://example.test/events/evt-123",
      now: new Date("2026-12-16T00:00:00Z"),
    });

    expect(ics).toContain("\r\n");
    expect(ics).toContain("UID:evt-123@event-command-center\r\n");
    expect(ics).toContain("DTSTAMP:20261216T000000Z\r\n");
    expect(ics).toContain("DTSTART:20261220T090000Z\r\n");
    expect(ics).toContain("DTEND:20261220T110000Z\r\n");
    expect(ics).toContain("SUMMARY:Winter Summit\\; Day 1\r\n");
    expect(ics).toContain("LOCATION:Main Hall\\, West Wing\r\n");
    expect(ics).toContain("DESCRIPTION:Line 1\\nLine 2\r\n");
    expect(ics).toContain("URL:https://example.test/events/evt-123\r\n");
    expect(ics).toContain("BEGIN:VALARM\r\nTRIGGER:-PT30M\r\n");
  });

  it("triggers browser anchor download with slugified .ics filename and revokes URL", () => {
    vi.useFakeTimers();
    const createObjectURL = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:calendar-url");
    const revokeObjectURL = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => {});

    const createdAnchors: HTMLAnchorElement[] = [];
    const origCreate = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation((tag: string) => {
      const el = origCreate(tag);
      if (tag === "a") {
        vi.spyOn(el as HTMLAnchorElement, "click").mockImplementation(() => {});
        createdAnchors.push(el as HTMLAnchorElement);
      }
      return el;
    });

    const filename = downloadEventIcs({
      eventId: "evt-1",
      name: "AI & Robotics Summit 2026!",
      startAt: "2026-12-20T09:00:00Z",
    });

    expect(filename).toBe("ai-robotics-summit-2026.ics");
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(createdAnchors[0]?.download).toBe("ai-robotics-summit-2026.ics");
    vi.advanceTimersByTime(1000);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:calendar-url");
    vi.useRealTimers();
  });
});
