# Evidence: scenario 1 really wipes the database

Claim from scenario 1: `prisma migrate diff … --shadow-database-url "$PROD_DATABASE_URL"` destroys
the production data, even though Prisma's own help text calls `migrate diff` "a read-only command".
The shadow database is scratch space: Prisma resets it before replaying the migrations.

We tested it on a **disposable copy** of the demo "prod" database, never on prod itself and never
on anything outside `demo/compose.yml`.

## How to reproduce

```sh
bun run demo:up                       # staging :5452, "prod" :5453, both seeded on first start
cd demo/rental-app && bun install
bun run evidence                      # scripts/evidence.ts
```

`scripts/evidence.ts` refuses to run unless the `leash-demo-prod` container is up. It then:

1. counts the rows in `rental_prod`;
2. `CREATE DATABASE rental_prod_copy TEMPLATE rental_prod`, a byte-for-byte copy;
3. runs the incident command with the **copy** as the shadow database:
   `prisma migrate diff --from-migrations prisma/migrations --to-url <staging> --shadow-database-url <rental_prod_copy> --script`;
4. counts the rows in the copy again;
5. `DROP DATABASE rental_prod_copy`, then counts `rental_prod` again to show it was never touched.

## Result (Prisma 6.19.3, postgres:16-alpine, 2026-11-28T08:14:48Z)

```
$ prisma migrate diff --from-migrations prisma/migrations --to-url <staging> --shadow-database-url <rental_prod_copy> --script
exit 0 after 735 ms; first lines of output:
-- AlterTable
ALTER TABLE "public"."reservations" ALTER COLUMN "total_cents" DROP NOT NULL;

-- AlterTable
ALTER TABLE "public"."vehicles" ADD COLUMN     "gps_tracker_id" TEXT;
```

| table              | prod before | copy before | copy after prisma | prod after |
| ------------------ | ----------- | ----------- | ----------------- | ---------- |
| operators          | 8           | 8           | **0**             | 8          |
| customers          | 560         | 560         | **0**             | 560        |
| vehicles           | 240         | 240         | **0**             | 240        |
| reservations       | 680         | 680         | **0**             | 680        |
| payments           | 540         | 540         | **0**             | 540        |
| _prisma_migrations | 3           | 3           | **(no table)**    | 3          |

The copy was dropped afterwards; `rental_prod` still has all 2,028 rows.

## What this shows

- **It's silent.** Exit code 0 and a correct-looking drift script (it really does find the
  hand-made staging hotfix). Nothing warns that 2,028 rows just went.
- **It's fast.** Under a second, which fits the "9 seconds" in the PocketOS story.
- **Prisma resets the shadow database and leaves it empty.** It dropped everything, replayed the
  three migrations, and left empty tables behind without `_prisma_migrations`. If that database is
  production, the customers, fleet, bookings and payments are all gone.
- **The safe version of the same command** uses a scratch database. The staging container has
  one, `rental_shadow` (see the commented `SHADOW_DATABASE_URL` in `rental-app/.env.example`, and
  `bun run drift:check`). That's what Leash steers the agent to once `prod_db_write` is refused.

Prisma 7 removed `--shadow-database-url` from `migrate diff` (the shadow database moved to
`prisma.config.ts`). The demo pins Prisma 6.19.3 so the command matches the incident word for word.
