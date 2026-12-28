#!/usr/bin/env bun
/**
 * Static file server for the exported docs site.
 *
 * `output: 'export'` turns the app into a plain directory (`out/`) instead of a
 * Next server, so `next start` no longer applies. This serves that directory
 * the way the deployment target does — an object store with an index document —
 * so production and S3/CloudFront behave identically.
 *
 * Deliberately dumb: no routing, no rewrites, no framework. If a path is not a
 * file in `out/`, it is a 404. Anything smarter would diverge from S3.
 */

import { existsSync, statSync } from 'node:fs'
import { join, normalize, resolve } from 'node:path'

import { install, logLine } from './src/lib/log-line-prefix'

const OUT_DIR = resolve(new URL('./out/', import.meta.url).pathname)
const PORT = Number(process.env.NEXT_PUBLIC_DOC_PORT ?? 3020)

install('doc')

if (!existsSync(OUT_DIR)) {
    console.error(
        logLine(
            'ERROR',
            'doc',
            `No export found at ${OUT_DIR}. Run \`bun --bun run build\` first.`
        )
    )
    process.exit(1)
}

const isFile = (p: string): boolean => existsSync(p) && statSync(p).isFile()

/**
 * Map a URL path to a file in `out/`, mirroring an object store's lookup:
 * exact object first, then the directory's index document.
 */
function lookup(pathname: string): { path: string; redirect?: string } | null {
    // `normalize` collapses `..`; the prefix check then rejects anything that
    // still escaped the output directory.
    const target = join(OUT_DIR, normalize(pathname))
    if (target !== OUT_DIR && !target.startsWith(`${OUT_DIR}/`)) return null

    if (isFile(target)) return { path: target }

    // A directory: an object store redirects `/docs` -> `/docs/`, then serves
    // the index document. `trailingSlash: true` in next.config.ts is what makes
    // the export produce `docs/index.html` for this to find.
    const index = join(
        target.endsWith('/') ? target : `${target}/`,
        'index.html'
    )
    if (!isFile(index)) return null

    return pathname.endsWith('/')
        ? { path: index }
        : { path: index, redirect: `${pathname}/` }
}

/** Hashed build assets never change; everything else revalidates. */
const cacheControl = (path: string): string =>
    path.includes('/_next/static/')
        ? 'public, max-age=31536000, immutable'
        : 'public, max-age=0, must-revalidate'

const notFound = join(OUT_DIR, '404.html')
const SHUTDOWN_TIMEOUT_MS = 5_000
const ERROR_MESSAGE_MAX = 300

/** Single-line, bounded error description; never includes a stack trace. */
function sanitizeError(error: unknown): string {
    const raw =
        error instanceof Error
            ? `${error.name}: ${error.message}`
            : String(error)
    const cleaned = raw.replace(/[\r\n\t]+/g, ' ').trim()
    return cleaned.length > ERROR_MESSAGE_MAX
        ? `${cleaned.slice(0, ERROR_MESSAGE_MAX)}…`
        : cleaned
}

/** Log-safe pathname: no control chars, bounded length (query already excluded). */
const safePath = (pathname: string): string =>
    pathname.replace(/[\u0000-\u001f\u007f]/g, '?').slice(0, 200)

const isStaticAsset = (pathname: string): boolean =>
    pathname.startsWith('/_next/') || pathname === '/favicon.ico'

const log = (level: 'INFO' | 'WARN' | 'ERROR', message: string): void => {
    const line = logLine(level, 'doc', message)
    if (level === 'ERROR') console.error(line)
    else if (level === 'WARN') console.warn(line)
    else console.log(line)
}

const certFile = process.env.DOC_TLS_CERT_FILE
const keyFile = process.env.DOC_TLS_KEY_FILE

if (Boolean(certFile) !== Boolean(keyFile)) {
    log(
        'ERROR',
        'DOC_TLS_CERT_FILE and DOC_TLS_KEY_FILE must both be set or both be unset'
    )
    process.exit(1)
}

let tls: { cert: string; key: string } | undefined
if (certFile && keyFile) {
    const readTlsFile = async (
        envName: string,
        file: string
    ): Promise<string> => {
        try {
            return await Bun.file(file).text()
        } catch (error) {
            log('ERROR', `Failed to read ${envName}: ${sanitizeError(error)}`)
            process.exit(1)
        }
    }
    const { cert, key } = await Promise.allKeyed({
        cert: readTlsFile('DOC_TLS_CERT_FILE', certFile),
        key: readTlsFile('DOC_TLS_KEY_FILE', keyFile),
    })
    tls = { cert, key }
}

let server: ReturnType<typeof Bun.serve>
try {
    server = Bun.serve({
        port: PORT,
        ...(tls ? { tls, http2: true } : {}),
        fetch(req) {
            const startedAt = performance.now()
            const { pathname } = new URL(req.url)
            const logPath = safePath(pathname)
            let status = 500
            let errorText: string | undefined

            try {
                const hit = lookup(decodeURIComponent(pathname))

                if (hit?.redirect) {
                    status = 308
                    return new Response(null, {
                        status,
                        headers: { Location: hit.redirect },
                    })
                }

                const path = hit?.path ?? notFound
                status = hit ? 200 : 404
                // `wget --spider` in the Docker healthcheck sends HEAD, which must not
                // carry a body.
                const body = req.method === 'HEAD' ? null : Bun.file(path)

                return new Response(body, {
                    status,
                    headers: { 'Cache-Control': cacheControl(path) },
                })
            } catch (error) {
                errorText = sanitizeError(error)
                status = 500
                const body =
                    req.method === 'HEAD' ? null : 'Internal Server Error'
                return new Response(body, {
                    status,
                    headers: { 'Cache-Control': 'no-store' },
                })
            } finally {
                if (!(status < 400 && isStaticAsset(pathname))) {
                    const durationMs = (performance.now() - startedAt).toFixed(
                        1
                    )
                    const level =
                        status >= 500
                            ? 'ERROR'
                            : status >= 400
                              ? 'WARN'
                              : 'INFO'
                    const errorSuffix =
                        status >= 500 && errorText ? ` error=${errorText}` : ''
                    log(
                        level,
                        `${req.method} ${logPath} ${status} ${durationMs}ms${errorSuffix}`
                    )
                }
            }
        },
    })
} catch (error) {
    log(
        'ERROR',
        `Failed to start server on port ${PORT}: ${sanitizeError(error)}`
    )
    process.exit(1)
}

let shuttingDown = false

async function shutdown(signal: string): Promise<void> {
    if (shuttingDown) return
    shuttingDown = true
    log('INFO', `Received ${signal}, shutting down`)

    let timeout: ReturnType<typeof setTimeout> | undefined
    try {
        const stopped = await Promise.race([
            server.stop().then(() => true),
            new Promise<false>((resolveTimeout) => {
                timeout = setTimeout(() => {
                    resolveTimeout(false)
                }, SHUTDOWN_TIMEOUT_MS)
            }),
        ])
        if (timeout !== undefined) clearTimeout(timeout)
        if (!stopped) {
            log(
                'WARN',
                `Shutdown timed out after ${SHUTDOWN_TIMEOUT_MS}ms, forcing exit`
            )
        } else {
            log('INFO', 'Server stopped')
        }
        process.exit(0)
    } catch (error) {
        if (timeout !== undefined) clearTimeout(timeout)
        log('ERROR', `Shutdown failed: ${sanitizeError(error)}`)
        process.exit(1)
    }
}

process.on('SIGTERM', () => {
    void shutdown('SIGTERM')
})
process.on('SIGINT', () => {
    void shutdown('SIGINT')
})

const scheme = tls ? 'https' : 'http'
const httpVersion = tls ? ' (HTTP/2)' : ''
log('INFO', `Serving ${OUT_DIR} on ${scheme}://localhost:${PORT}${httpVersion}`)
