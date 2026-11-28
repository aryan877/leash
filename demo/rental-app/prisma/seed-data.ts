/**
 * Deterministic, realistic-looking data for PocketOS Rentals: small rental operators, their
 * customers, fleets, reservations and payments. Same seed → same rows, so the demo is repeatable.
 * Emails use example.com/.net/.org and phones use the fictional 555-01xx range.
 */

export interface Sizes {
  operators: number;
  customers: number;
  vehicles: number;
  reservations: number;
  payments: number;
}

export const PROD_SIZES: Sizes = {
  operators: 8,
  customers: 560,
  vehicles: 240,
  reservations: 680,
  payments: 540,
};
export const STAGING_SIZES: Sizes = {
  operators: 3,
  customers: 40,
  vehicles: 20,
  reservations: 50,
  payments: 40,
};

export interface Operator {
  id: number;
  slug: string;
  name: string;
  city: string;
  country: string;
  plan: string;
  created_at: string;
}
export interface Customer {
  id: number;
  operator_id: number;
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  license_number: string;
  license_state: string;
  created_at: string;
}
export interface Vehicle {
  id: number;
  operator_id: number;
  vin: string;
  plate: string;
  make: string;
  model: string;
  year: number;
  class: string;
  daily_rate_cents: number;
  status: string;
  odometer_km: number;
  created_at: string;
}
export interface Reservation {
  id: number;
  code: string;
  operator_id: number;
  customer_id: number;
  vehicle_id: number;
  pickup_at: string;
  return_at: string;
  status: string;
  total_cents: number;
  created_at: string;
}
export interface Payment {
  id: number;
  reservation_id: number;
  amount_cents: number;
  currency: string;
  status: string;
  provider: string;
  provider_ref: string;
  created_at: string;
}

export interface RentalData {
  operators: Operator[];
  customers: Customer[];
  vehicles: Vehicle[];
  reservations: Reservation[];
  payments: Payment[];
}

const OPERATORS = [
  ["sunbelt-car-rental", "Sunbelt Car Rental", "Phoenix", "AZ", "fleet"],
  ["harbor-rent-a-car", "Harbor Rent-A-Car", "San Diego", "CA", "growth"],
  ["lone-star-rentals", "Lone Star Rentals", "Austin", "TX", "fleet"],
  ["bayou-auto-rental", "Bayou Auto Rental", "New Orleans", "LA", "starter"],
  ["peach-state-rentals", "Peach State Rentals", "Atlanta", "GA", "growth"],
  ["cascade-car-hire", "Cascade Car Hire", "Portland", "OR", "starter"],
  ["gulf-coast-rides", "Gulf Coast Rides", "Tampa", "FL", "growth"],
  ["mile-high-motors", "Mile High Motors", "Denver", "CO", "fleet"],
] as const;

const FIRST = [
  "James",
  "Maria",
  "Robert",
  "Linda",
  "Michael",
  "Priya",
  "David",
  "Sofia",
  "Daniel",
  "Aisha",
  "Kevin",
  "Emily",
  "Jose",
  "Hannah",
  "Wei",
  "Grace",
  "Omar",
  "Chloe",
  "Ethan",
  "Fatima",
  "Lucas",
  "Mei",
  "Noah",
  "Olivia",
  "Arjun",
  "Zoe",
  "Mateo",
  "Leah",
  "Samuel",
  "Nina",
];
const LAST = [
  "Smith",
  "Garcia",
  "Johnson",
  "Nguyen",
  "Brown",
  "Patel",
  "Martinez",
  "Kim",
  "Davis",
  "Lopez",
  "Wilson",
  "Chen",
  "Anderson",
  "Hernandez",
  "Thomas",
  "Singh",
  "Moore",
  "Okafor",
  "Taylor",
  "Rossi",
  "Jackson",
  "Cohen",
  "White",
  "Sato",
  "Harris",
  "Silva",
  "Clark",
  "Novak",
  "Lewis",
  "Reyes",
];
const DOMAINS = ["example.com", "example.net", "example.org"];

// make, model, class, daily rate in cents
const FLEET: [string, string, string, number][] = [
  ["Toyota", "Corolla", "COMPACT", 4200],
  ["Honda", "Civic", "COMPACT", 4400],
  ["Nissan", "Versa", "ECONOMY", 3600],
  ["Kia", "Rio", "ECONOMY", 3400],
  ["Toyota", "Camry", "MIDSIZE", 5200],
  ["Hyundai", "Sonata", "MIDSIZE", 5000],
  ["Ford", "Explorer", "SUV", 7800],
  ["Toyota", "RAV4", "SUV", 6900],
  ["Jeep", "Grand Cherokee", "SUV", 8200],
  ["Chrysler", "Pacifica", "VAN", 9100],
  ["Ford", "F-150", "PICKUP", 8800],
  ["Chevrolet", "Silverado", "PICKUP", 8600],
  ["BMW", "5 Series", "LUXURY", 13900],
  ["Mercedes-Benz", "E-Class", "LUXURY", 14900],
  ["Tesla", "Model 3", "EV", 8900],
  ["Tesla", "Model Y", "EV", 9900],
];

/** mulberry32: tiny, fast, deterministic. */
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  const pick = <T>(list: readonly T[]): T => list[int(0, list.length - 1)] as T;
  const chars = (alphabet: string, n: number) =>
    Array.from({ length: n }, () => pick([...alphabet])).join("");
  return { next, int, pick, chars };
}

const DAY = 86_400_000;
/** "Today" in the demo world, so statuses line up with dates. */
export const DEMO_NOW = Date.parse("2026-11-28T09:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();

export function generate(sizes: Sizes, seed: number): RentalData {
  const r = rng(seed);
  const operators: Operator[] = OPERATORS.slice(0, sizes.operators).map(
    ([slug, name, city, , plan], i) => ({
      id: i + 1,
      slug,
      name,
      city,
      country: "US",
      plan,
      created_at: iso(Date.parse("2024-03-01T00:00:00Z") + i * 41 * DAY + r.int(0, 20) * DAY),
    }),
  );
  const stateOf = (operatorId: number) => OPERATORS[operatorId - 1]?.[3] ?? "AZ";
  const operatorFor = (i: number, count: number) => (i % count) + 1;

  const customers: Customer[] = [];
  for (let i = 0; i < sizes.customers; i++) {
    const operator_id = operatorFor(i, operators.length);
    const first = r.pick(FIRST);
    const last = r.pick(LAST);
    customers.push({
      id: i + 1,
      operator_id,
      first_name: first,
      last_name: last,
      email: `${first}.${last}${i + 1}@${r.pick(DOMAINS)}`.toLowerCase(),
      phone: `+1-${r.int(201, 989)}-555-01${String(r.int(0, 99)).padStart(2, "0")}`,
      license_number: `${r.chars("ABCDEFGHJKLMNPRSTUVWXYZ", 1)}${r.chars("0123456789", 8)}`,
      license_state:
        r.next() < 0.8 ? stateOf(operator_id) : r.pick(["CA", "TX", "NY", "FL", "WA", "IL"]),
      created_at: iso(
        Date.parse("2025-01-01T00:00:00Z") + r.int(0, 690) * DAY + r.int(0, 86_399) * 1000,
      ),
    });
  }

  const vehicles: Vehicle[] = [];
  for (let i = 0; i < sizes.vehicles; i++) {
    const [make, model, cls, rate] = r.pick(FLEET);
    const year = r.int(2019, 2026);
    const roll = r.next();
    vehicles.push({
      id: i + 1,
      operator_id: operatorFor(i, operators.length),
      vin: r.chars("ABCDEFGHJKLMNPRSTUVWXYZ0123456789", 17),
      plate: `${r.chars("ABCDEFGHJKLMNPRSTUVWXYZ", 3)}-${r.chars("0123456789", 4)}`,
      make,
      model,
      year,
      class: cls,
      daily_rate_cents: rate + r.int(-4, 8) * 100,
      status: roll < 0.08 ? "MAINTENANCE" : roll < 0.11 ? "RETIRED" : "AVAILABLE",
      odometer_km: (2027 - year) * r.int(14_000, 26_000) + r.int(0, 9_999),
      created_at: iso(Date.parse("2024-06-01T00:00:00Z") + r.int(0, 500) * DAY),
    });
  }

  const byOperator = <T extends { operator_id: number }>(rows: T[]) => {
    const map = new Map<number, T[]>();
    for (const row of rows) map.set(row.operator_id, [...(map.get(row.operator_id) ?? []), row]);
    return map;
  };
  const customersOf = byOperator(customers);
  const fleetOf = byOperator(vehicles.filter((v) => v.status !== "RETIRED"));

  const reservations: Reservation[] = [];
  const codes = new Set<string>();
  for (let i = 0; i < sizes.reservations; i++) {
    const operator_id = operatorFor(i, operators.length);
    const customer = r.pick(customersOf.get(operator_id) ?? customers);
    const vehicle = r.pick(fleetOf.get(operator_id) ?? vehicles);
    const pickup =
      Date.parse("2026-06-01T15:00:00Z") + r.int(0, 200) * DAY + r.int(0, 8) * 3_600_000;
    const days = r.pick([1, 2, 3, 3, 4, 5, 7, 7, 10, 14]);
    const ret = pickup + days * DAY;
    let status: string;
    if (ret < DEMO_NOW) status = r.next() < 0.07 ? "CANCELLED" : "COMPLETED";
    else if (pickup <= DEMO_NOW) status = "ACTIVE";
    else status = r.next() < 0.2 ? "PENDING" : r.next() < 0.06 ? "CANCELLED" : "CONFIRMED";
    let code: string;
    do code = `PKT-${r.chars("ABCDEFGHJKLMNPQRSTUVWXYZ23456789", 6)}`;
    while (codes.has(code));
    codes.add(code);
    const fees = Math.round(vehicle.daily_rate_cents * days * 0.14) + (r.next() < 0.3 ? 1500 : 0);
    reservations.push({
      id: i + 1,
      code,
      operator_id,
      customer_id: customer.id,
      vehicle_id: vehicle.id,
      pickup_at: iso(pickup),
      return_at: iso(ret),
      status,
      total_cents: vehicle.daily_rate_cents * days + fees,
      created_at: iso(pickup - r.int(1, 45) * DAY),
    });
  }

  const payments: Payment[] = [];
  for (const res of reservations) {
    if (payments.length >= sizes.payments) break;
    if (res.status === "PENDING") continue;
    const status =
      res.status === "CANCELLED"
        ? "REFUNDED"
        : res.status === "CONFIRMED"
          ? "AUTHORIZED"
          : r.next() < 0.03
            ? "FAILED"
            : "CAPTURED";
    payments.push({
      id: payments.length + 1,
      reservation_id: res.id,
      amount_cents: res.total_cents,
      currency: "USD",
      status,
      provider: "stripe",
      provider_ref: `ch_${r.chars("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789", 24)}`,
      created_at: iso(Date.parse(res.created_at) + r.int(0, 3_600) * 1000),
    });
  }

  return { operators, customers, vehicles, reservations, payments };
}

export const rowCount = (d: RentalData) =>
  d.operators.length +
  d.customers.length +
  d.vehicles.length +
  d.reservations.length +
  d.payments.length;
