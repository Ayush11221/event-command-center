import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export type FontCategory =
  "serif" | "sans-serif" | "display" | "handwriting" | "monospace";

export interface FontManifestEntry {
  font_id: string;
  family: string;
  category: FontCategory;
  weights: number[];
  files: Record<
    string,
    {
      ttf: string;
      ttfSha256: string;
      woff2: string;
    }
  >;
  woff2_path: string;
  sample_text: string;
}

interface FontManifestFile {
  version: number;
  fonts: FontManifestEntry[];
}

export interface FontAssetDescriptor {
  font_id: string;
  family: string;
  category: FontCategory;
  weights: number[];
  woff2_path: string;
  bold_woff2_path: string;
  sample_text: string;
}

const FONT_ALIASES: Record<string, string> = {
  sans: "plus-jakarta-sans",
  serif: "playfair-display",
};

function resolveFontsDir(): string {
  const candidates = [
    resolve(import.meta.dirname, "../../../assets/fonts"),
    resolve(import.meta.dirname, "../../../../backend/assets/fonts"),
    resolve(process.cwd(), "assets/fonts"),
    resolve(process.cwd(), "backend/assets/fonts"),
  ];
  for (const dir of candidates) {
    if (existsSync(resolve(dir, "manifest.json"))) return dir;
  }
  throw new Error("Certificate font assets directory not found");
}

let cachedDir: string | undefined;
let cachedManifest: FontManifestFile | undefined;
const bytesCache = new Map<string, Uint8Array>();

function loadManifest(): { dir: string; manifest: FontManifestFile } {
  if (!cachedDir || !cachedManifest) {
    cachedDir = resolveFontsDir();
    cachedManifest = JSON.parse(
      readFileSync(resolve(cachedDir, "manifest.json"), "utf8"),
    ) as FontManifestFile;
  }
  return { dir: cachedDir, manifest: cachedManifest };
}

export const FONT_CATALOG: readonly FontAssetDescriptor[] =
  loadManifest().manifest.fonts.map((entry) => ({
    font_id: entry.font_id,
    family: entry.family,
    category: entry.category,
    weights: entry.weights,
    woff2_path: entry.woff2_path,
    bold_woff2_path: entry.files["700"]?.woff2 ?? entry.woff2_path,
    sample_text: entry.sample_text,
  }));

export const ALL_FONT_IDS: readonly string[] = [
  "sans",
  "serif",
  ...FONT_CATALOG.map((f) => f.font_id),
];

export function resolveFontEntry(fontId: string): FontManifestEntry {
  const { manifest } = loadManifest();
  const canonicalId = FONT_ALIASES[fontId] ?? fontId;
  const entry = manifest.fonts.find((item) => item.font_id === canonicalId);
  if (!entry) {
    throw new Error(`Unsupported certificate font: ${fontId}`);
  }
  return entry;
}

function readCachedTtf(fileName: string): Uint8Array {
  const existing = bytesCache.get(fileName);
  if (existing) return existing;
  const { dir } = loadManifest();
  const bytes = new Uint8Array(readFileSync(resolve(dir, fileName)));
  bytesCache.set(fileName, bytes);
  return bytes;
}

export function loadFontBytes(fontId: string): {
  fontId: string;
  family: string;
  regularBytes: Uint8Array;
  boldBytes: Uint8Array;
} {
  const entry = resolveFontEntry(fontId);
  const regularFile = entry.files["400"]?.ttf;
  if (!regularFile) {
    throw new Error(`Missing regular weight for font: ${entry.font_id}`);
  }
  const boldFile = entry.files["700"]?.ttf ?? regularFile;
  return {
    fontId: entry.font_id,
    family: entry.family,
    regularBytes: readCachedTtf(regularFile),
    boldBytes: readCachedTtf(boldFile),
  };
}
