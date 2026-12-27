const config = {
  serverExternalPackages: ["@traceai/fi-core", "libsql"],
  // Room for a 2 MB screenshot and the rest of the form.
  experimental: { serverActions: { bodySizeLimit: "3mb" as const } },
};
export default config;
