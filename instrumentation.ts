/** Runs once when the server starts, and finishes the replies it was reading when it last stopped. */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { agent, db } = await import("./lib/server.ts");
  const { finishUnread } = await import("./lib/reply.ts");
  const { unreadReplies } = await import("./lib/view.ts");
  const finish = async () => {
    if (!unreadReplies(db()).length) return;
    const traced = agent();
    for (const failure of await finishUnread(traced, db)) console.error(failure);
    // A failed upload has already been printed by then.
    await traced.provider.forceFlush().catch(() => {});
  };
  // Not awaited, so the pages open at once. An empty database or a missing key must not stop the server either.
  finish().catch((error) => console.error("Could not finish the unread replies:", error instanceof Error ? error.message : error));
}
