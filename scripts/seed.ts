import { openConfiguredDb } from "../lib/db.ts";
import { seed } from "../lib/seed.ts";

seed(openConfiguredDb());
console.log("The database was erased and loaded with fictional invoices.");
