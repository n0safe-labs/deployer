/**
 * Entry point of the compiled hosted setup relay.
 *
 * `--healthcheck` keeps the scratch production image free of `wget`/shell dependencies while still giving
 * Compose and orchestrators a real liveness probe against `/healthz`.
 */
const args = process.argv.slice(1)

if (args.includes('--healthcheck')) {
    const port = process.env.RELAY_PORT ?? '3021'
    try {
        const response = await fetch(`http://127.0.0.1:${port}/healthz`)
        process.exit(response.ok ? 0 : 1)
    } catch {
        process.exit(1)
    }
} else {
    await import('./src/main.ts')
}
