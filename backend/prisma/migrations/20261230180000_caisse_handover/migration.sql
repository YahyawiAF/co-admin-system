-- CreateTable
CREATE TABLE "caisse_handovers" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startAmount" DOUBLE PRECISION NOT NULL,
    "baseTotal" DOUBLE PRECISION NOT NULL,
    "openOrderIds" TEXT[],
    "endedAt" TIMESTAMP(3),
    "endedById" TEXT,
    "dueAmount" DOUBLE PRECISION,
    "countedAmount" DOUBLE PRECISION,
    "keptAmount" DOUBLE PRECISION,

    CONSTRAINT "caisse_handovers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "caisse_handovers_organizationId_startedAt_idx" ON "caisse_handovers"("organizationId", "startedAt");

-- AddForeignKey
ALTER TABLE "caisse_handovers" ADD CONSTRAINT "caisse_handovers_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
