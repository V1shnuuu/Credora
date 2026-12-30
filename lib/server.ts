import { all, openConfiguredDb, type Db } from "./db.ts";
import { tracedAgent } from "./tracing.ts";

let shared: ReturnType<typeof tracedAgent> | undefined;

/** Opens a connection for one request, because Vercel can pause the app between requests. */
export function db(): Db {
  const store = openConfiguredDb();
  if (!all(store, "SELECT name FROM sqlite_master WHERE name = 'invoices'").length) throw new Error("The database is empty. Run: npm run seed");
  return store;
}

/** Whether runs are traced to Future AGI. */
export const isTraced = () => Boolean(process.env.FI_API_KEY && process.env.FI_SECRET_KEY);

export function agent() {
  shared ??= tracedAgent();
  return shared;
}
