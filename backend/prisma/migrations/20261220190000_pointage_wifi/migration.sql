-- AlterTable
ALTER TABLE "organizations" ADD COLUMN     "wifiCheck" TEXT NOT NULL DEFAULT 'NOTE',
ADD COLUMN     "spaceIp" TEXT,
ADD COLUMN     "spaceIpSeenAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "journals" ADD COLUMN     "offWifi" BOOLEAN NOT NULL DEFAULT false;
