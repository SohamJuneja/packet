/** Starts the Packet background worker once, in the Node.js server runtime only (never at build time or on the edge). */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  const { startWorker } = await import("./lib/worker");
  const { appDeps } = await import("./lib/app-deps");
  startWorker(appDeps);
}
