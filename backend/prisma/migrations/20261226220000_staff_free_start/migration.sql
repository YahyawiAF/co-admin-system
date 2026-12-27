ALTER TABLE "organization_memberships" ADD COLUMN "freeStart" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "staff_shifts" ADD COLUMN "needsReview" BOOLEAN NOT NULL DEFAULT false;
