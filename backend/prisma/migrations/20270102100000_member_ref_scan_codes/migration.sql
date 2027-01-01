-- 1. Member reference: 4 hex characters with at least one letter (e.g. 12AF), so it is
--    never read as the sequential visitorNumber. Random, unique per organization, never changed.
CREATE OR REPLACE FUNCTION gen_member_ref() RETURNS TEXT AS $$
DECLARE
  result TEXT;
BEGIN
  LOOP
    result := upper(lpad(to_hex(floor(random() * 65536)::INT), 4, '0'));
    EXIT WHEN result ~ '[A-F]';
  END LOOP;
  RETURN result;
END;
$$ LANGUAGE plpgsql VOLATILE;

-- References of members that no longer exist (merged profiles): never given again
CREATE TABLE "retired_member_refs" (
  "organizationId" TEXT NOT NULL,
  "ref" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "retired_member_refs_pkey" PRIMARY KEY ("organizationId", "ref")
);

ALTER TABLE "members" ADD COLUMN "ref" VARCHAR(4);

CREATE UNIQUE INDEX "members_organizationId_ref_key" ON "members"("organizationId", "ref");

-- Backfill: one by one, trying again when the reference is already used in the organization
DO $$
DECLARE
  m RECORD;
  candidate TEXT;
BEGIN
  FOR m IN SELECT "id", "organizationId" FROM "members" WHERE "ref" IS NULL ORDER BY "createdAt" LOOP
    LOOP
      candidate := gen_member_ref();
      EXIT WHEN NOT EXISTS (
        SELECT 1 FROM "members" WHERE "organizationId" = m."organizationId" AND "ref" = candidate
      );
    END LOOP;
    UPDATE "members" SET "ref" = candidate WHERE "id" = m."id";
  END LOOP;
END $$;

ALTER TABLE "members" ALTER COLUMN "ref" SET DEFAULT gen_member_ref();
ALTER TABLE "members" ALTER COLUMN "ref" SET NOT NULL;

-- 2. Visit opened by the member from the app or the web page (« App » mark in the Journal)
ALTER TABLE "journals" ADD COLUMN "viaApp" BOOLEAN NOT NULL DEFAULT false;

-- 3. QR shown by staff from their phone (« Faire scanner »): one person, 10 minutes, optional place
CREATE TABLE "scan_codes" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "createdByUserId" TEXT,
  "seatLabel" TEXT,
  "seatSpaceId" TEXT,
  "state" TEXT NOT NULL DEFAULT 'WAITING',
  "memberId" TEXT,
  "journalId" TEXT,
  "presenceProof" BOOLEAN NOT NULL DEFAULT false,
  "seatProblem" TEXT,
  "extraScans" INTEGER NOT NULL DEFAULT 0,
  "usedAt" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "scan_codes_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "scan_codes_code_key" ON "scan_codes"("code");
CREATE INDEX "scan_codes_organizationId_createdAt_idx" ON "scan_codes"("organizationId", "createdAt");

ALTER TABLE "scan_codes" ADD CONSTRAINT "scan_codes_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "scan_codes" ADD CONSTRAINT "scan_codes_memberId_fkey"
  FOREIGN KEY ("memberId") REFERENCES "members"("id") ON DELETE SET NULL ON UPDATE CASCADE;
