-- What was really counted (null = old corrections that only stored the gap)
ALTER TABLE "stock_adjustments" ADD COLUMN "counted" DOUBLE PRECISION;
