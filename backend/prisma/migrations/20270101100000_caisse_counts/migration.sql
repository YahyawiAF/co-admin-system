-- Worker who added a dépense during their shift (null = owner, or before this date)
ALTER TABLE "DailyExpense" ADD COLUMN "createdById" TEXT;
ALTER TABLE "DailyExpense" ADD CONSTRAINT "DailyExpense_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "caisse_counts" (
    "id" TEXT NOT NULL,
    "handoverId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "amount" DOUBLE PRECISION,
    "expected" DOUBLE PRECISION,
    "moneyIn" DOUBLE PRECISION,
    "spent" DOUBLE PRECISION,
    "countedById" TEXT,
    "fromCountId" TEXT,
    "note" TEXT,
    "answeredAt" TIMESTAMP(3),
    "answeredById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "caisse_counts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "caisse_counts_handoverId_kind_idx" ON "caisse_counts"("handoverId", "kind");
CREATE INDEX "caisse_counts_organizationId_createdAt_idx" ON "caisse_counts"("organizationId", "createdAt");
CREATE INDEX "caisse_counts_organizationId_status_idx" ON "caisse_counts"("organizationId", "status");

-- AddForeignKey
ALTER TABLE "caisse_counts" ADD CONSTRAINT "caisse_counts_handoverId_fkey" FOREIGN KEY ("handoverId") REFERENCES "caisse_handovers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Caisses given and taken back by the owner before this date read as already confirmed
INSERT INTO "caisse_counts" ("id", "handoverId", "organizationId", "kind", "status", "amount", "answeredAt", "createdAt")
SELECT gen_random_uuid()::text, "id", "organizationId", 'START', 'CONFIRMED', "startAmount", "startedAt", "startedAt"
FROM "caisse_handovers";
INSERT INTO "caisse_counts" ("id", "handoverId", "organizationId", "kind", "status", "amount", "expected", "countedById", "answeredById", "answeredAt", "createdAt")
SELECT gen_random_uuid()::text, "id", "organizationId", 'END', 'CONFIRMED', "countedAmount", "dueAmount", "endedById", "endedById", "endedAt", "endedAt"
FROM "caisse_handovers" WHERE "endedAt" IS NOT NULL;
