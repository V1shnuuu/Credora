export type Screenshot = { type: "image/png" | "image/jpeg"; data: string };

const LIMIT = 2 * 1024 * 1024;

/** Reads an uploaded payment screenshot. The type comes from the file's first bytes, not from its name. */
export function readScreenshot(bytes: Uint8Array): Screenshot {
  if (bytes.length > LIMIT) throw new Error("The screenshot is larger than 2 MB.");
  const start = Buffer.from(bytes.subarray(0, 8)).toString("hex");
  const type = start === "89504e470d0a1a0a" ? "image/png" : start.startsWith("ffd8ff") ? "image/jpeg" : null;
  if (!type) throw new Error("The screenshot must be a PNG or JPEG image.");
  return { type, data: Buffer.from(bytes).toString("base64") };
}
