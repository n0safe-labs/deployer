/**
 * Runs once per server start (not per request, not during `next build`).
 *
 * The positive `NEXT_RUNTIME` branch is Next's documented pattern: it lets the bundler drop the
 * Node-only module (`process.exit`, the orchestrator client) from the Edge compilation.
 */
export async function register(): Promise<void> {
    if (
        process.env.NEXT_RUNTIME === 'nodejs' &&
        process.env.NEXT_PHASE !== 'phase-production-build'
    ) {
        const { bootSetup } = await import('./lib/server/boot')
        await bootSetup()
    }
}
