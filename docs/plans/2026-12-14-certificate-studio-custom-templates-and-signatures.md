# Certificate Studio V2: Modal Polish, Signature Pad & Custom College Templates Plan

> **Status:** Draft plan for user review — **do not edit app code until approved.**
> **Goal:** Fix the clipped font picker modal, move the 12+ certificate template selector into a compact mobile-friendly popup modal, add drawn/uploaded organizer signatures, and enable uploading custom college/institutional certificate templates (PNG/JPEG/1-page PDF) with drag-and-drop field placement and full server-side security sanitization.

---

## 0. Root-Cause Diagnosis & Feasibility Audit

| Area | Current State / Root Cause Observed | Target Design |
| --- | --- | --- |
| **Font Browser Modal Clipping** ([FontBrowserModal.tsx](file:///c:/Users/ay936.DESKTOP-I7JB4HJ/Desktop/Capstone-project-Event-Management-integration-p1-d-settings/frontend/src/app/certificates/FontBrowserModal.tsx), [styles.css](file:///c:/Users/ay936.DESKTOP-I7JB4HJ/Desktop/Capstone-project-Event-Management-integration-p1-d-settings/frontend/src/styles.css)) | Base `button` sets `display: inline-flex; align-items: center; justify-content: center; text-align: center; min-height: 44px;`. `.cert-font-option` sets `display: grid` without clearing `align-items` / `justify-content`, and `.cert-font-modal-list` uses `display: grid` without `min-height: 0` or `flex-shrink: 0` on children — compressing rows to ~44px, centering headers, clipping specimens top/bottom, and applying a blue selection border (`--focus`). | Flex column scrollable list (`min-height: 0; display: flex; flex-direction: column; gap: 10px;`) with non-shrinking `.cert-font-option` cards (`flex-shrink: 0; height: auto; min-height: 84px; padding: 14px 16px; align-items: stretch; text-align: left;`), larger modal margins/padding (`24px`), neutral selection outline (`var(--text)`), and full specimen legibility on desktop and mobile. |
| **Template Selector Mobile Length** ([TemplateGallery.tsx](file:///c:/Users/ay936.DESKTOP-I7JB4HJ/Desktop/Capstone-project-Event-Management-integration-p1-d-settings/frontend/src/app/certificates/TemplateGallery.tsx)) | Renders all 12 cards inline in Step 2, creating a long vertical scroll stack on narrow mobile screens before reaching copy controls and Distribute. | Compact **Active Template Card** (matches `.cert-font-trigger-row`) + **`TemplateBrowserModal`** popup dialog with category pills (`All`, `Academic`, `Executive`, `Editorial`, `Modern`, `Minimal`, `Custom`), search bar, thumbnail previews, and quick jump to **Upload Custom Template**. |
| **Signatory Signature** ([CertificateEditorForm.tsx](file:///c:/Users/ay936.DESKTOP-I7JB4HJ/Desktop/Capstone-project-Event-Management-integration-p1-d-settings/frontend/src/app/certificates/CertificateEditorForm.tsx)) | Only plain text `signatory_name` and `signatory_role` exist (`pdf.ts` draws a line + text). | **`SignatureModal`** allowing: (1) **Draw on blank HiDPI `<canvas>` pad** (pointer/touch Ink smooth curve, ink color Obsidian/Navy/Cobalt, pen width, Undo/Clear, auto-trim transparent bounds to PNG) or (2) **Upload PNG/JPEG signature** (with optional client-side white-paper knockout to transparent PNG). Stored server-side as an immutable event-scoped asset and embedded in both live preview & A4 PDF via `pdfDoc.embedPng`. |
| **Custom Institutional Template** ([pdf.ts](file:///c:/Users/ay936.DESKTOP-I7JB4HJ/Desktop/Capstone-project-Event-Management-integration-p1-d-settings/backend/src/modules/certificates/pdf.ts), [renderer.ts](file:///c:/Users/ay936.DESKTOP-I7JB4HJ/Desktop/Capstone-project-Event-Management-integration-p1-d-settings/backend/src/modules/certificates/renderer.ts)) | Templates are fixed to the 12 programmatic layouts in `template-catalog.ts`; `express.json` limit is `16kb`; `PDF_LIMIT` is `1 MiB`; Docker `api` runs `read_only: true`. | Upload **PNG, JPEG, or 1-page PDF** to PostgreSQL (`CertificateStudioAsset` table, deduplicated by `(eventId, kind, sha256)`) via a dedicated asset upload route (`<= 1.2 MiB`), sanitize PDFs cleanly via `outDoc.embedPdf(srcDoc, [0])`, render 1-page PDF backgrounds in-browser via lazy-loaded `pdfjs-dist` `?url` worker (`'self'` CSP safe), and let organizers toggle, preset, drag, and arrow-nudge dynamic overlays (`Recipient Name`, optional `Body/Date`, optional `Title`, `Signature + Signatory`, `QR Seal`, `Credential ID`) with 1:1 `capHeight` coordinate parity in `pdf-lib`. |

---

## 0.5 Open-Source GitHub Findings Integrated Into This Plan

| GitHub Reference | Mechanism Studied | How We Upgrade Our Custom Studio Design |
| --- | --- | --- |
| **`gdg-raipur/certify`** | Long-name boundary stress preview (`Jump to longest name`), auto font shrink-to-fit within box width, and arrow-key micro-nudging over custom image templates | Add **"Preview longest roster name"** toggle in `CertificateSpecimenPreview`, proportional shrink-to-fit text measurement in both CSS & `pdf.ts` (`min 12 pt`) when names exceed `max_width_pct`, and accessible Arrow-key nudging (`0.5%` / `Shift+Arrow 2%`) alongside pointer dragging. |
| **`pdfme/pdfme` (`@pdfme/ui`, `@pdfme/generator`)** | Top-left schema coordinates vs `pdf-lib` baseline origin, 1:1 preview-to-PDF parity, and safe-zone/snap alignment | Store normalized `% (x_pct, y_pct)` center anchors and match CSS preview boxes (`translate(-50%, -50%)`) with `fontkit` `capHeight` vertical centering in `pdf.ts` (`baselineY = centerY - capHeight / 2`), plus 50% Center X/Y snap hairlines & 5% safe-margin guides while dragging. |
| **`szimek/signature_pad`** | Variable-width quadratic Bezier stroke smoothing + canvas bounding-box trimming (`trim-canvas` / `getImageData` alpha scan) | Implement smooth pointer velocity strokes (`1.4–3.4 px` quadratic curves) in zero-dependency TS, auto-crop excess blank borders on export (`8 px` pad), offer white-paper luminosity knockout for photographed uploads + optional Dark/Midnight light-ink inversion, and cache saved signatures per event. |
| **Vite + `pdfjs-dist` (`worker-src 'self'` pattern)** | Lazy-loaded `pdf.worker.min.mjs?url` same-origin worker rendering PDF Page 1 onto canvas without weakening `default-src 'self'` CSP | Only when `template_id === "custom-uploaded"` has a PDF background, dynamically import `pdfjs-dist` (zero initial bundle overhead) and render Page 1 cleanly beneath the draggable field handles (verified compatible with `docker/Caddyfile` `'self'` CSP). |
| **Lightweight StudioUX (`bbinxx` / Canva pattern)** | Quick preset starting points + reusable uploaded templates instead of rebuilding layouts per batch | Provide **3 one-click overlay presets** (`Minimal: Name + QR`, `Name + Signature + QR`, `Blank Paper: All Dynamic Fields`) and list previously uploaded templates/signatures per event in `CertificateStudioAsset` for instant reuse. |

---

## 1. Decisions & Defaults to Confirm

1. **Custom Template Default Overlays:** Default new uploads to **`Recipient Name` + `Verification QR Seal` + optional `Signature`** toggled ON, and `Title`/`Subtitle`/`Body` toggled OFF so existing text/logos printed on a college letterhead are not overwritten. Organizers can enable or reposition any field interactively.
2. **File Formats & Paper Orientation:** Support **PNG, JPEG, and single-page PDF** (max **1.2 MiB** upload; browser auto-scales/compresses large PNG/JPEG images onto <= 2400px before upload). Automatically match **A4 Landscape (`841.89 x 595.28 pt`)** or **A4 Portrait (`595.28 x 841.89 pt`)** based on the uploaded asset's aspect ratio.

---

## 2. Phase 1 — Database Schema, Contracts & Docs Sync (`database/`, `docs/`)

### 2.1 Additive Database Migration (`database/prisma/schema.prisma` & `migrations/20261214000000_certificate_custom_assets`)
- Add `CertificateStudioAsset` model:
  - `id String @id @default(uuid()) @db.Uuid`
  - `eventId String @db.Uuid` (FK -> `Event`)
  - `uploadedByUserId String @db.Uuid` (FK -> `User`)
  - `kind String @db.VarChar(24)` (`"CUSTOM_TEMPLATE" | "SIGNATURE"`)
  - `mimeType String @db.VarChar(64)` (`"image/png" | "image/jpeg" | "application/pdf"`)
  - `sha256 String @db.VarChar(64)`
  - `byteLength Int`
  - `width Int`, `height Int` (pixels for raster, points for PDF)
  - `bytes Bytes`
  - `createdAt DateTime @default(now()) @db.Timestamptz(3)`
  - `@@unique([eventId, kind, sha256])` + `@@index([eventId, kind, createdAt])`
- DB Check constraints & role safety:
  - Enforce `kind IN ('CUSTOM_TEMPLATE', 'SIGNATURE')`, `mimeType IN ('image/png', 'image/jpeg', 'application/pdf')`, `byteLength > 0 AND byteLength <= 1258291` (`1.2 MiB`), `width BETWEEN 32 AND 4500`, `height BETWEEN 32 AND 4500`.
  - Keep existing `Certificate`, `CertificateIssueWork`, and `CertificateBatch` immutable triggers and append-only invariants completely intact; reuse existing `customization Json?` columns to store `signature_asset_id`, `custom_template_asset_id`, and `custom_layout`.
  - Add migration integration test (`backend/src/modules/certificates/custom-assets-migration.integration.test.ts`) confirming existing rows, grants (`eoc_app`), and constraints work cleanly on PostgreSQL.

### 2.2 OpenAPI, Security & PRD Documentation
- Update [PRD.md](file:///c:/Users/ay936.DESKTOP-I7JB4HJ/Desktop/Capstone-project-Event-Management-integration-p1-d-settings/docs/PRD.md), [REQUIREMENTS.md](file:///c:/Users/ay936.DESKTOP-I7JB4HJ/Desktop/Capstone-project-Event-Management-integration-p1-d-settings/docs/requirements/REQUIREMENTS.md), [SECURITY_PLAN.md](file:///c:/Users/ay936.DESKTOP-I7JB4HJ/Desktop/Capstone-project-Event-Management-integration-p1-d-settings/docs/security/SECURITY_PLAN.md), [DESIGN_SYSTEM.md](file:///c:/Users/ay936.DESKTOP-I7JB4HJ/Desktop/Capstone-project-Event-Management-integration-p1-d-settings/docs/design/DESIGN_SYSTEM.md), [API_CONTRACT.md](file:///c:/Users/ay936.DESKTOP-I7JB4HJ/Desktop/Capstone-project-Event-Management-integration-p1-d-settings/docs/api/API_CONTRACT.md), and [SLICE_13_OPENAPI.json](file:///c:/Users/ay936.DESKTOP-I7JB4HJ/Desktop/Capstone-project-Event-Management-integration-p1-d-settings/docs/api/SLICE_13_OPENAPI.json).
- Document custom upload threat model:
  - SVG / HTML / polyglot rejection via magic-byte + header inspection.
  - Pixel-bomb (`IHDR` / `SOF` > `16M` px) DoS guards before worker load.
  - Uploaded PDF flattening via `outDoc.embedPdf(srcDoc, [0])` inside the isolated `Worker` thread so active PDF scripting (`/JavaScript`, `/OpenAction`, `/AA`, `/AcroForm` triggers, `/EmbeddedFiles`) is stripped.
  - Event-scoped IDOR prevention: backend verifies every referenced `signature_asset_id` / `custom_template_asset_id` belongs to the exact `:eventId` and matches the expected `kind` before rendering or queueing a batch.
- Update `tests/contract/slice13-schema.mts` and validate with `node scripts/validate-openapi.mjs`.

---

## 3. Phase 2 — Backend Assets API, Sanitization & Worker PDF Compositing (`backend/`)

### 3.1 Upload Validation & Event-Scoped Asset Endpoints ([assets.ts](file:///c:/Users/ay936.DESKTOP-I7JB4HJ/Desktop/Capstone-project-Event-Management-integration-p1-d-settings/backend/src/modules/certificates/assets.ts), [http.ts](file:///c:/Users/ay936.DESKTOP-I7JB4HJ/Desktop/Capstone-project-Event-Management-integration-p1-d-settings/backend/src/modules/certificates/http.ts))
- **Routes (protected by `authenticate` + `staffScope(tx, actor, eventId)` — Organizer or assigned active `EVENT_ADMIN` only):**
  - `GET /api/v1/events/:eventId/certificate-assets`: lists uploaded custom templates & saved signatures for that event (metadata only: `asset_id`, `kind`, `mime_type`, `width`, `height`, `created_at` — zero bytes in list JSON).
  - `POST /api/v1/events/:eventId/certificate-assets`: requires `requireCsrf`; uses a **feature-local body parser (`<= 1.3 MiB`) isolated strictly to this route** (leaving the `16kb` parser on all JSON command routes intact!) accepting JSON with validated base64/data or raw binary (`x-asset-kind: CUSTOM_TEMPLATE | SIGNATURE`, exact `Content-Type` allowlist `image/png | image/jpeg | application/pdf`).
  - `GET /api/v1/events/:eventId/certificate-assets/:assetId`: streams raw asset bytes with `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox`, `Cache-Control: private, max-age=3600` for Studio live preview `<img>` / PDF embedding under strict `'self'` CSP.
- **Validation & Sanitization Rules (`assets.ts`):**
  - Signature allows only `image/png` or `image/jpeg` (`<= 512 KB`, `32..2400 px`).
  - Custom Template allows `image/png`, `image/jpeg`, or `application/pdf` (`<= 1.2 MiB`, `300..4500 px` raster or 1-page unencrypted PDF).
  - Parse PNG `IHDR` / JPEG `SOF0`/`SOF2` markers directly in TypeScript (no native C addons) to extract & bound `(width, height)` before DB write.
  - For PDF uploads: parse in isolated worker with `PDFDocument.load(bytes, { ignoreEncryption: false })`, assert `getPages().length === 1` and bounded page dimensions, reject interactive `/AcroForm` scripts, and re-wrap cleanly (`embedPdf(src, [0])` -> `save()`) storing the clean sanitized single-page PDF bytes so stored assets cannot retain executable triggers.
  - Deduplicate per event via `(eventId, kind, sha256)` returning existing `asset_id` cleanly (`200` / `201`).

### 3.2 Contract Extensions & Worker Limits ([contract.ts](file:///c:/Users/ay936.DESKTOP-I7JB4HJ/Desktop/Capstone-project-Event-Management-integration-p1-d-settings/backend/src/modules/certificates/contract.ts), [template-catalog.ts](file:///c:/Users/ay936.DESKTOP-I7JB4HJ/Desktop/Capstone-project-Event-Management-integration-p1-d-settings/backend/src/modules/certificates/template-catalog.ts), [renderer.ts](file:///c:/Users/ay936.DESKTOP-I7JB4HJ/Desktop/Capstone-project-Event-Management-integration-p1-d-settings/backend/src/modules/certificates/renderer.ts))
- Add `"custom-uploaded"` descriptor to `TEMPLATE_CATALOG` (`category: "custom"` or filtered under Custom Upload).
- Extend `CertificateCustomization` strict allowlist (`objectBody`) with:
  - `signature_asset_id?: string | null` (UUID)
  - `custom_template_asset_id?: string | null` (UUID, required whenever `template_id === "custom-uploaded"`)
  - `custom_layout?: CustomOverlayLayout | null` with strictly validated normalized overlay slots:
    - `orientation`: `"auto" | "landscape" | "portrait"`
    - `fields`: fixed keys (`recipient_name`, `title`, `subtitle`, `body`, `issuer`, `signatory`, `issued_at`, `certificate_number`, `qr_seal`), each `{ enabled: boolean, x_pct: number (2..98), y_pct: number (2..98), font_size_pt?: number (8..64), max_width_pct?: number (20..95), align?: "left" | "center" | "right", color?: "#RRGGBB" }`.
- Raise `PDF_LIMIT` from `1 MiB` to `2 * 1024 * 1024` (`2 MiB`, still safely under SMTP/Brevo payload caps) and benchmark `worker_threads` memory/latency (`maxOldGenerationSizeMb: 64 -> 96` MB, `timeout: 2000 -> 4000 ms` if benchmark requires).

### 3.3 Vector + Asset PDF Compositing ([pdf.ts](file:///c:/Users/ay936.DESKTOP-I7JB4HJ/Desktop/Capstone-project-Event-Management-integration-p1-d-settings/backend/src/modules/certificates/pdf.ts), [service.ts](file:///c:/Users/ay936.DESKTOP-I7JB4HJ/Desktop/Capstone-project-Event-Management-integration-p1-d-settings/backend/src/modules/certificates/service.ts), [studio.ts](file:///c:/Users/ay936.DESKTOP-I7JB4HJ/Desktop/Capstone-project-Event-Management-integration-p1-d-settings/backend/src/modules/certificates/studio.ts), [batch-work.ts](file:///c:/Users/ay936.DESKTOP-I7JB4HJ/Desktop/Capstone-project-Event-Management-integration-p1-d-settings/backend/src/modules/certificate-delivery/batch-work.ts))
- Resolve `signatureAsset` and `customTemplateAsset` bytes inside `studioPreviewRequest` / `CertificateService` / `CertificateBatches` worker loop by verifying `asset.eventId === eventId` before invoking `renderPdf(input)`.
- In `pdf.ts`:
  - **Signature support across ALL templates (built-in + custom):** When `signatureAssetBytes` is present, embed PNG/JPEG cleanly, scale proportionally inside max box `(132 x 42 pt)`, and draw centered directly above the signatory rule & typed `signatory_name` / `signatory_role`.
  - **Custom Uploaded Template rendering (`template_id === "custom-uploaded"`):**
    - Determine page geometry (`A4 Landscape 841.89 x 595.28` or `A4 Portrait 595.28 x 841.89` from `orientation === "auto"` natural ratio).
    - Draw full-bleed background:
      - Raster (`image/png`, `image/jpeg`): embed & fit cleanly edge-to-edge / contain without clipping important edges (`drawImage`).
      - Sanitized 1-page PDF: `const [bgPage] = await doc.embedPdf(customTemplateBytes, [0]);` -> `page.drawPage(bgPage, { x, y, width, height })` preserving full vector sharpness!
    - Draw enabled dynamic overlays using normalized coordinates converted deterministically (`x_pct, y_pct` treated as center anchor, `baselineY = centerY - capHeight / 2` matching HTML CSS preview 1:1 across serif/sans/script fonts), automatic width shrink-to-fit (clamped down to `>= 12 pt` when long attendee names would overflow `max_width_pct`), selected Google Font + `fontkit` glyph check, signature image placement inside the `signatory` block, and crisp non-PII verification QR seal placement inside `qr_seal`.

---

## 4. Phase 3 — Frontend UI Fixes, Signature Pad & Custom Template Canvas (`frontend/`)

### 4.1 Polish `FontBrowserModal` & `styles.css`
- Fix `.cert-font-modal` spacing (`padding: 24px; gap: 16px`), `.cert-font-modal-list` (`display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; overflow-y: auto; gap: 10px; padding: 4px 6px 8px 2px;`), and `.cert-font-option` (`display: flex; flex-direction: column; align-items: stretch; justify-content: flex-start; flex-shrink: 0; height: auto; min-height: 84px; padding: 14px 16px; gap: 8px; text-align: left;`) so fonts display unclipped, full-width, well-spaced, and highlighted with crisp monochrome `var(--text)` active border (`0` blue halo).

### 4.2 Compact Template Selector Trigger + `TemplateBrowserModal.tsx`
- Create [TemplateBrowserModal.tsx](file:///c:/Users/ay936.DESKTOP-I7JB4HJ/Desktop/Capstone-project-Event-Management-integration-p1-d-settings/frontend/src/app/certificates/TemplateBrowserModal.tsx):
  - Mirrors the polished `FontBrowserModal` structure (header + close button, search box, category tabs including **`Custom Template`**, responsive card grid, keyboard `Escape` + backdrop dismiss + focus return).
  - Shows a **Selected Template Trigger Bar** inside Step 2 (`Design & layout`) with mini paper swatch, selected template title/category (or `"Custom institutional template"` badge), and **"Browse templates (12)"** button — keeping Step 2 compact on mobile (`360px`–`480px`) while giving access to all layouts inside the popup.

### 4.3 Signatory Signature Pad & Upload (`SignatureModal.tsx`)
- Create [SignatureModal.tsx](file:///c:/Users/ay936.DESKTOP-I7JB4HJ/Desktop/Capstone-project-Event-Management-integration-p1-d-settings/frontend/src/app/certificates/SignatureModal.tsx):
  - Accessible modal opened from `CertificateEditorForm` (`Draw / upload signature`).
  - **Draw tab:** Blank crisp white drawing pad (`touch-action: none`, HiDPI canvas, velocity-sensitive Bezier curve stroke interpolation modeled on `szimek/signature_pad`, ink color picker `Black / Navy / Cobalt`, stroke width `Thin / Medium / Bold`, Undo, Clear, auto-trim transparent bounding box via `getImageData` scan so signatures sit large and centered above the rule).
  - **Upload tab:** File input (`.png, .jpg, .jpeg`), preview canvas, **"Clean white paper background"** luminosity knockout + optional **"Light ink tint"** toggle (for dark templates like `Executive Midnight`), auto-scale max `900 x 360` PNG.
  - Submits to `POST /api/v1/events/:eventId/certificate-assets`, attaches `signature_asset_id` into `customization`, and shows saved event signatures for 1-click reuse plus thumbnail + `Remove` button in `CertificateEditorForm`.

### 4.4 Custom Template Uploader & Interactive Overlay Positioning ([CustomTemplateSection.tsx](file:///c:/Users/ay936.DESKTOP-I7JB4HJ/Desktop/Capstone-project-Event-Management-integration-p1-d-settings/frontend/src/app/certificates/CustomTemplateSection.tsx), [CertificateSpecimenPreview.tsx](file:///c:/Users/ay936.DESKTOP-I7JB4HJ/Desktop/Capstone-project-Event-Management-integration-p1-d-settings/frontend/src/app/certificates/CertificateSpecimenPreview.tsx))
- Add `pdfjs-dist` (`import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url"`) via lazy `import()` ONLY when rendering/uploading an `application/pdf` custom template (`'self'` CSP compliant, zero initial page load weight, instant client single-page validation).
- When organizer selects **Custom Template** (from `TemplateBrowserModal` or the Custom quick card in Step 2):
  - Shows uploader dropzone/button (`PNG`, `JPEG`, or 1-page `PDF`; client pre-validates magic header/type and scales oversized raster images smoothly cleanly to `<= 1.1 MiB` JPEG/PNG) + gallery of previously uploaded templates for the current event.
  - Shows **3 One-Click Overlay Presets** (`Minimal: Name + QR`, `Name + Signature + QR`, `Blank Paper: All Dynamic Fields`) + clean **Overlay Fields Panel**: switches for `Recipient Name`, `Citation Body`, `Title`, `Signatory & Signature`, `Issue Date`, `Certificate ID`, and `QR Seal`; per-field `Size`, `Alignment`, `Color`, and numeric `X% / Y%` controls.
  - **Interactive Drag & Keyboard-Nudge Placement on `CertificateSpecimenPreview`:**
    - Renders the uploaded PNG/JPEG background `<img>` (or lazy `pdfjs-dist` Page 1 `<canvas>`) cleanly inside `'self'` CSP.
    - Adds **"Preview longest name"** roster toggle (`gdg-raipur/certify` pattern) right above the canvas to verify worst-case name fit before issuing.
    - Each enabled overlay renders as a focusable draggable pill (`tabIndex={0}`, Arrow keys nudge `0.5%` / `Shift+Arrow 2%`) with 50% Center X / Y snap hairlines and a 5% safe-margin box while dragging. Dragging commits `(x_pct, y_pct)` directly into `customization.custom_layout`.
  - `"Render official server A4 PDF preview"` sends `{ template_id: "custom-uploaded", font_id, customization: { ..., custom_template_asset_id, signature_asset_id, custom_layout } }` so the organizer confirms exact `pdf-lib` output before clicking **Distribute**.

---

## 5. Phase 4 — Automated Tests, Security & E2E Verification (`tests/`, `backend/`, `frontend/`)

1. **Backend Unit & Integration Tests:**
   - Asset upload validation tests (`assets.test.ts`): reject SVG, HTML-in-PNG polyglot, oversized dimensions (`> 4500 px`), encrypted PDF, multi-page PDF, cross-event `assetId` IDOR (`400`/`404`), unauthenticated/participant/scanner RBAC (`401`/`403`).
   - PDF sanitization & compositing tests (`pdf.test.ts` + `studio.integration.test.ts`): verify signature PNG overlays on built-in templates AND custom PNG/JPEG/1-page-PDF background templates render `< PDF_LIMIT`, strip injected PDF actions via `embedPdf`, and work inside `CertificateBatch` + batch retry durability.
2. **Frontend Unit & UI Tests (`Certificates.test.tsx`, `theme-contrast.test.ts`):**
   - Test `FontBrowserModal` unclipped sizing/selection, `TemplateBrowserModal` search/category/custom filter, `SignatureModal` drawing/clear/upload flow, custom template layout toggles & `X%/Y%` updates, and mobile responsive rendering.
3. **End-to-End Playwright + Axe (`tests/e2e/slice13-certificate-studio.mjs`):**
   - Test opening `FontBrowserModal` & `TemplateBrowserModal`, drawing/uploading a signature PNG + custom college PNG/PDF certificate template, previewing real PDF, distributing via SMTP trap, checking PDF attachment contains custom background + recipient name + signature, and verifying `0` Axe WCAG 2.2 AA violations across Light/Dark at `1366px` and `360px`.
4. **Local Demo Stack Refresh (`p1d-settings-demo`):**
   - Run full `lint`, `typecheck`, backend & frontend test suites, `validate-openapi.mjs`, E2E, and rebuild `p1d-settings-demo` containers + deploy new Prisma migration for your local review at `https://127.0.0.1:8443`.
