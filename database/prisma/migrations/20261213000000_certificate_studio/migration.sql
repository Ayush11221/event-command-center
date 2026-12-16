-- Additive Slice 13 Certificate Studio, Email Customization, Rate-Limit Pacing & Failure Alerts
-- Preserves all existing Slice 9 & Slice 10 rows, constraints, and immutability invariants.

DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN
    SELECT conrelid::regclass AS tbl, conname
    FROM pg_constraint
    WHERE contype = 'c'
      AND conrelid IN (
        '"Certificate"'::regclass,
        '"CertificateIssueWork"'::regclass,
        '"CertificateBatch"'::regclass
      )
      AND (
        pg_get_constraintdef(oid) LIKE '%"templateId"%' OR
        pg_get_constraintdef(oid) LIKE '%"fontId"%' OR
        pg_get_constraintdef(oid) LIKE '%"recipientNameRevision"%'
      )
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.tbl, r.conname);
  END LOOP;
END $$;

ALTER TABLE "CertificateIssueWork"
  ALTER COLUMN "templateId" TYPE VARCHAR(64),
  ALTER COLUMN "fontId" TYPE VARCHAR(64),
  ADD COLUMN "customization" JSONB,
  ADD COLUMN "recipientNameSource" VARCHAR(24),
  ADD COLUMN "emailSubject" VARCHAR(200),
  ADD COLUMN "emailBody" VARCHAR(2500),
  ADD COLUMN "replyToOrganizer" BOOLEAN NOT NULL DEFAULT false,
  ADD CONSTRAINT "CertificateIssueWork_templateId_valid" CHECK ("templateId" ~ '^[a-z0-9-]{2,64}$'),
  ADD CONSTRAINT "CertificateIssueWork_fontId_valid" CHECK ("fontId" ~ '^[a-z0-9-]{2,64}$'),
  ADD CONSTRAINT "CertificateIssueWork_recipientNameRevision_check" CHECK ("recipientNameRevision" >= 0),
  ADD CONSTRAINT "CertificateIssueWork_recipientNameSource_valid" CHECK (
    "recipientNameSource" IS NULL OR "recipientNameSource" IN ('OWNER_SET', 'ACCOUNT_PROFILE', 'BATCH_OVERRIDE')
  );

ALTER TABLE "Certificate"
  ALTER COLUMN "templateId" TYPE VARCHAR(64),
  ALTER COLUMN "fontId" TYPE VARCHAR(64),
  ADD COLUMN "customization" JSONB,
  ADD CONSTRAINT "Certificate_templateId_valid" CHECK ("templateId" ~ '^[a-z0-9-]{2,64}$'),
  ADD CONSTRAINT "Certificate_fontId_valid" CHECK ("fontId" ~ '^[a-z0-9-]{2,64}$');

ALTER TABLE "CertificateBatch"
  ALTER COLUMN "templateId" TYPE VARCHAR(64),
  ALTER COLUMN "fontId" TYPE VARCHAR(64),
  ADD COLUMN "customization" JSONB,
  ADD COLUMN "emailSubject" VARCHAR(200),
  ADD COLUMN "emailBody" VARCHAR(2500),
  ADD COLUMN "replyToOrganizer" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "recipientOverrides" JSONB,
  ADD COLUMN "failureAlertStatus" VARCHAR(24),
  ADD COLUMN "failureAlertSentAt" TIMESTAMPTZ(3),
  ADD COLUMN "failureAlertRecipientHash" VARCHAR(64),
  ADD CONSTRAINT "CertificateBatch_templateId_valid" CHECK ("templateId" ~ '^[a-z0-9-]{2,64}$'),
  ADD CONSTRAINT "CertificateBatch_fontId_valid" CHECK ("fontId" ~ '^[a-z0-9-]{2,64}$'),
  ADD CONSTRAINT "CertificateBatch_failureAlertStatus_valid" CHECK (
    "failureAlertStatus" IS NULL OR "failureAlertStatus" IN ('NOT_REQUIRED', 'PENDING', 'SENT', 'FAILED')
  ),
  ADD CONSTRAINT "CertificateBatch_failureAlertSentAt_check" CHECK (
    ("failureAlertStatus" = 'SENT') = ("failureAlertSentAt" IS NOT NULL)
  );

CREATE TABLE "CertificateDeliveryControl" (
  "deliveryId" UUID PRIMARY KEY REFERENCES "CertificateDelivery"(id) ON DELETE RESTRICT,
  "nextRetryAt" TIMESTAMPTZ(3),
  "rateLimitedCount" INTEGER NOT NULL DEFAULT 0 CHECK ("rateLimitedCount" >= 0),
  "failureAlertNotifiedAt" TIMESTAMPTZ(3),
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "CertificateDeliveryControl_nextRetryAt_idx"
  ON "CertificateDeliveryControl"("nextRetryAt", "deliveryId");

-- Update triggers cleanly while preserving existing security & atomicity invariants.
CREATE OR REPLACE FUNCTION certificate_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE owner_name "CertificateRecipientName"%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Certificates are retained'; END IF;
  IF TG_OP = 'INSERT' THEN
    PERFORM id FROM "Event" WHERE id = NEW."eventId" FOR UPDATE;
    IF NEW.status <> 'ISSUED' OR char_length(btrim(NEW."recipientName")) < 2 THEN
      RAISE EXCEPTION 'Certificate requires issued status and valid recipient name';
    END IF;
    SELECT * INTO owner_name FROM "CertificateRecipientName"
      WHERE "registrationId" = NEW."registrationId" AND "eventId" = NEW."eventId";
    IF FOUND THEN
      IF owner_name.name <> NEW."recipientName" THEN
        RAISE EXCEPTION 'Certificate requires current recipient name';
      END IF;
    ELSIF NOT EXISTS (
      SELECT 1 FROM "Registration" r
      WHERE r.id = NEW."registrationId" AND r."eventId" = NEW."eventId" AND r.state = 'REGISTERED'
    ) THEN
      RAISE EXCEPTION 'Certificate requires active registration';
    END IF;
  ELSIF OLD.status <> 'ISSUED' OR NEW.status <> 'REVOKED'
    OR (to_jsonb(NEW) - ARRAY['status','revokedByUserId','revokedAt','revokeReason'])
      IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','revokedByUserId','revokedAt','revokeReason'])
  THEN RAISE EXCEPTION 'Certificate issuance is immutable'; END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION certificate_completion_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE w "CertificateIssueWork"%ROWTYPE; c "Certificate"%ROWTYPE; p "CommandReplay"%ROWTYPE; n "CertificateRecipientName"%ROWTYPE;
BEGIN
  SELECT * INTO w FROM "CertificateIssueWork" WHERE id = NEW.id;
  SELECT * INTO c FROM "Certificate" WHERE id = w.id;
  SELECT * INTO p FROM "CommandReplay" WHERE id = w."commandReplayId";
  SELECT * INTO n FROM "CertificateRecipientName" WHERE "registrationId" = w."registrationId";
  IF (w.status = 'COMPLETED' AND (c.id IS NULL OR c."registrationId" <> w."registrationId" OR c."eventId" <> w."eventId"
      OR c."recipientName" <> w."recipientName" OR c."issuedByUserId" <> w."executionByUserId"
      OR c."templateId" <> w."templateId" OR c."templateVersion" <> w."templateVersion" OR c."fontId" <> w."fontId"
      OR c."eligibilityRuleVersion" <> w."eligibilityRuleVersion" OR c."attendanceTransitionId" <> w."attendanceTransitionId"
      OR c."firstAcceptedCheckInAt" <> w."firstAcceptedCheckInAt"
      OR (n."registrationId" IS NOT NULL AND (n.revision <> w."recipientNameRevision" OR n.name <> w."recipientName"))
      OR (n."registrationId" IS NULL AND w."recipientNameRevision" <> 0)
      OR p."responseStatus" <> 201))
    OR (w.status <> 'COMPLETED' AND c.id IS NOT NULL)
    OR (w.status = 'PENDING' AND p.status <> 'PENDING')
    OR (w.status <> 'PENDING' AND p.status <> 'COMPLETED')
  THEN RAISE EXCEPTION 'Certificate/work/replay completion must be atomic'; END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION certificate_batch_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Certificate batches are retained'; END IF;
  IF NOT EXISTS (SELECT 1 FROM "CommandReplay" WHERE id = NEW."commandReplayId" AND action = 'CERTIFICATE_BATCH'
    AND "actorUserId" = NEW."requestedByUserId" AND "resourceKey" = NEW."eventId"::text)
  THEN RAISE EXCEPTION 'Batch replay scope mismatch'; END IF;
  IF TG_OP = 'UPDATE' AND (
    (to_jsonb(NEW) - ARRAY['status','startedAt','completedAt','failureAlertStatus','failureAlertSentAt','failureAlertRecipientHash']) IS DISTINCT FROM
    (to_jsonb(OLD) - ARRAY['status','startedAt','completedAt','failureAlertStatus','failureAlertSentAt','failureAlertRecipientHash'])
    OR NOT (
      NEW.status = OLD.status OR (OLD.status = 'PENDING' AND NEW.status = 'RUNNING') OR
      (OLD.status = 'RUNNING' AND NEW.status IN ('COMPLETED', 'PARTIAL_FAILED', 'FAILED'))
    )
    OR NOT (
      NEW."failureAlertStatus" IS NOT DISTINCT FROM OLD."failureAlertStatus"
      OR (OLD."failureAlertStatus" IS NULL AND NEW."failureAlertStatus" IN ('NOT_REQUIRED', 'PENDING'))
      OR (OLD."failureAlertStatus" = 'PENDING' AND NEW."failureAlertStatus" IN ('SENT', 'FAILED'))
    )
  ) THEN RAISE EXCEPTION 'Invalid batch transition'; END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION certificate_delivery_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Deliveries are retained'; END IF;
  IF NOT EXISTS (SELECT 1 FROM "Certificate" WHERE id = NEW."certificateId" AND "eventId" = NEW."eventId")
  THEN RAISE EXCEPTION 'Delivery certificate binding mismatch'; END IF;
  IF TG_OP = 'UPDATE' AND (
    NEW.id <> OLD.id OR NEW."certificateId" <> OLD."certificateId" OR NEW."eventId" <> OLD."eventId"
    OR NEW."createdAt" <> OLD."createdAt"
    OR (OLD.status IN ('NOT_REQUIRED', 'SENT', 'UNKNOWN') AND NEW IS DISTINCT FROM OLD)
    OR NEW."attemptCount" < OLD."attemptCount" OR NEW."attemptCount" > OLD."attemptCount" + 1
    OR NOT (
      NEW.status = OLD.status
      OR (OLD.status = 'PENDING' AND NEW.status IN ('SENDING', 'NOT_REQUIRED', 'FAILED'))
      OR (OLD.status = 'SENDING' AND NEW.status IN ('SENT', 'FAILED', 'UNKNOWN'))
      OR (OLD.status = 'SENDING' AND NEW.status = 'PENDING' AND NEW."reasonCode" = 'RATE_LIMITED')
      OR (OLD.status = 'FAILED' AND NEW.status IN ('PENDING', 'NOT_REQUIRED'))
    )
  ) THEN RAISE EXCEPTION 'Invalid delivery transition'; END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION certificate_attempt_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Delivery attempts are retained'; END IF;
  IF NEW.status = 'SENDING' AND (TG_OP = 'INSERT' OR OLD.status = 'PENDING') AND NOT EXISTS (
    SELECT 1 FROM "CertificateDelivery" d JOIN "Certificate" c ON c.id = d."certificateId"
    JOIN "Registration" r ON r.id = c."registrationId" JOIN "VerifiedContact" v ON v.id = NEW."recipientContactId"
    WHERE d.id = NEW."deliveryId" AND c.status = 'ISSUED' AND c."eventId" = d."eventId" AND r."userId" = NEW."recipientUserId"
    AND v."userId" = r."userId" AND v.type = 'EMAIL' AND v.encrypted = NEW."encryptedRecipient"
  ) THEN RAISE EXCEPTION 'Submission requires current recipient and issuance'; END IF;
  IF TG_OP = 'INSERT' AND NOT EXISTS (
    SELECT 1 FROM "CertificateDelivery" d JOIN "Certificate" c ON c.id = d."certificateId"
    WHERE d.id = NEW."deliveryId" AND c.status = 'ISSUED' AND NEW."attemptNumber" = d."attemptCount" AND d.status = 'PENDING'
  ) THEN RAISE EXCEPTION 'Delivery attempt requires current issuance'; END IF;
  IF TG_OP = 'UPDATE' AND (
    NEW.id <> OLD.id OR NEW."deliveryId" <> OLD."deliveryId" OR NEW."attemptNumber" <> OLD."attemptNumber"
    OR NEW."fencingToken" < OLD."fencingToken" OR NOT (
      NEW.status = OLD.status
      OR (OLD.status = 'PENDING' AND NEW.status IN ('SENDING', 'FAILED', 'NOT_REQUIRED'))
      OR (OLD.status = 'SENDING' AND NEW.status IN ('SENT', 'FAILED', 'UNKNOWN'))
      OR (OLD.status = 'SENDING' AND NEW.status = 'PENDING' AND NEW."reasonCode" = 'RATE_LIMITED')
    )
    OR (OLD.status IN ('SENT', 'FAILED', 'UNKNOWN', 'NOT_REQUIRED') AND NEW IS DISTINCT FROM OLD)
  ) THEN RAISE EXCEPTION 'Invalid delivery attempt transition'; END IF;
  RETURN NEW;
END $$;
