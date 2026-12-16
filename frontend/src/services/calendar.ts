export interface EventCalendarInput {
  eventId: string;
  name: string;
  startAt: string;
  endAt?: string | null;
  description?: string | null;
  location?: string | null;
  url?: string | null;
  now?: Date;
}

/** Escapes special characters per RFC 5545 TEXT rules. */
export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

/** Formats an ISO timestamp string into UTC iCalendar date-time (`YYYYMMDDTHHMMSSZ`). */
export function formatIcsUtc(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid calendar timestamp: ${iso}`);
  }
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${date.getUTCFullYear()}` +
    `${pad(date.getUTCMonth() + 1)}` +
    `${pad(date.getUTCDate())}T` +
    `${pad(date.getUTCHours())}` +
    `${pad(date.getUTCMinutes())}` +
    `${pad(date.getUTCSeconds())}Z`
  );
}

/** Builds an RFC 5545 `.ics` calendar string for an event with a 30-minute reminder. */
export function buildEventIcs(input: EventCalendarInput): string {
  const startDate = new Date(input.startAt);
  if (Number.isNaN(startDate.getTime())) {
    throw new Error(`Invalid event start timestamp: ${input.startAt}`);
  }
  const parsedEnd = input.endAt ? new Date(input.endAt) : null;
  const endDate =
    parsedEnd &&
    !Number.isNaN(parsedEnd.getTime()) &&
    parsedEnd.getTime() > startDate.getTime()
      ? parsedEnd
      : new Date(startDate.getTime() + 2 * 60 * 60 * 1000);

  const stamp = formatIcsUtc((input.now ?? new Date()).toISOString());
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Event Command Center//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${input.eventId}@event-command-center`,
    `DTSTAMP:${stamp}`,
    `DTSTART:${formatIcsUtc(startDate.toISOString())}`,
    `DTEND:${formatIcsUtc(endDate.toISOString())}`,
    `SUMMARY:${escapeIcsText(input.name)}`,
  ];

  if (input.description?.trim()) {
    lines.push(`DESCRIPTION:${escapeIcsText(input.description.trim())}`);
  }
  if (input.location?.trim()) {
    lines.push(`LOCATION:${escapeIcsText(input.location.trim())}`);
  }
  if (input.url?.trim()) {
    lines.push(`URL:${input.url.trim()}`);
  }

  lines.push(
    "BEGIN:VALARM",
    "TRIGGER:-PT30M",
    "ACTION:DISPLAY",
    "DESCRIPTION:Event starts in 30 minutes",
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  );

  return lines.join("\r\n");
}

function buildIcsFilename(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  return `${slug || "event"}.ics`;
}

/** Generates and downloads a `.ics` calendar file in the browser. */
export function downloadEventIcs(input: EventCalendarInput): string {
  const ics = buildEventIcs(input);
  const filename = buildIcsFilename(input.name);
  const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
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
