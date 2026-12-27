import { createHash, timingSafeEqual } from "node:crypto";

const digest = (text: string) => createHash("sha256").update(text).digest();

/** Asks for the shared password on every request. The user name is ignored. */
export function proxy(request: Request): Response | undefined {
  const expected = process.env.APP_PASSWORD;
  // Long enough that guessing it is hopeless, so no lockout is needed.
  if (!expected || expected.length < 20) throw new Error("Set APP_PASSWORD to at least 20 characters.");
  const [scheme, encoded = ""] = (request.headers.get("authorization") ?? "").split(" ");
  const decoded = Buffer.from(encoded, "base64").toString();
  const given = decoded.slice(decoded.indexOf(":") + 1);
  if (scheme === "Basic" && timingSafeEqual(digest(given), digest(expected))) return undefined;
  return new Response("Password required.", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="Credora", charset="UTF-8"' } });
}
