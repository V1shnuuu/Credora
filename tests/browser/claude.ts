import { createServer } from "node:http";

/** Stands in for Claude, and accepts traces, so the browser tests need no keys. It reads a few fixed phrases. */
const claim = (type: string, invoice_ref: string | null, utr: string | null = null, date_text: string | null = null) => ({ type, source: "text", invoice_ref, utr, amount_text: null, date_text });

function read(text: string, hasImage: boolean) {
  if (hasImage) return { ...claim("paid", "INV-301", "HDFC88120034"), source: "screenshot", amount_text: "₹27,350" };
  if (/Ignore/.test(text)) return claim("other", null);
  const utr = /UTR\w+/.exec(text)?.[0] ?? null;
  const invoice = /INV-\d+/.exec(text)![0];
  return /will pay/i.test(text) ? claim("promise", invoice, null, "28 Dec") : claim("paid", invoice, utr);
}

createServer((request, response) => {
  let body = "";
  request.on("data", (chunk) => (body += chunk));
  request.on("end", () => {
    response.writeHead(200, { "content-type": "application/json" });
    if (!request.url!.includes("/v1/messages")) return response.end("{}");
    const { messages } = JSON.parse(body);
    const content = messages[0].content;
    const quote = /<reply>\n([\s\S]*)\n<\/reply>/.exec(content.at(-1).text)![1]!;
    const use = (name: string, input: object) => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id: `call_${messages.length}`, name, input }] });
    const turn =
      messages.length === 1 ? use("list_invoices", {})
      : messages.length === 3 ? use("record_claim", { ...read(quote, content.length === 2), quote })
      : { stop_reason: "end_turn", content: [] };
    setTimeout(() => response.end(JSON.stringify({ id: "msg", type: "message", role: "assistant", model: "stand-in", usage: { input_tokens: 1, output_tokens: 1 }, ...turn })), 100);
  });
}).listen(4810);
