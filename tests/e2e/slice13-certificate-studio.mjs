import assert from "node:assert/strict";
import { createServer as createNetServer } from "node:net";
import { createServer as createHttpServer } from "node:http";
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, resolve } from "node:path";
import { Writable } from "node:stream";
import { deflateSync } from "node:zlib";
import { Client } from "pg";
import { chromium } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { createApp } from "../../backend/dist/app.js";
import { createDatabase } from "../../backend/dist/config/database.js";
import { createLogger } from "../../backend/dist/config/logger.js";
import { OtpService } from "../../backend/dist/modules/auth/otp.js";
import {
  encryptContact,
  normalizeContact,
} from "../../backend/dist/modules/auth/contact.js";
import { signAccountToken } from "../../backend/dist/modules/auth/tokens.js";
import { issueCredential } from "../../backend/dist/modules/registrations/credential.js";
import { attachOperationsRealtime } from "../../backend/dist/modules/occupancy/realtime.js";
import {
  CertificateService,
  startCertificateRecovery,
} from "../../backend/dist/modules/certificates/service.js";
import { CertificateBatches } from "../../backend/dist/modules/certificate-delivery/batches.js";
import { CertificateDeliveries } from "../../backend/dist/modules/certificate-delivery/delivery.js";
import { CertificateFailureAlerts } from "../../backend/dist/modules/certificate-delivery/failure-alert.js";
import { startDeliveryRecovery } from "../../backend/dist/modules/certificate-delivery/recovery.js";

const rawDbUrl = process.env.TEST_DATABASE_URL;
assert.ok(rawDbUrl, "TEST_DATABASE_URL is required");

// Provision a clean disposable database so recovery workers process only this E2E run.
const targetUrl = new URL(rawDbUrl);
const adminUrl = new URL(targetUrl);
adminUrl.pathname = "/postgres";
adminUrl.searchParams.delete("schema");
const e2eDbName = `slice13_e2e_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
const adminClient = new Client({ connectionString: adminUrl.href });
await adminClient.connect();
await adminClient.query(`CREATE DATABASE "${e2eDbName}"`);
targetUrl.pathname = `/${e2eDbName}`;
targetUrl.searchParams.delete("schema");
const dbUrl = targetUrl.href;
const migrator = new Client({ connectionString: dbUrl });
await migrator.connect();
const migrationsRoot = resolve(
  import.meta.dirname,
  "../../database/prisma/migrations",
);
for (const dir of readdirSync(migrationsRoot).sort()) {
  const sqlPath = resolve(migrationsRoot, dir, "migration.sql");
  if (existsSync(sqlPath)) {
    await migrator.query(readFileSync(sqlPath, "utf8"));
  }
}
await migrator.end();

const ORIGIN = process.env.STUDIO_E2E_ORIGIN ?? "http://127.0.0.1:5179";
const ORIGIN_PORT = Number(new URL(ORIGIN).port || "5179");

// In-process SMTP trap: delivers normal emails with 250, rejects any address starting with "bounce-" with 550.
const capturedEmails = [];
const smtpServer = createNetServer((socket) => {
  socket.write("220 e2e-smtp.local ESMTP\r\n");
  let buf = "";
  let inData = false;
  let rcpt = "";
  let dataLines = [];
  socket.on("data", (chunk) => {
    buf += chunk.toString("utf8");
    while (buf.includes("\r\n")) {
      const idx = buf.indexOf("\r\n");
      const line = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      if (inData) {
        if (line === ".") {
          inData = false;
          capturedEmails.push({
            recipient: rcpt,
            raw: dataLines.join("\n"),
          });
          dataLines = [];
          socket.write("250 2.0.0 OK queued\r\n");
        } else {
          dataLines.push(line);
        }
        continue;
      }
      if (line.startsWith("EHLO") || line.startsWith("HELO")) {
        socket.write("250-e2e-smtp.local\r\n250 OK\r\n");
      } else if (line.startsWith("MAIL FROM:")) {
        socket.write("250 OK\r\n");
      } else if (line.startsWith("RCPT TO:")) {
        const m = line.match(/<([^>]+)>/);
        rcpt = m ? m[1] : line.slice(8).trim();
        if (rcpt.startsWith("bounce-")) {
          socket.write("550 5.1.1 Mailbox unavailable\r\n");
        } else {
          socket.write("250 OK\r\n");
        }
      } else if (line === "DATA") {
        inData = true;
        socket.write("354 Start mail input\r\n");
      } else if (line === "QUIT") {
        socket.end("221 Bye\r\n");
      } else {
        socket.write("250 OK\r\n");
      }
    }
  });
});

await new Promise((r) => smtpServer.listen(0, "127.0.0.1", r));
const smtpPort = smtpServer.address().port;

const distDir = resolve(import.meta.dirname, "../../frontend/dist");
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".json": "application/json",
};

function makeSolidPng(width, height, r = 246, g = 248, b = 252) {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const typeBuf = Buffer.from(type, "ascii");
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crcInput = Buffer.concat([typeBuf, data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(crcInput), 0);
    return Buffer.concat([len, typeBuf, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const rowSize = 1 + width * 3;
  const raw = Buffer.alloc(rowSize * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * rowSize;
    raw[rowOff] = 0;
    for (let x = 0; x < width; x++) {
      const px = rowOff + 1 + x * 3;
      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const jwtSecret = Buffer.alloc(32, 41);
const contactKey = Buffer.alloc(32, 42);
const otpKey = Buffer.alloc(32, 43);
const db = createDatabase(dbUrl);
const logger = createLogger(
  new Writable({
    write(_c, _e, d) {
      d();
    },
  }),
);

const config = {
  databaseUrl: dbUrl,
  jwtSecret,
  contactKey,
  otpKey,
  cookieSecure: false,
  emailTransport: "smtp",
  smtpUrl: `smtp://127.0.0.1:${smtpPort}`,
  smtpFrom: "certificates@example.invalid",
};
const otp = new OtpService(db, config, {
  available: () => true,
  async send() {},
});
const deps = { db, config, otp, frontendOrigin: ORIGIN };
const certificates = new CertificateService(deps);
const failureAlerts = new CertificateFailureAlerts(deps);
const batches = new CertificateBatches(deps, failureAlerts);
const deliveries = new CertificateDeliveries(deps, undefined, failureAlerts);

const stopCerts = startCertificateRecovery(certificates, () => {});
const stopDelivs = startDeliveryRecovery(
  batches,
  deliveries,
  () => {},
  failureAlerts,
);

const app = createApp(
  { port: ORIGIN_PORT, frontendOrigin: ORIGIN },
  logger,
  deps,
  certificates,
  deliveries,
);

// Serve static Vite dist/ on the same origin for non-API/health paths before Express 404 handler.
const server = createHttpServer(async (req, res) => {
  const urlPath = (req.url ?? "/").split("?")[0];
  if (urlPath.startsWith("/api/") || urlPath.startsWith("/health")) {
    app(req, res);
    return;
  }
  let filePath = resolve(
    distDir,
    "." + (urlPath === "/" ? "/index.html" : urlPath),
  );
  if (!filePath.startsWith(distDir) || !existsSync(filePath)) {
    filePath = resolve(distDir, "index.html");
  }
  const ext = extname(filePath);
  res.writeHead(200, {
    "Content-Type": MIME[ext] ?? "application/octet-stream",
    "Content-Security-Policy":
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; object-src 'self' blob:; connect-src 'self' ws://127.0.0.1:5179; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  });
  res.end(await readFile(filePath));
});
const rt = attachOperationsRealtime(server, deps, 200);
await new Promise((r) => server.listen(ORIGIN_PORT, "127.0.0.1", r));

const browser = await chromium.launch({ headless: true });
const errors = [];
try {
  const tag = randomUUID().slice(0, 6);
  async function createUser(opts) {
    const user = await db.user.create({
      data: {
        organizerCapable: opts.organizer ?? false,
        displayName: opts.displayName ?? null,
      },
    });
    const session = await db.session.create({
      data: { userId: user.id, expiresAt: new Date(Date.now() + 600_000) },
    });
    const email = opts.email;
    const norm = normalizeContact("EMAIL", email, contactKey);
    await db.verifiedContact.create({
      data: {
        userId: user.id,
        type: "EMAIL",
        lookupHash: norm.lookupHash,
        encrypted: encryptContact(norm.value, contactKey),
        verifiedAt: new Date(),
      },
    });
    return {
      user,
      session,
      cookieValue: await signAccountToken(user.id, session.id, jwtSecret),
      email,
    };
  }

  const organizer = await createUser({
    organizer: true,
    displayName: "Dr. Grace Hopper",
    email: `org.${tag}@example.invalid`,
  });
  const okAttendee = await createUser({
    displayName: "Ada Lovelace",
    email: `ada.${tag}@example.invalid`,
  });
  const bounceAttendee = await createUser({
    displayName: null,
    email: `bounce-${tag}@example.invalid`,
  });

  const event = await db.event.create({
    data: {
      ownerUserId: organizer.user.id,
      name: `Studio Completed Symposium ${tag}`,
      state: "COMPLETED",
      visibility: "PUBLIC",
      startAt: new Date(Date.now() - 86_400_000),
      endAt: new Date(Date.now() - 43_200_000),
      timeZone: "UTC",
      registrationCapacity: 100,
    },
  });
  const gate = await db.gate.create({ data: { eventId: event.id } });

  for (const att of [okAttendee, bounceAttendee]) {
    const reg = await db.registration.create({
      data: { eventId: event.id, userId: att.user.id },
    });
    const cred = await db.qRCredential.create({
      data: { registrationId: reg.id, ...issueCredential(reg.id, contactKey) },
    });
    await db.$transaction(async (tx) => {
      const at = new Date();
      const scan = await tx.scanDecision.create({
        data: {
          scanId: randomUUID(),
          eventId: event.id,
          gateId: gate.id,
          operatorUserId: organizer.user.id,
          registrationId: reg.id,
          credentialId: cred.id,
          decision: "ACCEPTED",
          reason: "ACCEPTED",
          decidedAt: at,
          correlationId: randomUUID(),
        },
      });
      await tx.attendanceTransition.create({
        data: {
          eventId: event.id,
          gateId: gate.id,
          operatorUserId: organizer.user.id,
          registrationId: reg.id,
          scanDecisionId: scan.id,
          acceptedAt: at,
        },
      });
    });
  }

  const context = await browser.newContext({
    viewport: { width: 1366, height: 900 },
  });
  await context.addCookies([
    {
      name: "eoc_session",
      value: organizer.cookieValue,
      domain: "127.0.0.1",
      path: "/api/v1",
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);

  const fontRequests = [];
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console.error: ${m.text()}`);
  });
  page.on("response", (res) => {
    if (res.url().includes("/fonts/") && res.url().endsWith(".woff2")) {
      fontRequests.push({ url: res.url(), status: res.status() });
    }
  });

  // Navigate directly to /certificates (no event ID in URL)
  await page.goto(`${ORIGIN}/certificates`);
  await page.getByRole("heading", { name: "Certificate Studio" }).waitFor();
  assert.equal(
    await page.getByLabel("Participant registration link or ID").count(),
    0,
  );

  // Completed event auto-selected & masked attendees displayed
  await page.getByLabel("SELECT COMPLETED OR LIVE EVENT").waitFor();
  await page.getByText("Ada Lovelace").first().waitFor();
  await page.getByText(`a***@example.invalid`).waitFor();
  assert.equal(await page.getByText(okAttendee.email).count(), 0);

  // Inline print-name override specifically for the attendee missing an owner/profile name
  await page.getByPlaceholder(/Enter print name/i).fill("Alan Turing");

  // Select all ready attendees
  await page.getByRole("button", { name: /Select all ready/i }).click();

  // Switch to 2. Design & Fonts, draw signature, test custom upload & nudge, then use Executive Midnight + Cormorant Garamond via modals
  await page.getByRole("tab", { name: /2\. Design & Fonts/i }).click();

  // Draw signature on blank pad & confirm POST /certificate-assets persists & renders thumbnail
  await page.getByRole("button", { name: /Draw \/ upload signature/i }).click();
  const sigCanvas = page.getByLabel("Blank signature drawing canvas");
  await sigCanvas.waitFor();
  const sigBox = await sigCanvas.boundingBox();
  assert.ok(sigBox && sigBox.width > 100, "Signature canvas should be visible");
  await page.mouse.move(sigBox.x + 40, sigBox.y + 90);
  await page.mouse.down();
  await page.mouse.move(sigBox.x + 140, sigBox.y + 65, { steps: 6 });
  await page.mouse.move(sigBox.x + 220, sigBox.y + 100, { steps: 6 });
  await page.mouse.up();
  const sigUploadRes = page.waitForResponse(
    (r) =>
      r.url().endsWith("/certificate-assets") &&
      r.request().method() === "POST",
  );
  await page.getByRole("button", { name: /Use Signature/i }).click();
  assert.equal((await sigUploadRes).status(), 201);
  const inlineSigImg = page.getByAltText("Selected signatory signature");
  await inlineSigImg.waitFor();
  const sigImgLoaded = await inlineSigImg.evaluate(
    (img) => img.complete && img.naturalWidth > 0,
  );
  assert.equal(sigImgLoaded, true, "Signature thumbnail should render crisply");

  // Select Custom College / Org Template via Template Popup -> upload custom PNG -> nudge -> render server PDF
  await page.getByRole("button", { name: /Browse templates/i }).click();
  await page.getByRole("dialog").waitFor();
  await page
    .getByRole("button", { name: /Custom College \/ Org Template/i })
    .click();
  const tplUploadRes = page.waitForResponse(
    (r) =>
      r.url().endsWith("/certificate-assets") &&
      r.request().method() === "POST",
  );
  await page.getByLabel("Upload custom certificate template").setInputFiles({
    name: "college-template.png",
    mimeType: "image/png",
    buffer: makeSolidPng(800, 560, 248, 245, 236),
  });
  assert.equal((await tplUploadRes).status(), 201);
  const bgImg = page.getByAltText("Custom certificate artwork preview");
  await bgImg.waitFor();
  const bgLoaded = await bgImg.evaluate(
    (img) => img.complete && img.naturalWidth > 0,
  );
  assert.equal(bgLoaded, true, "Custom template PNG should render in preview");
  const overlayBtn = page.getByRole("button", {
    name: /Position Recipient Name/i,
  });
  await overlayBtn.focus();
  await page.keyboard.press("Shift+ArrowRight");
  assert.equal(await page.getByLabel("X position (%)").inputValue(), "52");

  const customPreviewRes = page.waitForResponse(
    (r) =>
      r.url().endsWith("/certificate-preview") &&
      r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Render exact server PDF" }).click();
  assert.equal((await customPreviewRes).status(), 200);

  // Switch via Template Popup to Executive Midnight, open Google Font Modal, verify unclipped left-aligned font rows, and pick Cormorant Garamond
  await page.getByRole("button", { name: /Browse templates/i }).click();
  await page.getByRole("dialog").waitFor();
  await page.getByRole("button", { name: /Executive Midnight/i }).click();

  await page.getByRole("button", { name: /Browse Google Fonts/i }).click();
  await page.getByRole("dialog").waitFor();
  const firstFontOption = page.locator(".cert-font-option").first();
  await firstFontOption.waitFor();
  const fontRowMetrics = await firstFontOption.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const head = el
      .querySelector(".cert-font-option-head")
      ?.getBoundingClientRect();
    const sample = el
      .querySelector(".cert-font-option-sample")
      ?.getBoundingClientRect();
    return {
      height: rect.height,
      headLeft: head ? head.left - rect.left : -1,
      sampleLeft: sample ? sample.left - rect.left : -1,
    };
  });
  assert.ok(
    fontRowMetrics.height >= 78,
    `Expected unclipped font row height >= 78px, got ${fontRowMetrics.height}`,
  );
  assert.ok(
    fontRowMetrics.headLeft >= 0 && fontRowMetrics.headLeft <= 28,
    `Expected left-aligned font heading, got offset ${fontRowMetrics.headLeft}`,
  );
  assert.ok(
    fontRowMetrics.sampleLeft >= 0 && fontRowMetrics.sampleLeft <= 28,
    `Expected left-aligned font sample, got offset ${fontRowMetrics.sampleLeft}`,
  );

  await page.getByLabel("Search fonts").fill("Cormorant Garamond");
  await page
    .getByRole("button", { name: /Cormorant Garamond/i })
    .first()
    .click();

  // Verify self-hosted woff2 loaded cleanly
  await page.waitForTimeout(300);
  assert.ok(
    fontRequests.some(
      (r) => r.url.includes("cormorant-garamond") && r.status === 200,
    ),
    `Expected cormorant-garamond woff2 200 load, got ${JSON.stringify(fontRequests)}`,
  );

  // Render exact server PDF preview too
  const previewRes = page.waitForResponse(
    (r) =>
      r.url().endsWith("/certificate-preview") &&
      r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Render exact server PDF" }).click();
  assert.equal((await previewRes).status(), 200);

  // Customize email paragraph via Email Composer popup (also verify vertical scrolling on narrow mobile screens) & send
  await page.setViewportSize({ width: 390, height: 680 });
  await page.getByRole("tab", { name: /3\. Email & Send/i }).click();
  await page.getByRole("button", { name: /Write \/ edit email/i }).click();
  await page.getByRole("dialog").waitFor();
  const modalScrollCheck = await page.evaluate(() => {
    const body = document.querySelector(".cert-email-modal-body");
    const preview = document.querySelector(
      ".cert-email-modal .cert-email-preview-card",
    );
    if (!body || !preview) return { ok: false, reason: "missing nodes" };
    const beforePreviewRect = preview.getBoundingClientRect();
    body.scrollTop = body.scrollHeight;
    const afterPreviewRect = preview.getBoundingClientRect();
    const bodyRect = body.getBoundingClientRect();
    return {
      ok:
        body.scrollHeight > body.clientHeight &&
        afterPreviewRect.height >= 80 &&
        afterPreviewRect.bottom <= bodyRect.bottom + 2,
      scrollHeight: body.scrollHeight,
      clientHeight: body.clientHeight,
      previewHeight: afterPreviewRect.height,
      scrolledTopDelta: beforePreviewRect.top - afterPreviewRect.top,
      previewBottom: afterPreviewRect.bottom,
      bodyBottom: bodyRect.bottom,
    };
  });
  assert.equal(
    modalScrollCheck.ok,
    true,
    `Expected scrollable EmailComposerModal body with unclipped Inbox preview on mobile: ${JSON.stringify(modalScrollCheck)}`,
  );
  await page.setViewportSize({ width: 1366, height: 900 });
  await page
    .getByLabel("Email subject")
    .fill("Cert for {{recipient_name}} at {{event_name}}");
  await page
    .getByLabel("Email paragraph")
    .fill("Congratulations {{recipient_name}},\n\nBest,\n{{organizer_name}}");
  await page.getByRole("button", { name: /Save email/i }).click();
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await page
    .getByRole("button", { name: /Send & Distribute Certificates/i })
    .click();

  // Wait for Failure Alert banner (Ada succeeds via SMTP, bounce- fails with 550 -> alert sent to organizer)
  await page
    .getByText(/Failure alert emailed to your verified organizer account/i)
    .waitFor({ timeout: 25_000 });

  const adaEmail = capturedEmails.find((e) => e.recipient === okAttendee.email);
  const alertEmail = capturedEmails.find(
    (e) => e.recipient === organizer.email,
  );
  assert.ok(adaEmail, "Deliverable attendee should receive SMTP email");
  assert.ok(adaEmail.raw.includes("Ada Lovelace"));
  assert.ok(adaEmail.raw.includes("application/pdf"));
  assert.ok(alertEmail, "Organizer should receive failure alert SMTP email");
  assert.ok(alertEmail.raw.includes("1 failed"));
  assert.equal(alertEmail.raw.includes(bounceAttendee.email), false);

  // Axe accessibility & responsive Light/Dark checks (zero critical/serious violations)
  for (const mode of ["light", "dark"]) {
    // Wait out or dismiss any auto-fading toast so opacity fade-out mid-frame doesn't distort contrast checks
    for (const closeBtn of await page
      .locator(".toast-popup:not(.is-leaving) .toast-close")
      .all()) {
      await closeBtn.click().catch(() => {});
    }
    await page
      .locator(".toast-popup")
      .first()
      .waitFor({ state: "detached", timeout: 2000 })
      .catch(() => {});
    const toggle = page.locator("button.topbar-theme-toggle");
    if (await toggle.count()) {
      const currentDark = await page.evaluate(
        () => document.documentElement.dataset.theme === "dark",
      );
      if ((mode === "dark") !== currentDark) await toggle.click();
    }
    for (const width of [1366, 360]) {
      await page.setViewportSize({ width, height: 900 });
      if (width === 360) {
        for (const tabRegex of [
          /1\. Attendees/i,
          /2\. Design & Fonts/i,
          /3\. Email & Send/i,
        ]) {
          await page.getByRole("tab", { name: tabRegex }).click();
          const tabCheck = await page.evaluate(() => {
            const vw = window.innerWidth;
            const sw = document.documentElement.scrollWidth;
            const culprits = [];
            if (sw > vw + 1) {
              for (const el of document.querySelectorAll("body *")) {
                const r = el.getBoundingClientRect();
                if (r.width > 0 && r.right > vw + 1) {
                  culprits.push({
                    tag: el.tagName.toLowerCase(),
                    cls: el.className?.toString?.() ?? "",
                    right: Math.round(r.right),
                    width: Math.round(r.width),
                  });
                }
              }
            }
            return { ok: sw <= vw + 1, sw, vw, culprits: culprits.slice(0, 8) };
          });
          assert.equal(
            tabCheck.ok,
            true,
            `Horizontal overflow in ${mode} @ ${width}px on tab ${tabRegex}: ${JSON.stringify(tabCheck)}`,
          );
          const layoutOrder = await page.evaluate(() => {
            const specimen = document
              .querySelector(".certificate-specimen-aside")
              ?.getBoundingClientRect();
            const sendBar = document
              .querySelector(".cert-distribute-bar")
              ?.getBoundingClientRect();
            return {
              specimenBottom: specimen?.bottom ?? -1,
              sendTop: sendBar?.top ?? -1,
            };
          });
          assert.ok(
            layoutOrder.specimenBottom > 0 &&
              layoutOrder.sendTop > 0 &&
              layoutOrder.specimenBottom <= layoutOrder.sendTop + 2,
            `Expected certificate specimen above send CTA on mobile ${tabRegex}, got ${JSON.stringify(layoutOrder)}`,
          );
        }
      } else {
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth + 1,
        );
        assert.equal(
          overflow,
          true,
          `Horizontal overflow in ${mode} @ ${width}px`,
        );
      }
      const axe = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag22aa"])
        .analyze();
      const serious = axe.violations.filter((v) =>
        ["serious", "critical"].includes(v.impact ?? ""),
      );
      assert.deepEqual(
        serious,
        [],
        `Axe WCAG violations in ${mode}@${width}: ${JSON.stringify(serious.map((s) => s.id))}`,
      );
    }
  }

  assert.deepEqual(errors, []);
  console.log(
    "Slice 13 Certificate Studio end-to-end verification PASSED (SMTP HTML+PDF + failure alert + Google Fonts .woff2 + Axe Light/Dark Desktop/Mobile)!",
  );
} catch (err) {
  if (errors.length) console.error("Captured browser errors:", errors);
  const batchesDiag = await db.certificateBatch.findMany().catch(() => []);
  const delivsDiag = await db.certificateDelivery.findMany().catch(() => []);
  console.error("E2E Diagnostics:", {
    capturedEmailsCount: capturedEmails.length,
    capturedRecipients: capturedEmails.map((e) => e.recipient),
    batches: batchesDiag,
    deliveries: delivsDiag,
  });
  throw err;
} finally {
  await browser.close();
  await stopCerts();
  await stopDelivs();
  await new Promise((r) => rt.close(() => r()));
  server.close();
  smtpServer.close();
  await db.$disconnect();
  await adminClient
    .query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [e2eDbName],
    )
    .catch(() => {});
  await adminClient
    .query(`DROP DATABASE IF EXISTS "${e2eDbName}"`)
    .catch(() => {});
  await adminClient.end();
}
