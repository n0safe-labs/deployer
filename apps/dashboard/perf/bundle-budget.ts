import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

/**
 * Bundle-size budgets for the dashboard.
 *
 * Next 16's App Router build does not list route chunks in `build-manifest.json` (that
 * file only carries shared boot chunks). The complete client graph for a route is in
 * `.next/server/app/<route>/page_client-reference-manifest.js`: its `entryJSFiles` map
 * names every chunk a module entry needs, including the shared layout. We union those
 * sets per route, gzip each unique chunk once, and compare the sum with `budgets.json`.
 *
 * Gzip-per-chunk is deliberately approximate (one header per file), and it is stable:
 * the gate is a ratchet against regressions, not a byte-for-byte transfer prediction.
 */

export type RouteBudgets = Record<string, number>

export interface BudgetFile {
    routes: RouteBudgets
    vitals: {
        LCP: number
        CLS: number
        INP: number
        FCP: number
        TTFB: number
    }
}

export interface RouteSize {
    route: string
    gzippedBytes: number
    chunks: number
}

export interface RouteBudgetRow extends RouteSize {
    budgetBytes: number
    overBudget: boolean
    headroomBytes: number
}

export interface ClientManifest {
    entryJSFiles?: Record<string, string[]>
}

/**
 * The path Next writes a route's client-reference manifest to, given the app-path key
 * (`/(app)/services/page`). `page_client-reference-manifest.js` sits beside `page.js`,
 * one directory above the segment's `page/` folder.
 */
export function clientManifestPath(
    buildDir: string,
    appPathKey: string
): string {
    const segment = appPathKey.endsWith('/page')
        ? appPathKey.slice(0, -'/page'.length)
        : appPathKey
    return join(
        buildDir,
        'server',
        'app',
        segment,
        'page_client-reference-manifest.js'
    )
}

/**
 * The manifest file is a JS assignment (`globalThis.__RSC_MANIFEST = ... {};`). The value
 * is plain JSON; this keeps the script independent of Next's internal module shape.
 */
export function parseClientManifest(source: string): ClientManifest {
    const match = /=\s*(\{[\s\S]*\});?\s*$/.exec(source)
    if (match === null) {
        throw new Error('client-reference manifest has no object assignment')
    }
    return JSON.parse(match[1] ?? '{}') as ClientManifest
}

/** Every unique chunk a route needs, relative to `.next`. */
export function routeChunks(manifest: ClientManifest): string[] {
    const files = new Set<string>()
    for (const chunks of Object.values(manifest.entryJSFiles ?? {})) {
        for (const chunk of chunks) files.add(chunk.replace(/^\//, ''))
    }
    return [...files].sort()
}

/** Build the reverse map Next uses: route URL -> app path key. */
export function routesByUrl(buildDir: string): Map<string, string> {
    const source = readFileSync(
        join(buildDir, 'app-path-routes-manifest.json'),
        'utf8'
    )
    const parsed = JSON.parse(source) as Record<string, string>
    return new Map(Object.entries(parsed).map(([key, url]) => [url, key]))
}

export interface MeasureOptions {
    /** Reuse one gzip cache across routes: shared chunks are compressed once. */
    cache?: Map<string, number>
}

/**
 * Measure the gzipped client bytes of one route. Throws when the build or the route is
 * missing: a budget that silently measures zero would always pass.
 */
export function measureRoute(
    buildDir: string,
    route: string,
    appPathKey: string,
    options: MeasureOptions = {}
): RouteSize {
    const manifestPath = clientManifestPath(buildDir, appPathKey)
    if (!existsSync(manifestPath)) {
        throw new Error(
            `no client manifest for ${route} (expected ${manifestPath}); build the dashboard first`
        )
    }
    const manifest = parseClientManifest(readFileSync(manifestPath, 'utf8'))
    const chunks = routeChunks(manifest)
    const cache = options.cache ?? new Map<string, number>()
    let total = 0
    for (const chunk of chunks) {
        let size = cache.get(chunk)
        if (size === undefined) {
            const file = join(buildDir, chunk)
            if (!existsSync(file)) {
                throw new Error(
                    `chunk ${chunk} is missing from ${buildDir}; the build is incomplete`
                )
            }
            size = gzipSync(readFileSync(file), { level: 9 }).byteLength
            cache.set(chunk, size)
        }
        total += size
    }
    return { route, gzippedBytes: total, chunks: chunks.length }
}

/** Compare measured routes with the budget table. Missing measurements are a failure. */
export function evaluateBudgets(
    sizes: readonly RouteSize[],
    budgets: RouteBudgets
): RouteBudgetRow[] {
    const measured = new Map(sizes.map((size) => [size.route, size]))
    return Object.entries(budgets)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([route, kb]) => {
            const size = measured.get(route)
            if (size === undefined) {
                throw new Error(`no measurement for budgeted route ${route}`)
            }
            const budgetBytes = kb * 1024
            return {
                ...size,
                budgetBytes,
                overBudget: size.gzippedBytes > budgetBytes,
                headroomBytes: budgetBytes - size.gzippedBytes,
            }
        })
}

/** Human-readable KiB, with one decimal; budgets are authored in KiB. */
export function formatKiB(bytes: number): string {
    return `${(bytes / 1024).toFixed(1)} KiB`
}
