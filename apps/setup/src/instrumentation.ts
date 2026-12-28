/**
 * Runs once per server start (not per request, not during `next build`).
 *
 * The positive `NEXT_RUNTIME` branch is Next's documented pattern: it lets the bundler drop the
 * Node-only module (`process.exit`, the orchestrator client) from the Edge compilation.
 */
export async function register(): Promise<void> {
    if (
        process.env.NEXT_RUNTIME === 'nodejs' &&
        // Next's own build marker, read only to skip boot during `next build`; it is not a
        // Deployer runtime variable, so it is not in turbo.json's env allow-list.
        // eslint-disable-next-line turbo/no-undeclared-env-vars -- Next's build marker, not a Deployer runtime env var
        process.env.NEXT_PHASE !== 'phase-production-build'
    ) {
        const { install } = await import('./lib/server/log-line-prefix')
        install('setup')
        const { bootSetup } = await import('./lib/server/boot')
        await bootSetup()
    }
}
