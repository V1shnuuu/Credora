import Anthropic from "@anthropic-ai/sdk";
import { context } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { ProjectType, register } from "@traceai/fi-core";

/** A Claude client whose every call is traced to Future AGI. */
export function tracedClient() {
  if (!process.env.FI_API_KEY || !process.env.FI_SECRET_KEY) throw new Error("Set FI_API_KEY and FI_SECRET_KEY.");
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  const provider = register({ projectName: "credora", projectType: ProjectType.OBSERVE, setGlobalTracerProvider: true });
  const client = new Anthropic({ openTelemetry: { tracerProvider: provider, traces: { contentMode: "content" } } });
  return { client, provider };
}
