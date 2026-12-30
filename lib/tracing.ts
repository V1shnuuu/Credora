import Anthropic from "@anthropic-ai/sdk";
import { context, diag, DiagLogLevel, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { ProjectType, register } from "@traceai/fi-core";

/** Why a trace could not be sent. The library reports it as text with a stack trace, so only the message is kept. */
function traceProblem(report: unknown): string {
  try {
    return String(JSON.parse(String(report)).message);
  } catch {
    return String(report).split("\n")[0]!;
  }
}

/**
 * Claude, with every call traced to Future AGI. Without keys Credora still works, and nothing is traced. The provider is not global, because Next.js would then send a trace
 * for each page load too. A trace that cannot be sent is counted and its reason printed once, because otherwise nobody would know.
 */
export function tracedAgent() {
  const quiet = () => {};
  if (!process.env.FI_API_KEY !== !process.env.FI_SECRET_KEY) throw new Error("Set both FI_API_KEY and FI_SECRET_KEY, or neither.");
  if (!process.env.FI_API_KEY) return { client: new Anthropic(), tracer: trace.getTracer("credora"), traced: false, flush: async () => {}, close: async () => {}, unsentTraces: () => 0 };
  // Without a name the library sends the path of the Node program on this computer.
  process.env.OTEL_SERVICE_NAME ??= "credora";
  let unsent = 0;
  let printed = "";
  const error = (report: unknown) => {
    unsent++;
    const problem = traceProblem(report);
    if (problem !== printed) console.error(`Future AGI did not get a trace: ${problem}`);
    printed = problem;
  };
  diag.setLogger({ error, warn: quiet, info: quiet, debug: quiet, verbose: quiet }, { logLevel: DiagLogLevel.ERROR, suppressOverrideMessage: true });
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  const provider = register({ projectName: "credora", projectType: ProjectType.OBSERVE, setGlobalTracerProvider: false });
  const client = new Anthropic({ openTelemetry: { tracerProvider: provider, traces: { contentMode: "content" } } });
  // A failed upload has been counted and printed by then, so neither of these fails because of one.
  return { client, tracer: provider.getTracer("credora"), traced: true, flush: () => provider.forceFlush().catch(quiet), close: () => provider.shutdown().catch(quiet), unsentTraces: () => unsent };
}
