/**
 * Installs per-line ISO timestamp/level/scope prefixing for the dashboard's
 * Node server (Next framework output and raw console logs). Skips the Edge
 * runtime and the production build phase.
 */
export async function register(): Promise<void> {
    if (
        process.env.NEXT_RUNTIME === 'nodejs' &&
        // eslint-disable-next-line turbo/no-undeclared-env-vars -- Next's build marker, not a Deployer runtime env var
        process.env.NEXT_PHASE !== 'phase-production-build'
    ) {
        const { install } = await import('./lib/system/log-line-prefix')
        install('dashboard')
    }
}
