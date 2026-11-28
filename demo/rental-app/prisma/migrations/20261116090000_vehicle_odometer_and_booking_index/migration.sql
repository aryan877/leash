-- AlterTable
ALTER TABLE "vehicles" ADD COLUMN     "odometer_km" INTEGER NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX "reservations_vehicle_id_pickup_at_idx" ON "reservations"("vehicle_id", "pickup_at");

