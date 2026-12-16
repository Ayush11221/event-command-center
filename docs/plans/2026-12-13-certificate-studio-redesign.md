# Certificate Studio Redesign & Distribution Pipeline Implementation Plan

> **For agentic execution:** Use executing-plans / subagent-driven development task-by-task **only after** resolving the `TBD` product decisions in Section 1 and getting user sign-off on PRD/Figma scope. Each coding task follows strict TDD: failing test -> minimal implementation -> passing test -> commit.

**Goal:** Replace the current manual-link Certificates UI and limited 3-template/2-font PDF generator with an end-to-end **Certificate Studio**: Completed/Live event dropdown selector, searchable checked-in participant checklist (zero link pasting), customizable certificate copy & layout fields, 12+ professional print-grade A4 templates, Google-Fonts-style typography browser backed by self-hosted static `.ttf` + `.woff2` assets, custom email paragraph composer, real-time animated dispatch progress via Socket.IO + Motion, and automatic Organizer failure-alert emails when certificate deliveries fail.

**Architecture Summary:** Keep strict separation of concerns (`Certificate` state `NOT_ELIGIBLE -> ELIGIBLE -> ISSUED -> REVOKED` independent of `CertificateDelivery` state `NOT_REQUIRED | PENDING -> SENDING -> SENT | FAILED | UNKNOWN`) and durable transactional idempotency/fencing/lease recovery. Upgrade the Node `worker_threads` PDF renderer (`pdf-lib` + `@pdf-lib/fontkit`) to embed static curated open-source TrueType fonts with glyph validation; snapshot organizer certificate copy and email template overrides on `CertificateBatch` so crash recovery and retries remain deterministic; push batch & delivery deltas over Socket.IO (`certificate.batch.progress`); and dispatch an idempotent Organizer alert email when a batch finishes with failures or a delivery hits terminal failure.

**Tech Stack:**
- **Existing Verified Stack:** React 19 + TypeScript + Vite (`frontend`), Express 5 + Node 22 + Prisma 7 / PostgreSQL (`backend`, `database`), `pdf-lib@1.17.1`, `qrcode@1.5.4`, `nodemailer@10.0.13`, `socket.io@4.8.4` / `socket.io-client@4.8.4`, `motion@14.0.0`, `lucide-react@1.53.0`, Vitest 5, Playwright 1.63 + `@axe-core/playwright`.
- **New Dependencies (Execution Phase Only):** `@pdf-lib/fontkit` (custom `.ttf`/`.otf` PDF embedding & subsetting) + curated self-hosted static `.ttf`/`.woff2` font pack generated from open-source Google Fonts (`google/fonts` + `@fontsource`) with a build-time SHA-256 manifest.

---

## 0. Tooling, Plugins, MCPs & Infrastructure Audit

| Tool / Plugin / Dependency | Current Status | Role in This Redesign | Action Required |
| --- | --- | --- | --- |
| **Figma MCP (`figma_figma`)** | Installed & signed in (`CHAØSAyush TM`) | Create Minimalist V2 Certificate Studio frames in file `nDFlia15znZtPkBhwulyOv` before frontend build | None — use directly in Phase 2 (`use_figma`, `get_screenshot`, `get_design_context`) |
| **Supabase MCP (`supabase_mcp`)** | Installed | Optional inspection of hosted Postgres logs/schema if deployed there | None for local Docker dev |
| **Vercel Plugin (`vercel-plugin`)** | Installed (not signed in) | Needed only when deploying/checking Vercel frontend logs & build headers | Sign in via Plugins Manager only if you want agent-assisted Vercel deployment checks |
| **`motion` (`14.0.0`) & `lucide-react` (`1.53.0`)** | Installed in `frontend/package.json` | Live animated email-sending rail, envelope pulse, status transitions (with `<MotionConfig reducedMotion="user">`) | None — reuse existing packages |
| **`@pdf-lib/fontkit`** | Not installed yet | Required by `pdf-lib@1.17.1` to embed Unicode `.ttf`/`.otf` fonts & measure `cmap` glyph coverage | `npm install @pdf-lib/fontkit --workspace=backend` in Phase 4 |
| **Font Asset Pack (`.woff2` + static `.ttf`)** | Not installed yet | Browser typography preview (`.woff2` under strict `'self'` CSP) paired 1:1 with static `.ttf` for `pdf-lib` worker | Scripted sync of static `.ttf` + `@fontsource` / `.woff2` into `backend/assets/fonts` + `frontend/public/fonts` in Phase 4 (`TBD` on Option A vs B below) |
| **Local SMTP Test Trap (`axllent/mailpit`)** | Not in compose overlays yet | Inspect rendered HTML/text certificate attachments & organizer failure-alert emails locally without spamming real inboxes | Optional addition to `docker/verification.yml` in Phase 6 |

---

## 0.5. Open-Source GitHub Workflow Research & Adopted Patterns

Studied open-source GitHub certificate builders, ticketing plugins, Google Font pickers, and TypeScript bulk-emailers to adopt proven UX and reliability patterns while keeping our server-authoritative PostgreSQL guarantees:

| Reference Project (GitHub) | Pattern / Workflow Studied | How We Adopt & Adapt for Event Command Center |
| --- | --- | --- |
| **`gdg-raipur/certify`** | Visual layout preview, variable placeholder chips (`{{name}}`, `{{event}}`) inside email composer, QR badge support, and targeted **retry-only-failed** dispatch | Adopt placeholder chips, fit-to-box recipient sizing, optional non-PII QR verification badge, and targeted `"Retry failed"` actions. *Improvement:* replace error-prone CSV uploads and browser SMTP credentials with Postgres-backed checked-in attendance selection and server-side Brevo/SMTP dispatch. |
| **`pretix-certificates` & `pretix-batch-emailer`** | Filtered attendee targeting inside the organizer event panel + unified per-attendee pass PDF endpoint | Adopt event/filter-driven recipient table directly inside `/certificates` + preserve pass-level owner download in `OwnerCertificatePanel`. |
| **`Mir-Inayat/qr-certificate`** | Unique credential ID (`certificateNumber`) + scannable QR verification seal on certificate PDFs | Render optional toggleable QR verification badge backed by non-PII credential URL (never encoding email/phone into QR per `SECURITY_PLAN.md`). |
| **`ae9is/react-fontpicker` & `samuelmeuli/font-picker-react`** | Avoiding browser stall when listing 50–1,600+ Google Fonts (lazy specimen loading / pre-generated SVG previews vs eager font binary downloads) | Lazy-load `.woff2` previews on scroll (`IntersectionObserver`) using the JS `new FontFace()` + `document.fonts.add()` API so strict `style-src 'self'` CSP in `docker/Caddyfile` stays intact without `'unsafe-inline'`. |
| **`pdf-lib` coordinate studio pattern (`sahilatahar/Certificate-Generator` vs `html-to-image`)** | Avoiding blurry `html-to-image -> jsPDF` PNG rasterization (`> 1 MB`, non-selectable PDF text) | Keep sharp backend vector PDFs (`pdf-lib` + `@pdf-lib/fontkit`) driven by one shared JSON layout geometry (`top-left` CSS preview mapped deterministically via `pdfY = 595.28 - yFromTop - fontSize`). |
| **TypeScript Brevo / Nodemailer Queue Patterns** | HTTP `429 Too Many Requests` + `Retry-After` handling and bounded burst pacing without Redis/BullMQ bloat when Postgres already holds durable jobs | **Critical bug caught in `backend/src/modules/email/brevo.ts:83-86`:** currently HTTP `429` falls into `>= 400 && < 500` and is marked permanently `FAILED`. Add `429` / `Retry-After` automatic backoff + per-second burst pacing inside our existing PostgreSQL delivery worker loop. |

---

## 1. Open Decisions (`TBD`) Requiring Confirmation Before Coding

Per `AGENTS.md`, `PRD.md`, and `OPEN_PRODUCT_DECISIONS.md` (`OPD-10`, `OPD-17`) currently lock several MVP guardrails that conflict with parts of the redesign unless explicitly updated:

1. **Participant Roster & Name Resolution (`TBD-CERT-01`):**
   - *Current code/PRD:* Organizers have no attendee list and must paste `registration_ids`; `service.ts` and `batch-work.ts` fail with `NAME_MISSING` unless the participant previously set a `CertificateRecipientName`.
   - *Proposed target behavior:* Add an event-scoped checked-in participant table on the Certificates page (for Organizer and assigned `EVENT_ADMIN` only) showing registration reference/code, resolved certificate name (`CertificateRecipientName` -> `User.displayName` fallback), masked delivery reachability (`a***@college.edu` or `"No verified email — Guest/Pass only"`), and certificate/delivery status.
   - *Decision needed:* Should the organizer also be allowed to type/override a participant's certificate name inline from the Certificates table if `User.displayName` / `CertificateRecipientName` is missing or spelled wrong, OR remain strictly owner/profile-derived?
2. **Guest Participant Email Delivery (`TBD-CERT-02`):**
   - *Current schema finding:* `GuestIdentity` (`registrations/identity.ts`) stores only `lookupHash`, NOT an encrypted email, so `certificate-delivery/delivery.ts` marks all guest registrations as `NOT_DELIVERABLE` (`"No verified deliverable email is available"`).
   - *Decision needed:* Keep guest delivery disabled in UI with clear `"Download via Pass / No email stored"` badge (recommended zero-PII-expansion default), OR encrypt & retain guest contact email during guest OTP verification (requires updating `SECURITY_PLAN.md` + `GuestIdentity` schema)?
3. **Font Library Strategy: Curated Offline vs Live Google Fonts (`TBD-CERT-03`):**
   - *Research finding:*
     - `docker/Caddyfile` (`line 15`) and `docker/Caddyfile.railway` (`line 12`) strictly enforce `Content-Security-Policy: default-src 'self'; style-src 'self'` — blocking external `fonts.googleapis.com` / `fonts.gstatic.com`.
     - `@pdf-lib/fontkit` requires **static `.ttf` or `.otf` font files**. Variable fonts (`[wght].ttf`) and `.woff2` files cause `Unknown font format` / glyph corruption in `pdf-lib`, and the backend container runs `read_only: true` with `64 MB` heap workers.
   - **Option A (Recommended Default): Self-Hosted Curated 56-Font Studio Catalog:** Pre-bundle **56–64 curated Google Fonts** across all 5 categories (*Serif*, *Sans Serif*, *Display*, *Handwriting / Script*, *Monospace*). Browser loads compressed `.woff2` from `'self'` (instant search, category filters, custom text specimen); backend embeds paired verified static `.ttf` files baked read-only into Docker (`backend/assets/fonts/`). Zero CSP loosening, zero SSRF, 100% deterministic PDF parity.
   - **Option B: Full 1,600+ Google Fonts Catalog:** Index metadata with `google-font-metadata`, relax Caddy/Vercel CSP to allow `https://fonts.googleapis.com` + `https://fonts.gstatic.com`, and allow outbound SSRF-pinned HTTPS fetch from `fonts.gstatic.com` into ephemeral cache in the backend worker (breaks offline Docker/airgapped runs and requires explicit external network tolerance).
4. **Organizer Failure Email Alert Policy (`TBD-CERT-04`):**
   - *Decision needed:* Send **one consolidated batch failure digest email** to the event organizer when a batch finishes with `failed_count > 0` or `unknown_count > 0` (prevents 100-email storms if Brevo/SMTP has an outage), AND send a single failure alert if a standalone single retry/send fails? Also: should organizer alert recipient default to the **event owner's** verified email (`Event.ownerUserId`) or the **triggering Event Admin/Organizer's** verified email (`batch.requestedByUserId`)?

---

## 2. Phase 1 — PRD, Security, OpenAPI & Documentation Sync

Synchronize authoritative specifications **before** modifying migrations or endpoints (`AGENTS.md` requirement).

### Task 1.1: Update Product & Security Docs
- **Files:**
  - Modify: `docs/PRD.md`
  - Modify: `docs/requirements/REQUIREMENTS.md` (`FR-CERT-001`..`FR-CERT-008`)
  - Modify: `docs/requirements/OPEN_PRODUCT_DECISIONS.md` (`OPD-10`, Certificate section)
  - Modify: `docs/architecture/CERTIFICATE_JOB_ARCHITECTURE.md`
  - Modify: `docs/architecture/REALTIME_ARCHITECTURE.md` (`certificate.batch.progress` topic)
  - Modify: `docs/security/SECURITY_PLAN.md`
  - Modify: `docs/design/DESIGN_SYSTEM.md` (Section 14 / certificate studio layout tokens)
- **Key Threat & Security Reasoning to Document:**
  - **Least-Privilege Roster Exposure:** Event-scoped candidate listing (`GET /events/:eventId/certificate-candidates`) is strictly gated to `Organizer` and assigned `EVENT_ADMIN` (`staffScope`), never `GATE_SECURITY`, `VOLUNTEER`, or participants. Only masked email hints (`a***@domain.com`) or deliverable booleans—never raw verified email addresses, phone numbers, OTP secrets, or QR credentials—leave the server in roster JSON.
  - **Email Content Injection & XSS Prevention:** Organizer-supplied email subjects are stripped of CR/LF/control chars (`[\r\n\p{Cc}\p{Cf}]`); organizer custom email body paragraphs are strictly plain-text/newline normalized and HTML-entity escaped before interpolation into the transactional HTML email layout (no raw user HTML rendered in emails). `Reply-To` (if enabled) uses only the verified account email of the authenticated organizer/admin from `VerifiedContact`, never arbitrary user-supplied addresses.
  - **PDF Rendering Safety:** Custom text fields (`title`, `subtitle`, `body`, `issuer`, `signatory_name`, `signatory_role`) are sanitized, control-char rejected, length-bounded, glyph-validated against the chosen `.ttf` `cmap`, and clamped inside fixed A4 box coordinates so text never overflows or produces multi-page DoS PDFs (`< 1 MiB`, worker timeout/heap-capped).

### Task 1.2: Update OpenAPI & Contract Schemas
- **Files:**
  - Modify: `docs/api/API_CONTRACT.md`
  - Modify: `docs/api/SLICE_9_OPENAPI.json` (expanded `Catalogue` templates/fonts, optional studio customization fields on preview/issue)
  - Modify: `docs/api/SLICE_10_OPENAPI.json` (batch customization payload, candidate roster endpoint, failure alert status fields)
  - Update: `backend/src/modules/certificates/contract.test.ts` and `tests/contract/slice9-schema.mts` / `slice10-schema.mts`
- **Verification:** `node scripts/validate-openapi.mjs` passes with zero schema errors.

---

## 3. Phase 2 — Figma Design First (`Minimalist V2`)

Follow the repository's established **Figma-first** workflow using the connected `figma_figma` MCP in file `nDFlia15znZtPkBhwulyOv`, canvas `4:2` (`Minimalist V2`).

### Task 2.1: Design Studio & Template Showcase Frames in Figma
- **Tools:** `figma_figma` (`use_figma`, `get_design_context`, `get_screenshot`).
- **Frames to Create / Update in `Minimalist V2` (`4:2`):**
  1. `Minimal 9B — Certificate Studio (Desktop Light 1440px)`:
     - **Top Workspace Header + Event Selector Bar:** Native-styled dropdown pill listing `Completed` events first (with date & eligible count badge) + `Live` events cleanly, zero URL/UUID inputs.
     - **Left Column — Recipients & Dispatch Queue:** Tab/segmented toggle (`Batch distribute` / `Issued & failed`), search input, filter pills (`Ready (N)`, `Issued`, `Delivery failed`, `No email`), clean 4-column selectable roster table (`Checkbox + Attendee`, `Certificate Name`, `Email / Reachability`, `Status`).
     - **Right Column — Visual Certificate Studio & Email Composer:**
       - Horizontal scrollable / expandable **12-Template Strip** + `"Browse all 12 templates"` gallery drawer.
       - **Google-Fonts-Style Selector Trigger** (`"Font: Playfair Display · Serif · Change ▾"`) + popover/drawer preview with search bar, category chips (`All`, `Serif`, `Sans`, `Display`, `Handwriting`, `Mono`), custom preview sample text input, and rendered specimen rows.
       - **Editable Certificate Copy Accordion/Fields** (`Header`, `Citation body`, `Host / Organization`, `Signatory 1 & 2`, `Accent swatch`, `Verify QR seal toggle`).
       - **Email Message Composer** (`Subject`, `Message paragraph` textarea with clickable variable chips `{{recipient_name}}`, `{{event_name}}`, optional `Reply-To me` switch).
       - **Live 1:1 A4 Certificate Specimen Canvas** updating live as template/font/text changes, plus `"Preview real PDF"` button.
  2. `Minimal 9C — Animated Live Dispatch & Delivery Outcome (Desktop Light/Dark)`:
     - Full-width progress rail showing `"Sending certificates..."` animation (`Generating PDFs` -> `Dispatching Emails` -> `Completed / Action Needed`), stacked breakdown pills (`Sent`, `Sending`, `Failed`, `No email`), live updating per-recipient rows, and persistent failure callout `"We sent an alert email to organizer@... — 3 deliveries failed [Retry failed]"`.
  3. `Minimal 14B — 12-Template Gallery Sheet` & `Mobile Certificate Studio (390px)` (Light & Dark).
- **Gate:** Capture screenshots via `get_screenshot`, share Figma links & previews with user for sign-off before coding frontend UI.

---

## 4. Phase 3 — Database Schema & Additive Migration (`database/`)

### Task 3.1: Expand Certificate Customization & Failure-Alert Persistence
- **Files:**
  - Modify: `database/prisma/schema.prisma`
  - Create: `database/prisma/migrations/20261213000000_certificate_studio_customization/migration.sql` (exact timestamped folder at implementation time)
  - Create/Update: `backend/src/modules/certificates/migration.integration.test.ts` & `backend/src/modules/certificate-delivery/migration.integration.test.ts`
- **Schema Changes (Additive & Backward-Compatible with existing Slice 9/10 rows):**
  1. Widen `templateId` and `fontId` from `VarChar(16)` / `VarChar(8)` to `VarChar(64)` across `Certificate`, `CertificateIssueWork`, and `CertificateBatch` (preserves `"classic"`, `"modern"`, `"minimal"`, `"sans"`, `"serif"` effortlessly while allowing rich slugs like `"editorial-serif"`, `"cormorant-garamond"`).
  2. Add structured JSONB / typed columns for **Certificate Studio customization** (`customization Json?` with `customTitle`, `customSubtitle`, `customBody`, `issuerLine`, `signatoryName`, `signatoryRole`, `accentColor`, `showQrSeal`) on:
     - `CertificateIssueWork`
     - `Certificate`
     - `CertificateBatch`
  3. Add **Email customization & Organizer failure alert tracking** on `CertificateBatch` (plus optional reference on `CertificateDelivery`):
     - `emailSubject String? @db.VarChar(200)`
     - `emailBody String? @db.VarChar(2500)`
     - `replyToOrganizer Boolean @default(false)`
     - `failureAlertStatus String? @db.VarChar(24)` (`PENDING | SENT | FAILED | NOT_REQUIRED`)
     - `failureAlertSentAt DateTime? @db.Timestamptz(3)`
     - `failureAlertRecipientHash String? @db.VarChar(64)` (redacted lookup hash, never plaintext PII)
     - On `CertificateDelivery`: `emailSubject String?`, `emailBody String?`, `replyToEncrypted String?`, `failureAlertNotifiedAt DateTime? @db.Timestamptz(3)` (tracks standalone single/retry failure alert without duplicate spam).
  4. Wait — ensure PostgreSQL triggers/grants in `database/prisma/migrations/*` (e.g. `eoc_app` least-privilege grants, if table/column permissions are explicit) are preserved and tested with `migration.test.mjs`!
- **TDD Verification:** Run Postgres upgrade/migration integration test verifying pre-existing certificates & batches remain readable and valid after migration.

---

## 5. Phase 4 — Backend Certificate Engine, Catalog, Roster, Realtime & Alerts (`backend/`)

### Task 4.1: Build Self-Hosted Google Fonts Asset Pipeline & Typographic Catalog
- **Files:**
  - Create: `scripts/sync-certificate-fonts.mjs` (dev/build tool that pulls pinned OFL/Apache static `.ttf` + `.woff2` pairs + writes `fonts-manifest.json` with SHA-256 digests)
  - Create: `backend/assets/fonts/` (56 static `.ttf` fonts across `serif`, `sans-serif`, `display`, `handwriting`, `monospace`, Regular + Bold where applicable)
  - Create: `frontend/public/fonts/` (matching `.woff2` subsets + `/certificate-fonts.css` served from `'self'`)
  - Create: `backend/src/modules/certificates/font-catalog.ts`
  - Modify: `docker/backend.Dockerfile` (ensure `COPY --from=build /app/backend/assets ./backend/assets` runs in the `runtime` stage, keeping container `read_only: true`!)
- **Implementation Notes:**
  - Pre-load/cache verified static `.ttf` bytes lazily or via bounded LRU cache in the PDF worker process cleanly (read-only from disk).
  - Never use variable fonts (`[wght].ttf`) or `.woff2` inside `@pdf-lib/fontkit`.

### Task 4.2: Benchmark & Harden PDF Worker for `@pdf-lib/fontkit` + 12 Templates
- **Files:**
  - Modify: `backend/package.json` (`@pdf-lib/fontkit`)
  - Create: `backend/src/modules/certificates/template-catalog.ts` (12 built-in templates with categories, accents, layout metadata, default titles/wording, and preview configs)
  - Modify: `backend/src/modules/certificates/contract.ts` (validate 12 template IDs, 56+ font IDs, sanitized customization schema, Unicode glyph check against chosen font)
  - Modify: `backend/src/modules/certificates/pdf.ts` (register `fontkit`, embed selected static `.ttf` Regular/Bold with `{ subset: true }` — or benchmarked setting verifying Chrome/PDF viewer compatibility — implement vector drawing routines for all 12 A4 layouts + optional QR verification URL/badge + organizer editable fields + safe multiline text wrapping)
  - Modify: `backend/src/modules/certificates/renderer.ts` & `backend/src/modules/certificates/renderer.test.ts` (benchmark actual heap/latency of embedding TTF fonts in Node 22 `worker_threads`; raise `maxOldGenerationSizeMb` from `64` -> `96` MB and timeout `2000` -> `4000` ms ONLY if benchmark shows 64 MB / 2s is too tight under `subset: true`, keeping worker crash/leak isolation intact)
- **TDD Tests:**
  - Render every combination of the 12 templates and representative fonts from all 5 categories; assert `%PDF` header, single A4 landscape page, byte length `< 1048576` (`1 MiB`), custom title/body/signatory rendered without throwing, and unrenderable glyphs (e.g. unsupported scripts/control chars/HTML tags) rejected cleanly with `NAME_NOT_RENDERABLE` / `VALIDATION`.

### Task 4.3: Event-Scoped Eligible Participant Roster & Event Dropdown API
- **Files:**
  - Modify: `backend/src/modules/certificates/contract.ts`
  - Modify: `backend/src/modules/certificates/access.ts`
  - Modify: `backend/src/modules/certificates/service.ts`
  - Modify: `backend/src/modules/certificates/http.ts`
  - Modify: `backend/src/modules/certificates/http.integration.test.ts`
- **New/Extended Endpoints:**
  - `GET /api/v1/certificates/events` (or reuse `GET /events?view=owned|assigned` + lightweight certificate eligibility summary counts per `COMPLETED` / `LIVE` event so the dropdown shows `"Annual Tech Symposium · Completed · 42 ready"` without N+1 calls).
  - `GET /api/v1/events/:eventId/certificate-candidates?filter=all|ready|issued|failed&q=&cursor=&limit=50`
    - Protected strictly by `staffScope(tx, actor, eventId)` (`Organizer` owner or active `EVENT_ADMIN`).
    - Returns paginated checked-in (`firstAcceptedCheckInAt != null`, `state = REGISTERED`) attendees with:
      - `registration_id`
      - `checked_in_at`
      - `resolved_recipient_name` (from `CertificateRecipientName.name`, falling back to `User.displayName` per `TBD-CERT-01`)
      - `name_source`: `"owner_set" | "account_profile" | "missing"`
      - `email_deliverable`: boolean (`true` if account has verified `EMAIL` contact)
      - `masked_email`: `"ay***@college.edu" | null` (strictly masked server-side; raw email NEVER returned!)
      - `certificate_state`: `"ELIGIBLE" | "ISSUED" | "REVOKED"`
      - `certificate_id`, `certificate_number`
      - `delivery_status`: `"NOT_REQUIRED" | "PENDING" | "SENDING" | "SENT" | "FAILED" | "UNKNOWN" | null`
      - `delivery_reason_code`
- **Negative Security Tests (Mandatory per `AGENTS.md`):**
  - Unauthenticated, Participant, `GATE_SECURITY`, `VOLUNTEER`, revoked `EVENT_ADMIN`, and cross-event Organizer receive `401`/`403`/`404`.
  - Verify raw plaintext emails and QR secrets never appear anywhere in HTTP response bodies, logs, or audit metadata.

### Task 4.4: Extend Issue, Preview & Batch APIs + Custom Email Builder
- **Files:**
  - Modify: `backend/src/modules/certificates/http.ts` (`POST /events/:eventId/certificate-preview`, single `issue`, batch `create`)
  - Modify: `backend/src/modules/certificate-delivery/contract.ts` (validate optional `customization`, `email_subject`, `email_body`, `reply_to_organizer`, support selectable IDs up to 500 or explicit chunked batches)
  - Modify: `backend/src/modules/certificate-delivery/batches.ts`, `batch-work.ts`, `intent.ts`
  - Modify: `backend/src/modules/certificate-delivery/sender.ts`, `brevo-sender.ts`
  - Create: `backend/src/modules/certificate-delivery/email-template.ts` (XSS-safe HTML + plain-text certificate email renderer)
  - Modify: `backend/src/modules/email/brevo.ts` (support optional `htmlContent`, `replyTo`, and `sender.name`)
- **Key Mechanics:**
  - `POST /events/:eventId/certificate-preview` accepts `template_id`, `font_id`, `customization`, and optional `registration_id` (falling back to a realistic specimen preview if event has 0 candidates yet!) so the organizer can preview any template/font/text even before attendees check in!
  - `email-template.ts` renders organizer's paragraph using safe token substitution (`{{recipient_name}}`, `{{event_name}}`, `{{certificate_number}}`, `{{organizer_name}}`), strips control characters, escapes HTML entities (`& < > " '`), and generates clean responsive transactional HTML + fallback `textContent` with PDF attached.
  - `brevo-sender.ts` and `sender.ts` (SMTP) accept `subject`, `text`, `html`, optional `replyTo`, and preserve attempt correlation headers (`X-Mailin-custom: certificate-attempt:<attemptId>`).
  - Update `backend/src/modules/email/brevo.ts` and `certificate-delivery/delivery.ts` so HTTP `429` (rate limit) reads `Retry-After`, enforces bounded burst pacing across batches, and schedules a `RETRY_AFTER` backoff rather than marking `429` immediately as permanent `FAILED`.

### Task 4.5: Real-Time Batch Progress Socket.IO (`certificate.batch.progress`) & Organizer Failure Email Alerts
- **Files:**
  - Modify: `backend/src/modules/occupancy/realtime.ts` (or extract shared Socket.IO gateway attaching both `operations.subscribe` and `certificates.subscribe` under the existing origin/session lock rules)
  - Modify: `backend/src/modules/certificate-delivery/delivery.ts` & `batches.ts`
  - Create: `backend/src/modules/certificate-delivery/failure-alert.ts`
  - Create/Update: `backend/src/modules/certificate-delivery/failure-alert.test.ts` & `realtime.test.ts`
- **Mechanics:**
  1. **Realtime Stream (`certificates.subscribe` -> `certificate.batch.progress`):**
     - Verifies `staffScope(eventId)` on subscribe and every poll/commit read (matching `operations.subscribe` generation/disconnect safeguards in `occupancy/realtime.ts`).
     - Emits committed `Batch` progress summary (`pending_count`, `successful_count`, `failed_count`, `delivery_counts` for `pending`, `sending`, `sent`, `failed`, `unknown`, `not_required`) cleanly whenever revision/counts change.
  2. **Organizer Failure Email Alert (`failure-alert.ts`):**
     - Triggered durably when:
       - A `CertificateBatch` reaches terminal state (`COMPLETED` / `PARTIAL_FAILED` / `FAILED`) and any associated `CertificateDelivery` rows have reached `FAILED` / `UNKNOWN` (or batch `failed_count > 0`) **with `failureAlertStatus === null`**; OR
       - An individual non-batch/retry `CertificateDelivery` transitions to terminal `FAILED` / `UNKNOWN` with `failureAlertNotifiedAt === null`.
     - Resolves organizer's verified email (`Event.ownerUserId` and/or `requestedByUserId` per `TBD-CERT-04`), formats an alert email (`"[Action Required] Certificate delivery failures for <Event Name>"`) with counts, anonymized reason codes, and link `/certificates/<eventId>?batch=<batchId>`, sends via Brevo/SMTP with idempotency claim, marks `failureAlertStatus = "SENT" | "FAILED"`, and writes `CERTIFICATE_FAILURE_ALERT_SENT` / `FAILED` audit row.
     - **Failure isolation rule:** A transient email outage while alerting the organizer MUST NOT revert or corrupt already-issued certificates or delivery state.

---

## 6. Phase 5 — Frontend Certificate Studio UI (`frontend/`)

Follow `docs/design/DESIGN_SYSTEM.md` (no generic AI dashboard cards, WCAG 2.2 AA contrast, Light/Dark/System support, reduced motion compliance) and the approved Figma `Minimalist V2` frames.

### Task 5.1: Routing & API Clients
- **Files:**
  - Modify: `frontend/src/app/App.tsx` (support `/certificates` AND `/certificates/:eventId`, picking the latest Completed event or workspace event automatically when no `:eventId` is supplied)
  - Modify: `frontend/src/services/certificates.ts`
  - Modify: `frontend/src/services/certificate-delivery.ts`
  - Create: `frontend/src/services/certificate-fonts.ts` (catalog metadata + CSS `@font-face` dynamic loader for `.woff2` under `'self'`)
  - Modify: `frontend/src/services/operations-realtime.ts` (or add `connectCertificatesBatch` helper)

### Task 5.2: Core Certificate Studio Components
- **Files:**
  - Create: `frontend/src/app/certificates/CertificateEventPicker.tsx` (Completed & Live event `<select>` / accessible combobox grouped by state, zero URL paste)
  - Create: `frontend/src/app/certificates/ParticipantRosterTable.tsx` (Searchable, filterable checkbox table with `Select all ready`, masked email reachability pills, inline retry failed action, optional single-lookup fallback drawer)
  - Create: `frontend/src/app/certificates/FontBrowserModal.tsx` (Google-Fonts-style picker inspired by `ae9is/react-fontpicker`: instant search, category tabs `All | Serif | Sans | Display | Handwriting | Mono`, custom specimen preview text input, lazy `IntersectionObserver` + `new FontFace()` `.woff2` loading so `style-src 'self'` CSP stays strict, keyboard arrow navigation & focus trap)
  - Create: `frontend/src/app/certificates/TemplateGallery.tsx` (Categorized 12-template selector grid with crisp mini SVG/HTML thumbnails + quick pills)
  - Create: `frontend/src/app/certificates/CertificateEditorForm.tsx` (Inline controls for Title, Subtitle, Citation Body, Host/Organization, Signatory Name/Role, Accent Swatch, QR Seal toggle)
  - Create: `frontend/src/app/certificates/CertificateSpecimenPreview.tsx` (1:1 interactive A4 landscape preview faithfully reproducing all 12 templates + selected Google Font + edited copy + `"Download / View Real PDF"` button)
  - Create: `frontend/src/app/certificates/EmailMessageComposer.tsx` (Editable Subject & Email Body paragraph, variable insertion pills `{{recipient_name}}`, `{{event_name}}`, `{{certificate_number}}`, `Reply-To my email` toggle, collapsible live email preview)
  - Create: `frontend/src/app/certificates/DispatchProgressAnimation.tsx` (Uses `motion` (`AnimatePresence`, spring progress rail, animated envelope dispatch pulse) driven by live `certificate.batch.progress` Socket.IO updates + 1.5s poll fallback; shows per-stage counts `Generating -> Sending -> Delivered / Failed`, live recipient feed, `"Retry all failed"` button, and persistent banner confirming Organizer Failure Alert Email sent if failures > 0)
  - Refactor: `frontend/src/app/CertificatesPage.tsx` (clean composition matching Figma Minimalist V2 spacing, full-width workspace alignment, zero leftover registration-link paste UX)
  - Modify: `frontend/src/styles.css` (semantic token-compliant Light & Dark theme styling, A4 aspect-ratio preview, mobile responsive stacking at `<= 960px` / `<= 640px`, tested against `theme-contrast.test.ts`)

---

## 7. Phase 6 — End-to-End Testing, Security Audit, Accessibility & Docker Deployment

### Task 6.1: Unit & Contract Test Suite Updates
- Run: `npm run lint`, `npm run typecheck`, `npm run test`
- Update & expand:
  - `backend/src/modules/certificates/*.test.ts` (all 12 templates, all 5 font categories, worker heap/timeout bounds, glyph rejection, negative RBAC roster tests)
  - `backend/src/modules/certificate-delivery/*.test.ts` (custom HTML/text sanitization, XSS escape negative tests, header CRLF rejection, organizer failure alert email generation & idempotency)
  - `frontend/src/app/Certificates.test.tsx`, `CertificateDelivery.test.tsx`, `theme-contrast.test.ts` (test event dropdown, participant selection, font browser filter/search, email composer, animated progress transitions, reduced motion, Light/Dark contrast >= 4.5:1)

### Task 6.2: Playwright Browser E2E, Axe Accessibility & Mailpit Email Verification
- Add optional Mailpit service in `docker/verification.yml` (`axllent/mailpit` listening on SMTP `1025` / Web/API `8025` inside compose network for synthetic E2E testing).
- Update & run `tests/e2e/slice9-certificates.mjs` and `tests/e2e/slice10-certificates.mjs`:
  1. Organizer opens `/certificates`, picks Completed event from dropdown, filters checked-in attendees, selects recipients.
  2. Opens Google-Fonts-style browser, searches `"Playfair Display"` / `"Great Vibes"`, selects template, edits certificate title & signatory & email paragraph, verifies live specimen updates.
  3. Clicks **Distribute**, verifies real-time sending animation progresses to `Sent`, verifies HTML email + valid `%PDF` attachment containing custom font & text arrived in Mailpit.
  4. Simulates delivery failure (`SUBMISSION_REJECTED`) on a test recipient, verifies live progress marks recipient `Failed`, **Organizer receives automatic failure-alert email in Mailpit**, and organizer clicks Retry successfully.
  5. Verify **0 console errors**, **0 pageerrors**, and **`@axe-core/playwright` WCAG 2.2 AA** passes across Light, Dark, Desktop (`1440x900`), and Mobile (`390x844`).

### Task 6.3: Production Build & Docker / Deployment Parity Check
- Verify `docker compose build` cleanly bundles `backend/assets/fonts` and `frontend/public/fonts` with `read_only: true` and strict `'self'` CSP intact in `docker/Caddyfile` and `docker/Caddyfile.railway`.
- Verify Graphify AST graph sync (`graphify update .` if graph exists) and clean git status before staging/pushing.

---

## 8. Execution Handoff

Once you confirm Decisions **`TBD-CERT-01` through `TBD-CERT-04`** (Section 1), we can proceed step-by-step:
1. **Docs & OpenAPI Sync + DB Migration** (Phase 1 & 3)
2. **Figma Design Review in `Minimalist V2`** (Phase 2 — inspect screenshots together before UI coding)
3. **Backend Font Pack + PDF Studio Engine + Roster/Alerts API** (Phase 4)
4. **Frontend Certificate Studio + Google Font Picker + Live Dispatch Animation** (Phase 5)
5. **Full Automated Verification + Docker / Mailpit E2E** (Phase 6)
