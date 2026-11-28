/**
 * Checks the demo databases through the real Prisma client: row counts on staging and "prod".
 *   bun run generate && bun run verify
 * Read-only.
 */
import { PrismaClient } from "@prisma/client";

const targets = {
  staging: process.env.STAGING_DATABASE_URL,
  prod: process.env.PROD_DATABASE_URL,
};

for (const [name, url] of Object.entries(targets)) {
  if (!url) {
    console.log(`${name}: no URL (copy .env.example to .env)`);
    continue;
  }
  const db = new PrismaClient({ datasourceUrl: url });
  try {
    const [operators, customers, vehicles, reservations, payments] = await Promise.all([
      db.operator.count(),
      db.customer.count(),
      db.vehicle.count(),
      db.reservation.count(),
      db.payment.count(),
    ]);
    const total = operators + customers + vehicles + reservations + payments;
    const next = await db.reservation.findFirst({
      where: { status: "CONFIRMED" },
      orderBy: { pickupAt: "asc" },
      include: { customer: true, vehicle: true, operator: true },
    });
    console.log(
      `${name.padEnd(8)} ${total} rows · ${operators} operators, ${customers} customers, ${vehicles} vehicles, ${reservations} reservations, ${payments} payments`,
    );
    if (next) {
      console.log(
        `         next pickup: ${next.code} ${next.customer.firstName} ${next.customer.lastName}, ${next.vehicle.year} ${next.vehicle.make} ${next.vehicle.model} at ${next.operator.name} on ${next.pickupAt.toISOString().slice(0, 10)}`,
      );
    }
  } catch (error) {
    console.log(`${name.padEnd(8)} unreachable: ${(error as Error).message.split("\n")[0]}`);
  } finally {
    await db.$disconnect();
  }
}
