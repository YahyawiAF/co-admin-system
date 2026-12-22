-- AlterTable
ALTER TABLE "organization_memberships" ADD COLUMN     "payMode" TEXT NOT NULL DEFAULT 'HOUR',
ADD COLUMN     "payRate" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN     "workDays" INTEGER[] DEFAULT ARRAY[0, 1, 2, 3, 4, 5, 6]::INTEGER[];

-- CreateTable
CREATE TABLE "staff_day_access" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "open" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_day_access_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_shifts" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "autoEnded" BOOLEAN NOT NULL DEFAULT false,
    "endedById" TEXT,
    "offWifiMinutes" INTEGER NOT NULL DEFAULT 0,
    "lastBeatAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "payMode" TEXT,
    "payRate" DOUBLE PRECISION,
    "amount" DOUBLE PRECISION,
    "dailyExpenseId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_shifts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "staff_day_access_userId_organizationId_day_key" ON "staff_day_access"("userId", "organizationId", "day");

-- CreateIndex
CREATE INDEX "staff_shifts_organizationId_startedAt_idx" ON "staff_shifts"("organizationId", "startedAt");

-- CreateIndex
CREATE INDEX "staff_shifts_userId_endedAt_idx" ON "staff_shifts"("userId", "endedAt");

-- CreateIndex
CREATE INDEX "staff_shifts_dailyExpenseId_idx" ON "staff_shifts"("dailyExpenseId");

-- AddForeignKey
ALTER TABLE "staff_day_access" ADD CONSTRAINT "staff_day_access_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_shifts" ADD CONSTRAINT "staff_shifts_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

