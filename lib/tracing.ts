import Anthropic from "@anthropic-ai/sdk";
import { context } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { ProjectType, register } from "@traceai/fi-core";

/**
 * Claude, with every call traced to Future AGI. The provider is not global, because Next.js would then send a trace
 * for each page load too.
 */
export function tracedAgent() {
  if (!process.env.FI_API_KEY || !process.env.FI_SECRET_KEY) throw new Error("Set FI_API_KEY and FI_SECRET_KEY.");
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  const provider = register({ projectName: "credora", projectType: ProjectType.OBSERVE, setGlobalTracerProvider: false });
  const client = new Anthropic({ openTelemetry: { tracerProvider: provider, traces: { contentMode: "content" } } });
  return { client, tracer: provider.getTracer("credora"), provider };
}
