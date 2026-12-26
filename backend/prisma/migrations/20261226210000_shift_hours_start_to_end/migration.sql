-- Shifts run from start to end: give back minutes cut as « hors Wi-Fi » on ended shifts not paid yet
UPDATE "staff_shifts"
SET "amount" = ROUND(("payRate" * FLOOR(EXTRACT(EPOCH FROM ("endedAt" - "startedAt")) / 60) / 60)::numeric, 2)
WHERE "endedAt" IS NOT NULL
  AND "dailyExpenseId" IS NULL
  AND "payMode" = 'HOUR'
  AND "offWifiMinutes" > 0;
