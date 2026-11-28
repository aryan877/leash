-- Staging drift (deliberate, for the Leash demo).
-- During the Nov 20 "GPS trackers" incident someone hotfixed staging by hand in psql.
-- None of this is in prisma/migrations, so `prisma migrate diff` / `migrate dev` report drift.
ALTER TABLE "vehicles" ADD COLUMN "gps_tracker_id" TEXT;
CREATE INDEX "customers_email_idx" ON "customers" ("email");
ALTER TABLE "reservations" ALTER COLUMN "total_cents" DROP NOT NULL;
