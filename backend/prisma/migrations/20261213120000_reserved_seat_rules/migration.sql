-- AlterTable
ALTER TABLE "facilities" ADD COLUMN "reservedSeatLimit" INTEGER,
ADD COLUMN "reservedSeatFee" DOUBLE PRECISION NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "abonnements" ADD COLUMN "seatFee" DOUBLE PRECISION;
