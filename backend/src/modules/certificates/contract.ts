import { PDFDocument, StandardFonts } from "pdf-lib";
import { ApiError } from "../auth/errors.js";
import { ALL_FONT_IDS } from "./font-catalog.js";
import { templateIds } from "./template-catalog.js";

export const RULE = "CERT_ELIGIBILITY_V1";
export const PDF_LIMIT = 2 * 1024 * 1024;
export const templates = templateIds;
export const fonts = ALL_FONT_IDS;

export const CUSTOM_OVERLAY_KEYS = [
  "recipient_name",
  "title",
  "subtitle",
  "body",
  "issuer",
  "signatory",
  "issued_at",
  "certificate_number",
  "qr_seal",
] as const;

export type CustomOverlayFieldKey = (typeof CUSTOM_OVERLAY_KEYS)[number];
export type CustomOverlayAlign = "left" | "center" | "right";
export type CustomOverlayFontWeight = "normal" | "bold";
export type CustomLayoutOrientation = "auto" | "landscape" | "portrait";

export interface CustomOverlayField {
  enabled: boolean;
  x_pct: number;
  y_pct: number;
  font_size_pt?: number;
  max_width_pct?: number;
  align?: CustomOverlayAlign;
  color?: string;
  font_id?: string;
  font_weight?: CustomOverlayFontWeight;
}

export interface CustomOverlayLayout {
  orientation?: CustomLayoutOrientation;
  fields?: Partial<Record<CustomOverlayFieldKey, CustomOverlayField>>;
}

export const DEFAULT_CUSTOM_OVERLAY_FIELDS: Record<
  CustomOverlayFieldKey,
  Required<CustomOverlayField>
> = {
  recipient_name: {
    enabled: true,
    x_pct: 50,
    y_pct: 48,
    font_size_pt: 30,
    max_width_pct: 76,
    align: "center",
    color: "#14161C",
    font_id: "",
    font_weight: "bold",
  },
  title: {
    enabled: false,
    x_pct: 50,
    y_pct: 22,
    font_size_pt: 22,
    max_width_pct: 78,
    align: "center",
    color: "#14161C",
    font_id: "",
    font_weight: "bold",
  },
  subtitle: {
    enabled: false,
    x_pct: 50,
    y_pct: 36,
    font_size_pt: 11,
    max_width_pct: 70,
    align: "center",
    color: "#5C5D68",
    font_id: "",
    font_weight: "normal",
  },
  body: {
    enabled: false,
    x_pct: 50,
    y_pct: 60,
    font_size_pt: 13,
    max_width_pct: 76,
    align: "center",
    color: "#363842",
    font_id: "",
    font_weight: "normal",
  },
  issuer: {
    enabled: false,
    x_pct: 50,
    y_pct: 14,
    font_size_pt: 11,
    max_width_pct: 60,
    align: "center",
    color: "#5C5D68",
    font_id: "",
    font_weight: "bold",
  },
  signatory: {
    enabled: false,
    x_pct: 24,
    y_pct: 80,
    font_size_pt: 11,
    max_width_pct: 28,
    align: "center",
    color: "#14161C",
    font_id: "",
    font_weight: "bold",
  },
  issued_at: {
    enabled: false,
    x_pct: 50,
    y_pct: 78,
    font_size_pt: 10,
    max_width_pct: 36,
    align: "center",
    color: "#5C5D68",
    font_id: "",
    font_weight: "normal",
  },
  certificate_number: {
    enabled: false,
    x_pct: 50,
    y_pct: 83,
    font_size_pt: 9.5,
    max_width_pct: 48,
    align: "center",
    color: "#5C5D68",
    font_id: "",
    font_weight: "normal",
  },
  qr_seal: {
    enabled: true,
    x_pct: 88,
    y_pct: 82,
    font_size_pt: 10,
    max_width_pct: 15,
    align: "center",
    color: "#14161C",
    font_id: "",
    font_weight: "normal",
  },
};

export interface CertificateCustomization {
  title?: string | null;
  subtitle?: string | null;
  body?: string | null;
  issuer?: string | null;
  signatory_name?: string | null;
  signatory_role?: string | null;
  accent_color?: string | null;
  show_qr_seal?: boolean;
  signature_asset_id?: string | null;
  custom_template_asset_id?: string | null;
  custom_layout?: CustomOverlayLayout | null;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeUuidField(
  raw: unknown,
  field: string,
): string | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || raw === "") return null;
  if (typeof raw !== "string" || !UUID_RE.test(raw.trim())) {
    throw new ApiError(400, "VALIDATION", `Invalid ${field}`, {
      details: { field },
    });
  }
  return raw.trim().toLowerCase();
}

function boundedNumber(
  raw: unknown,
  field: string,
  min: number,
  max: number,
): number {
  if (
    typeof raw !== "number" ||
    !Number.isFinite(raw) ||
    raw < min ||
    raw > max
  ) {
    throw new ApiError(400, "VALIDATION", `Invalid ${field}`, {
      details: { field },
    });
  }
  return Math.round(raw * 100) / 100;
}

function normalizeCustomLayout(
  raw: unknown,
): CustomOverlayLayout | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  const obj = objectBody(raw, ["orientation", "fields"]);
  let orientation: CustomLayoutOrientation | undefined;
  if (obj.orientation !== undefined) {
    if (
      typeof obj.orientation !== "string" ||
      !["auto", "landscape", "portrait"].includes(obj.orientation)
    ) {
      throw new ApiError(
        400,
        "VALIDATION",
        "Invalid custom_layout.orientation",
        {
          details: { field: "custom_layout" },
        },
      );
    }
    orientation = obj.orientation as CustomLayoutOrientation;
  }

  let fields:
    Partial<Record<CustomOverlayFieldKey, CustomOverlayField>> | undefined;
  if (obj.fields !== undefined) {
    const rawFields = objectBody(obj.fields, CUSTOM_OVERLAY_KEYS);
    const parsedFields: Partial<
      Record<CustomOverlayFieldKey, CustomOverlayField>
    > = {};
    for (const key of CUSTOM_OVERLAY_KEYS) {
      const f = rawFields[key];
      if (f === undefined) continue;
      const spec = objectBody(f, [
        "enabled",
        "x_pct",
        "y_pct",
        "font_size_pt",
        "max_width_pct",
        "align",
        "color",
        "font_id",
        "font_weight",
      ]);
      if (typeof spec.enabled !== "boolean") {
        throw new ApiError(
          400,
          "VALIDATION",
          `Invalid custom_layout.fields.${key}.enabled`,
        );
      }
      const next: CustomOverlayField = {
        enabled: spec.enabled,
        x_pct: boundedNumber(spec.x_pct, `${key}.x_pct`, 2, 98),
        y_pct: boundedNumber(spec.y_pct, `${key}.y_pct`, 2, 98),
      };
      if (spec.font_size_pt !== undefined) {
        next.font_size_pt = boundedNumber(
          spec.font_size_pt,
          `${key}.font_size_pt`,
          8,
          64,
        );
      }
      if (spec.max_width_pct !== undefined) {
        next.max_width_pct = boundedNumber(
          spec.max_width_pct,
          `${key}.max_width_pct`,
          15,
          95,
        );
      }
      if (spec.align !== undefined) {
        if (
          typeof spec.align !== "string" ||
          !["left", "center", "right"].includes(spec.align)
        ) {
          throw new ApiError(400, "VALIDATION", `Invalid ${key}.align`);
        }
        next.align = spec.align as CustomOverlayAlign;
      }
      if (spec.color !== undefined) {
        if (
          typeof spec.color !== "string" ||
          !/^#[0-9a-fA-F]{6}$/.test(spec.color.trim())
        ) {
          throw new ApiError(400, "VALIDATION", `Invalid ${key}.color`);
        }
        next.color = spec.color.trim().toUpperCase();
      }
      if (spec.font_id !== undefined) {
        if (spec.font_id === "" || spec.font_id === null) {
          next.font_id = "";
        } else if (
          typeof spec.font_id === "string" &&
          fonts.includes(spec.font_id.trim())
        ) {
          next.font_id = spec.font_id.trim();
        } else {
          throw new ApiError(400, "VALIDATION", `Invalid ${key}.font_id`);
        }
      }
      if (spec.font_weight !== undefined) {
        if (
          typeof spec.font_weight !== "string" ||
          !["normal", "bold"].includes(spec.font_weight)
        ) {
          throw new ApiError(400, "VALIDATION", `Invalid ${key}.font_weight`);
        }
        next.font_weight = spec.font_weight as CustomOverlayFontWeight;
      }
      parsedFields[key] = next;
    }
    fields = parsedFields;
  }

  return {
    ...(orientation ? { orientation } : {}),
    ...(fields ? { fields } : {}),
  };
}

export interface Selection {
  template_id: string;
  template_version: 1;
  font_id: string;
  customization?: CertificateCustomization;
}

export function objectBody(value: unknown, allowed: readonly string[]) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !allowed.includes(key))
  )
    throw new ApiError(400, "VALIDATION", "Invalid command body");
  return value as Record<string, unknown>;
}

const UNSAFE_TEXT = /[\p{Cc}\p{Cf}<>]/u;

function cleanOptionalField(
  raw: unknown,
  field: string,
  maxLength: number,
  allowNewlines = false,
): string | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (typeof raw !== "string") {
    throw new ApiError(400, "VALIDATION", `Invalid ${field}`, {
      details: { field },
    });
  }
  const normalized = (
    allowNewlines ? raw.replaceAll("\r\n", "\n").replaceAll("\r", "\n") : raw
  )
    .normalize("NFC")
    .trim();
  if (!normalized) return null;
  const checkSource = allowNewlines
    ? normalized.replaceAll("\n", " ")
    : normalized;
  if ([...normalized].length > maxLength || UNSAFE_TEXT.test(checkSource)) {
    throw new ApiError(400, "VALIDATION", `Invalid ${field}`, {
      details: { field },
    });
  }
  return normalized;
}

export function normalizeCustomization(
  value: unknown,
): CertificateCustomization | undefined {
  if (value === undefined) return undefined;
  const row = objectBody(value, [
    "title",
    "subtitle",
    "body",
    "issuer",
    "signatory_name",
    "signatory_role",
    "accent_color",
    "show_qr_seal",
    "signature_asset_id",
    "custom_template_asset_id",
    "custom_layout",
  ]);
  const title = cleanOptionalField(row.title, "title", 80);
  const subtitle = cleanOptionalField(row.subtitle, "subtitle", 80);
  const body = cleanOptionalField(row.body, "body", 280, true);
  const issuer = cleanOptionalField(row.issuer, "issuer", 100);
  const signatory_name = cleanOptionalField(
    row.signatory_name,
    "signatory_name",
    80,
  );
  const signatory_role = cleanOptionalField(
    row.signatory_role,
    "signatory_role",
    80,
  );

  let accent_color: string | null | undefined;
  if (row.accent_color !== undefined) {
    if (row.accent_color === null || row.accent_color === "") {
      accent_color = null;
    } else if (
      typeof row.accent_color === "string" &&
      /^#[0-9a-fA-F]{6}$/.test(row.accent_color.trim())
    ) {
      accent_color = row.accent_color.trim().toUpperCase();
    } else {
      throw new ApiError(400, "VALIDATION", "Invalid accent color", {
        details: { field: "accent_color" },
      });
    }
  }

  let show_qr_seal: boolean | undefined;
  if (row.show_qr_seal !== undefined) {
    if (typeof row.show_qr_seal !== "boolean") {
      throw new ApiError(400, "VALIDATION", "Invalid show_qr_seal", {
        details: { field: "show_qr_seal" },
      });
    }
    show_qr_seal = row.show_qr_seal;
  }

  const signature_asset_id = normalizeUuidField(
    row.signature_asset_id,
    "signature_asset_id",
  );
  const custom_template_asset_id = normalizeUuidField(
    row.custom_template_asset_id,
    "custom_template_asset_id",
  );
  const custom_layout = normalizeCustomLayout(row.custom_layout);

  const out: CertificateCustomization = {};
  if (title !== undefined) out.title = title;
  if (subtitle !== undefined) out.subtitle = subtitle;
  if (body !== undefined) out.body = body;
  if (issuer !== undefined) out.issuer = issuer;
  if (signatory_name !== undefined) out.signatory_name = signatory_name;
  if (signatory_role !== undefined) out.signatory_role = signatory_role;
  if (accent_color !== undefined) out.accent_color = accent_color;
  if (show_qr_seal !== undefined) out.show_qr_seal = show_qr_seal;
  if (signature_asset_id !== undefined)
    out.signature_asset_id = signature_asset_id;
  if (custom_template_asset_id !== undefined)
    out.custom_template_asset_id = custom_template_asset_id;
  if (custom_layout !== undefined) out.custom_layout = custom_layout;
  return Object.keys(out).length ? out : undefined;
}

export function selection(value: unknown): Selection {
  const body = objectBody(value, [
    "template_id",
    "template_version",
    "font_id",
    "customization",
  ]);
  if (
    typeof body.template_id !== "string" ||
    !templates.includes(body.template_id) ||
    body.template_version !== 1 ||
    typeof body.font_id !== "string" ||
    !fonts.includes(body.font_id)
  )
    throw new ApiError(
      400,
      "VALIDATION",
      "Select a supported template, version and font",
    );
  const customization = normalizeCustomization(body.customization);
  if (
    body.template_id === "custom-uploaded" &&
    !customization?.custom_template_asset_id
  ) {
    throw new ApiError(
      400,
      "VALIDATION",
      "Upload or select a custom certificate template",
      { details: { field: "custom_template_asset_id" } },
    );
  }
  return {
    template_id: body.template_id,
    template_version: 1,
    font_id: body.font_id,
    ...(customization ? { customization } : {}),
  };
}

let characterSet: Promise<Set<number>> | undefined;
export async function normalizeName(value: unknown) {
  const body = objectBody(value, ["recipient_name"]);
  if (typeof body.recipient_name !== "string")
    throw new ApiError(400, "VALIDATION", "Recipient name is required");
  const name = body.recipient_name.normalize("NFC").trim();
  if ([...name].length < 2 || [...name].length > 100)
    throw new ApiError(
      400,
      "VALIDATION",
      "Recipient name must contain 2–100 characters",
    );
  if (
    !/^[\p{Script=Latin} '\u2018\u2019.\-]+$/u.test(name) ||
    !/\p{L}/u.test(name)
  )
    throw new ApiError(
      422,
      "NAME_NOT_RENDERABLE",
      "Use supported Latin letters and name punctuation",
    );
  characterSet ??= PDFDocument.create().then((doc) => {
    const sans = doc
      .embedStandardFont(StandardFonts.Helvetica)
      .getCharacterSet();
    const serif = new Set(
      doc.embedStandardFont(StandardFonts.TimesRoman).getCharacterSet(),
    );
    return new Set(sans.filter((point) => serif.has(point)));
  });
  const supported = await characterSet;
  if ([...name].some((character) => !supported.has(character.codePointAt(0)!)))
    throw new ApiError(
      422,
      "NAME_NOT_RENDERABLE",
      "Name cannot be rendered with the supported fonts",
    );
  return name;
}

export function revokeReason(value: unknown) {
  const body = objectBody(value, ["reason"]);
  if (body.reason === undefined) return null;
  if (
    typeof body.reason !== "string" ||
    [...body.reason.trim()].length > 200 ||
    /[\p{Cc}\p{Cf}]/u.test(body.reason)
  )
    throw new ApiError(400, "VALIDATION", "Invalid revocation reason");
  return body.reason.trim() || null;
}

export function issueDate(time: Date | string, zone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(time));
  const get = (type: string) => parts.find((part) => part.type === type)!.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}
