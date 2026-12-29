-- Pop-ups of the member app (order, on/off, max per visit); null = defaults in popup-settings.ts
ALTER TABLE "facilities" ADD COLUMN "popupSettings" JSONB;
