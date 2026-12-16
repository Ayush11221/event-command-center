import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildCsv,
  buildCsvFilename,
  downloadCsv,
  escapeCsvCell,
} from "./csv-export";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("safe CSV exporter", () => {
  it("guards against spreadsheet formula injection and quotes RFC 4180 characters", () => {
    expect(escapeCsvCell("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
    expect(escapeCsvCell("+cmd|' /C calc'!A0")).toBe("'+cmd|' /C calc'!A0");
    expect(escapeCsvCell("-1+1")).toBe("'-1+1");
    expect(escapeCsvCell("@RISK")).toBe("'@RISK");
    expect(escapeCsvCell("  =HYPERLINK()")).toBe("'  =HYPERLINK()");
    expect(escapeCsvCell('Doe, "Jane"')).toBe('"Doe, ""Jane"""');
    expect(escapeCsvCell("Line 1\nLine 2")).toBe('"Line 1\nLine 2"');
    expect(escapeCsvCell(null)).toBe("");
    expect(escapeCsvCell(undefined)).toBe("");
  });

  it("adds UTF-8 BOM and CRLF line endings", () => {
    const csv = buildCsv(
      ["Name", "Status"],
      [
        ["Asha Rao", "ISSUED"],
        ["=bad", "FAILED"],
      ],
    );
    expect(csv.startsWith("\uFEFFName,Status\r\n")).toBe(true);
    expect(csv).toBe(
      "\uFEFFName,Status\r\nAsha Rao,ISSUED\r\n'=bad,FAILED\r\n",
    );
  });

  it("slugifies CSV filenames cleanly", () => {
    expect(buildCsvFilename("Winter Tech Summit!", "attendance-roster")).toBe(
      "winter-tech-summit-attendance-roster.csv",
    );
    expect(buildCsvFilename("", "results")).toBe("event-results.csv");
  });

  it("downloads the CSV blob via hidden anchor and revokes object URL", () => {
    vi.useFakeTimers();
    const createObjectURL = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:csv-url");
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

    const filename = downloadCsv("export.csv", ["Col"], [["Val"]]);
    expect(filename).toBe("export.csv");
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(createdAnchors[0]?.download).toBe("export.csv");
    vi.advanceTimersByTime(1000);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:csv-url");
    vi.useRealTimers();
  });
});
