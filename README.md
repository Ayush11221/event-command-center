# Real-Time Event Operations Command Center

A full-stack monorepo platform for operating live events with verified attendee registration, opaque QR entry passes, multi-gate check-in, real-time occupancy telemetry, advisory crowd forecasting, customizable A4 PDF certificates, and auditable operational workflows.

> **Live Deployment & Demo Scope**
>
> - **Web App (Vercel):** https://event-command-center-ten.vercel.app
> - **API Service (Render):** https://event-command-center.onrender.com
> - **Database:** PostgreSQL 16 (Supabase)
> - **Scope Notes:** Organizer workspace upgrades use a **no-charge sandbox checkout** (no real card or payment processing), and crowd forecasts are **advisory** — event staff remain responsible for operational decisions.

---

## Implemented Capabilities

### Event Management & Lifecycle

- Complete event lifecycle transitions (`Draft` -> `Published` -> `Live` -> `Completed` / `Cancelled`) with conflict-safe optimistic revision checks and idempotent requests.
- Configurable `PUBLIC` catalog discovery or `PRIVATE` invitation-link access, registration windows, capacity caps, cancellation cutoffs, and optional gate check-out/re-entry.
- Setup changes return automatically to **Overview** upon saving so organizers can review readiness and publish immediately.
- One-click **Copy event link**, printable **Registration QR Poster (PNG)** generation, and 1-hour rate-limited pre-event email reminders to registered attendees.

### Team, Roles & Gate Operations

- Event-scoped Role-Based Access Control (`Organizer`, `Event Admin`, `Gate Security`, `Volunteer`, and `Participant`).
- Inline staff email OTP verification modal for assigning or onboarding team members directly inside **Team & Gates**.
- Multi-gate management with dedicated scanner URLs, mobile camera & manual entry-code scanning (`@zxing/browser`), duplicate-scan protection, and live entry/exit tracking.

### Attendee Experience

- Self-serve email OTP onboarding and guest OTP verification for registering without creating an organizer account.
- **Attendee Pass Hub (`My Passes`)** consolidating upcoming registrations, single-use opaque QR entry passes, manual backup entry codes, and issued certificates.
- Client-side **Entry Ticket (PNG)** download, **RFC 5545 (`.ics`) calendar export**, and self-service pre-cutoff cancellation.

### Live Operations & Advisory Forecasting

- Real-time occupancy, capacity, and gate-activity monitoring over Socket.IO with authoritative REST snapshot reconciliation on reconnect.
- Volunteer task assignment and completion tracking per event.
- Bounded Python/FastAPI forecasting service (`ai-service/`) providing short-horizon advisory crowd forecasts with uncertainty ranges and safe fallback when insufficient history exists.

### Certificate Studio & Public Verification

- Checked-in eligibility roster with search, status filtering, and per-attendee recipient-name overrides.
- **12 built-in A4 templates** plus **Custom Upload** (PNG, JPEG, or single-page PDF backgrounds) paired with an interactive **Visual Canvas Layout Editor** supporting drag-and-drop fields, snapping, safe print margins, and per-layer typography.
- **54 self-hosted Google Font families** (`@pdf-lib/fontkit`), drawn or uploaded signatory signature images, optional verification QR seals, customizable email subject/body with `Reply-To` toggle, tracked async batch PDF email dispatch with live progress and retry/revocation controls.
- Public unauthenticated authenticity and revocation check at `/verify`.

### Reporting, Exports & Audit Trail

- Completed-event results summary with formula-safe UTF-8 BOM CSV exports for rosters and results.
- Event-scoped operational **Activity log** (`audit-search`) with outcome filtering and structured metadata inspection.

### Sandbox Organizer Activation

- Accounts start as attendees and can unlock their dedicated **Organizer Workspace** via a no-charge sandbox checkout modal supporting Test Card / Test UPI flows and simulated decline handling (`OrganizerSubscription`, last-4/masked receipt storage only).

---

## Architecture & Tech Stack

| Layer               | Technologies                                                                        |
| ------------------- | ----------------------------------------------------------------------------------- |
| **Web Client**      | React 19, TypeScript 5.9, Vite 8, Tailwind CSS 4, Lucide React, Motion, PDF.js      |
| **Application API** | Node.js 22, Express 5, TypeScript, Socket.IO 4.8, Zod/explicit boundary validation  |
| **Database & ORM**  | PostgreSQL 16, Prisma 7 (`@prisma/adapter-pg`, 17 migrations)                       |
| **Certificates**    | `pdf-lib`, `@pdf-lib/fontkit`, `qrcode`, Nodemailer                                 |
| **Forecasting**     | Python / FastAPI baseline crowd forecasting microservice (`ai-service/`)            |
| **Observability**   | OpenTelemetry traces (`@opentelemetry/sdk-trace-node`), Pino structured logging     |
| **Infra & CI/CD**   | Docker Compose, Kubernetes manifests (`k8s/`), GitHub Actions CI & GHCR images      |

For detailed technical boundaries, see [ARCHITECTURE.md](docs/architecture/ARCHITECTURE.md) and [API_CONTRACT.md](docs/api/API_CONTRACT.md).

---

## Repository Structure

```text
.
|-- .github/workflows/         # CI checks, release verification, and GHCR Docker publishing
|-- frontend/                  # React + Vite web client (participant, gate scanner, organizer studio)
|-- backend/                   # Express REST + Socket.IO API across 14 modular domain slices
|   `-- src/modules/           # auth, events, staff, registrations, scanning, occupancy, volunteers,
|                              # discovery, forecasting, certificates, certificate-delivery,
|                              # event-results, audit-search, email
|-- ai-service/                # FastAPI baseline crowd forecasting service
|-- database/                  # Prisma schema, prisma7.config.ts, and 17 PostgreSQL migrations
|-- tests/                     # Cross-system integration, E2E, load, and security harnesses
|-- docs/                      # PRD, architecture, API contracts, design system, security, runbooks
|-- docker/                    # Service Dockerfiles, Caddy configs, and container entrypoints
|-- k8s/                       # Kubernetes deployment manifests
|-- monitoring/                # Prometheus, Grafana, and observability configuration
|-- scripts/                   # Repository, database, and release helper scripts
|-- AGENTS.md                  # Repository engineering conventions
|-- docker-compose.yml         # Single-instance containerized deployment setup
|-- package.json               # Root npm workspaces and verification scripts
`-- README.md                  # Project overview and developer setup
```

---

## Local Development Setup

### Prerequisites

- **Node.js:** `>= 22.12.0 < 23`
- **npm:** `10.9.0`
- **PostgreSQL 16** (local service or Docker container)

### Quick Start

1. **Install dependencies** from the repository root:

   ```bash
   npm ci
   ```

2. **Configure environment variables:**
   - Copy `backend/.env.example` to `backend/.env` and fill in `DATABASE_URL`, `FRONTEND_ORIGIN`, `SMTP_URL` / `SMTP_FROM`, and three independent 32-byte hex keys (`JWT_SECRET`, `CONTACT_KEY`, `OTP_KEY`).
   - Copy `frontend/.env.example` to `frontend/.env` (`VITE_API_ORIGIN`, e.g. `http://127.0.0.1:3000`).
   - Never place secrets in any `VITE_`-prefixed variable.

3. **Generate Prisma client & apply migrations** (export `DATABASE_URL` in your shell first, since root scripts do not auto-load `backend/.env`):

   ```bash
   npm run db:generate
   npm run db:migrate
   ```

4. **Start backend and frontend dev servers** in separate terminals:

   ```bash
   npm run dev:backend
   npm run dev:frontend
   ```

   Open `http://127.0.0.1:5173`. Backend health endpoints expose `GET /health/live` (process liveness) and `GET /health/ready` (database reachability).

### Verification Commands

Run quality checks from the repository root:

```bash
npm run format:check
npm run lint
npm run typecheck
npm test
npm run build
```

Set `TEST_DATABASE_URL` to a disposable migrated PostgreSQL database before running `npm test` to execute the full PostgreSQL integration suites (otherwise database-backed suites skip cleanly while unit suites run).

### Security & Operator Notes

- **Sessions & CSRF:** Account authentication issues HttpOnly `eoc_session` cookies; mutating authenticated endpoints validate Origin and session CSRF tokens from `/api/v1/auth/me`.
- **Opaque QR Credentials:** Entry QR tokens expose opaque non-PII identifiers rather than raw participant details.
- **Administrative CLI Commands:** Direct capability or bootstrap provisioning is restricted to operator CLI commands (`npm run bootstrap --workspace=backend -- --confirm` and `npm run capability --workspace=backend -- --confirm`) backed by protected database/key access and atomic audit logging.
- **Container Deployment:** See [docker-compose.yml](docker-compose.yml) and the [runbook](docs/implementation/SLICE_12_RUNBOOK.md) for full containerized setup.

---

## Documentation Map

| Document                                                          | Purpose                                                       |
| ----------------------------------------------------------------- | ------------------------------------------------------------- |
| [PRD](docs/PRD.md)                                                | Product vision, user personas, scope boundaries, and journeys |
| [API Contract](docs/api/API_CONTRACT.md)                          | Implemented REST and Socket.IO endpoint specifications        |
| [Architecture](docs/architecture/ARCHITECTURE.md)                 | System boundaries, data flow, and architectural decisions     |
| [Database Plan](docs/architecture/DATABASE_PLAN.md)               | Relational schema design, integrity rules, and privacy model  |
| [Design System](docs/design/DESIGN_SYSTEM.md)                     | UI principles, V3 monochrome tokens, and layout standards     |
| [Requirements](docs/requirements/REQUIREMENTS.md)                 | Traceable functional and non-functional requirements          |
| [Security Review](docs/security/SLICE_12_SECURITY_REVIEW.md)      | Threat model, RBAC controls, and release security assessment  |
| [Runbook](docs/implementation/SLICE_12_RUNBOOK.md)                | Reproducible deployment, verification, and troubleshooting    |
| [Release Evidence](docs/testing/SLICE_12_RELEASE_EVIDENCE.md)     | Verified test results and release scope matrix                |
| [Delivery Roadmap](docs/ROADMAP.md)                               | Delivery phases, exit criteria, and post-baseline additions   |

---

## Workflow & Contribution Policy

- Product scope follows [docs/PRD.md](docs/PRD.md); unresolved requirements are tracked explicitly rather than invented silently.
- Contract or schema changes keep frontend, backend, tests, and OpenAPI/docs synchronized.
- Changes are developed on dedicated branches and integrated via pull request.
