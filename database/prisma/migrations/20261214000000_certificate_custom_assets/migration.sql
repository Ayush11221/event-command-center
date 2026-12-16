-- Additive migration for event-scoped signature and custom institutional certificate template assets.
-- Preserves all existing Slice 9, 10, and 13 tables, constraints, and triggers.

CREATE TABLE "CertificateStudioAsset" (
  id UUID PRIMARY KEY,
  "eventId" UUID NOT NULL REFERENCES "Event"(id) ON DELETE RESTRICT,
  "uploadedByUserId" UUID NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT,
  kind VARCHAR(24) NOT NULL,
  "mimeType" VARCHAR(64) NOT NULL,
  sha256 CHAR(64) NOT NULL,
  "byteLength" INTEGER NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  bytes BYTEA NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  CONSTRAINT "CertificateStudioAsset_kind_valid" CHECK (
    kind IN ('CUSTOM_TEMPLATE', 'SIGNATURE')
  ),
  CONSTRAINT "CertificateStudioAsset_mimeType_valid" CHECK (
    "mimeType" IN ('image/png', 'image/jpeg', 'application/pdf')
  ),
  CONSTRAINT "CertificateStudioAsset_bounds_valid" CHECK (
    octet_length(bytes) = "byteLength"
    AND (
      (
        kind = 'SIGNATURE'
        AND "mimeType" IN ('image/png', 'image/jpeg')
        AND "byteLength" > 0
        AND "byteLength" <= 524288
        AND width BETWEEN 32 AND 2400
        AND height BETWEEN 32 AND 2400
      )
      OR (
        kind = 'CUSTOM_TEMPLATE'
        AND "byteLength" > 0
        AND "byteLength" <= 1258291
        AND width BETWEEN 200 AND 4500
        AND height BETWEEN 200 AND 4500
      )
    )
  ),
  CONSTRAINT "CertificateStudioAsset_sha256_hex" CHECK (
    sha256 ~ '^[0-9a-f]{64}$'
  )
);

CREATE UNIQUE INDEX "CertificateStudioAsset_eventId_kind_sha256_key"
  ON "CertificateStudioAsset" ("eventId", kind, sha256);

CREATE INDEX "CertificateStudioAsset_eventId_kind_createdAt_idx"
  ON "CertificateStudioAsset" ("eventId", kind, "createdAt" DESC);

CREATE OR REPLACE FUNCTION certificate_studio_asset_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    RAISE EXCEPTION 'Certificate studio assets are immutable';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER certificate_studio_asset_immutable
  BEFORE UPDATE OR DELETE ON "CertificateStudioAsset"
  FOR EACH ROW EXECUTE FUNCTION certificate_studio_asset_guard();
