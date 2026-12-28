/**
 * Entry point of the compiled static documentation server.
 *
 * `serve.ts` reads `out/` relative to the compiled entry (embedded via `bun compile --no-script --aot --trim --asset ./out`, AOT).
 * `--healthcheck` keeps the scratch production image free of wget/shell dependencies.
 */
const args = process.argv.slice(1)

if (args.includes('--healthcheck')) {
    const port = process.env.NEXT_PUBLIC_DOC_PORT ?? '3020'
    try {
        const response = await fetch(`http://127.0.0.1:${port}/`, {
            method: 'HEAD',
        })
        process.exit(response.ok ? 0 : 1)
    } catch {
        process.exit(1)
    }
} else {
    await import('./serve.ts')
}
