/**
 * Installs per-line ISO timestamp/level/scope prefixing for `next dev` in the
 * docs app. Static export builds are guarded out and no server runtime depends
 * on this file.
 */
export async function register(): Promise<void> {
    if (
        process.env.NEXT_RUNTIME === 'nodejs' &&
        // eslint-disable-next-line turbo/no-undeclared-env-vars -- Next's build marker, not a Deployer runtime env var
        process.env.NEXT_PHASE !== 'phase-production-build'
    ) {
        const { install } = await import('./lib/log-line-prefix')
        install('doc')
    }
}
