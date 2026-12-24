import type { DatabaseSync } from "node:sqlite";
import { all, openDb } from "./db.ts";
import { tracedClient } from "./tracing.ts";

let database: DatabaseSync | undefined;
let traced: ReturnType<typeof tracedClient> | undefined;

export function db(): DatabaseSync {
  database ??= openDb("credora.db");
  if (!all(database, "SELECT 1 FROM invoices LIMIT 1").length) throw new Error("No invoices. Run: npm run seed");
  return database;
}

export function claude() {
  traced ??= tracedClient();
  return traced.client;
}
