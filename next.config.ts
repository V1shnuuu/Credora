const config = {
  serverExternalPackages: ["@traceai/fi-core", "libsql"],
  // Room for a 2 MB screenshot and the rest of the form.
  experimental: { serverActions: { bodySizeLimit: "3mb" as const } },
  // The practice ledger is seeded from these files while the app runs.
  outputFileTracingIncludes: { "/fool": ["./data/invoices.json", "./data/statement-1.csv"] },
};
export default config;
