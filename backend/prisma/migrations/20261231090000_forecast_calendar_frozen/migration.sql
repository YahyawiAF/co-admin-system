-- The calendar as it was before the first change made in a month.
-- The prévu of that month and of the months before keeps using it. Empty = nothing changed yet.
CREATE TABLE "forecast_calendars" (
    "id" TEXT NOT NULL,
    "facilityId" TEXT NOT NULL,
    "monthKey" TEXT NOT NULL,
    "takenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "entries" JSONB NOT NULL,

    CONSTRAINT "forecast_calendars_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "forecast_calendars_facilityId_monthKey_key" ON "forecast_calendars"("facilityId", "monthKey");

ALTER TABLE "forecast_calendars" ADD CONSTRAINT "forecast_calendars_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "facilities"("id") ON DELETE CASCADE ON UPDATE CASCADE;
