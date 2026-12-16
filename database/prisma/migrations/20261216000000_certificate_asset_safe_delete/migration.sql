-- Allow deleting unreferenced CertificateStudioAsset rows while keeping UPDATE immutable
-- and blocking DELETE whenever an asset is referenced by Certificate, CertificateIssueWork, or CertificateBatch.
CREATE OR REPLACE FUNCTION certificate_studio_asset_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Certificate studio assets are immutable';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (
      SELECT 1 FROM "Certificate"
      WHERE "eventId" = OLD."eventId"
        AND (
          customization->>'custom_template_asset_id' = OLD.id::text
          OR customization->>'signature_asset_id' = OLD.id::text
        )
    ) OR EXISTS (
      SELECT 1 FROM "CertificateIssueWork"
      WHERE "eventId" = OLD."eventId"
        AND (
          customization->>'custom_template_asset_id' = OLD.id::text
          OR customization->>'signature_asset_id' = OLD.id::text
        )
    ) OR EXISTS (
      SELECT 1 FROM "CertificateBatch"
      WHERE "eventId" = OLD."eventId"
        AND (
          customization->>'custom_template_asset_id' = OLD.id::text
          OR customization->>'signature_asset_id' = OLD.id::text
        )
    ) THEN
      RAISE EXCEPTION 'Certificate studio asset is in use';
    END IF;
    RETURN OLD;
  END IF;
  RETURN NEW;
END $$;
