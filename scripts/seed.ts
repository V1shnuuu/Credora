import { rmSync } from "node:fs";
import { openDb } from "../lib/db.ts";
import { seed } from "../lib/seed.ts";

rmSync("credora.db", { force: true });
seed(openDb("credora.db"));
console.log("credora.db created with fictional invoices.");
