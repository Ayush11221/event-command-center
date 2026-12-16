/** Escapes a single CSV cell per RFC 4180 and mitigates formula injection (`=`, `+`, `-`, `@`, `\t`, `\r`). */
export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let str = String(value);
  if (/^[\t\r ]*[=+\-@]|^[\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/** Builds a UTF-8 BOM + CRLF RFC 4180 CSV document. */
export function buildCsv(headers: string[], rows: unknown[][]): string {
  const headerLine = headers.map(escapeCsvCell).join(",");
  const rowLines = rows.map((row) => row.map(escapeCsvCell).join(","));
  return `\uFEFF${[headerLine, ...rowLines].join("\r\n")}\r\n`;
}

/** Builds a slugified `<name>-<suffix>.csv` download filename. */
export function buildCsvFilename(baseName: string, suffix: string): string {
  const slug = baseName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  return `${slug || "event"}-${suffix}.csv`;
}

/** Triggers a client-side CSV download and revokes the object URL. */
export function downloadCsv(
  filename: string,
  headers: string[],
  rows: unknown[][],
): string {
  const csv = buildCsv(headers, rows);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.style.display = "none";
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return filename;
}
