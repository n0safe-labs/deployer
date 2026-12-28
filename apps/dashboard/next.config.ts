import { $ } from 'bun'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

import type { NextConfig } from 'next'

/**
 * The dashboard talks to the same API as `apps/web`: `API_URL` is the private
 * endpoint used by server rendering, `NEXT_PUBLIC_API_URL` the one the browser
 * calls. Both are required, and neither has a fallback — a dashboard pointed at
 * the wrong API is worse than one that refuses to start.
 */
const apiUrl = process.env.API_URL
if (!apiUrl) throw new Error('API_URL is not defined')
let parsedApiUrl: URL | undefined
try {
    parsedApiUrl = new URL(apiUrl)
} catch {
    parsedApiUrl = undefined
}
if (parsedApiUrl === undefined) throw new Error('API_URL is not a valid URL')

/**
 * `bunfig.toml` sets `install.globalStore = true`, so packages resolve through
 * symlinks into Bun's global store, outside the monorepo. Turbopack refuses
 * paths outside its root, so the store is declared as an additional root
 * (Next 16.4+). Missing or failed lookups are harmless.
 */
async function getBunStoreRoots(): Promise<
    Record<string, { path: string; ignoreIfMissing: boolean }> | undefined
> {
    try {
        const cacheDir = (await $`bun pm cache`.text()).trim()
        if (!cacheDir) return undefined
        return {
            bunStore: {
                path: path.join(cacheDir, 'links'),
                ignoreIfMissing: true,
            },
        }
    } catch {
        return undefined
    }
}

/**
 * The hostnames the ingress publishes for this console, read from the generated routes.
 *
 * Dev's HMR check refuses a cross-origin resource unless its host is in
 * `allowedDevOrigins`. That list cannot name a deployment's domains in the repo: the
 * console can be served on any lane/domain. The platform already writes the exact
 * `Host(...)` rules into the shared ingress config, so in a compose stack the list is
 * derived from there; a deployment that publishes the ingress itself falls back to the
 * explicit `NEXT_ALLOWED_DEV_ORIGINS`.
 */
function ingressHostnames(): string[] {
    const dir = process.env.TRAEFIK_CONFIG_BASE_PATH ?? '/app/traefik-configs'
    const hosts = new Set<string>()
    for (const file of [
        'dynamic-lanes.yml',
        'dynamic-web.yml',
        'dynamic-api.yml',
    ]) {
        const path_ = path.join(dir, file)
        if (!existsSync(path_)) continue
        const text = readFileSync(path_, 'utf8')
        for (const match of text.matchAll(/Host\(`([^`]+)`\)/g)) {
            const host = match[1]?.trim().toLowerCase()
            if (host !== undefined && host !== '') hosts.add(host)
        }
    }
    return [...hosts]
}

function allowedDevOrigins(): string[] | undefined {
    const configured =
        process.env.NEXT_ALLOWED_DEV_ORIGINS?.split(',')
            .map((origin) => origin.trim())
            .filter(Boolean) ?? []
    const all = [...new Set([...configured, ...ingressHostnames()])]
    return all.length > 0 ? all : undefined
}

/**
 * An async function, not a top-level `await`: Next compiles this file as CommonJS, which cannot
 * parse a top-level await (the old app's config is shaped the same way for the same reason).
 */
export default async function config(): Promise<NextConfig> {
    const bunStoreRoots = await getBunStoreRoots()

    return {
        typedRoutes: true,
        reactStrictMode: true,
        output: 'standalone',
        outputFileTracingRoot: path.join(__dirname, '../..'),
        // Docker image builds skip Next's in-build tsc pass: the repo's `check`
        // gate type-checks the dashboard, and the Next build's memory peak
        // otherwise OOMs small build VMs. Host builds still type-check.
        typescript: {
            // The production image builds in /app; skip the redundant tsc pass
            // there (the repo `check` gate type-checks) to fit small build VMs.
            ignoreBuildErrors: process.cwd().startsWith('/app/'),
        },
        /**
         * SSE must arrive per event. Next's compressor buffers `text/event-stream`
         * (the browser receives a `content-encoding: gzip` body that only flushes
         * when the stream ends — a live log that never moves), so it is off for
         * this app. The API is the one that compresses its JSON; Traefik compresses
         * the console's static assets.
         */
        compress: false,
        // Same compiler setup as apps/web: the RUST compiler does the work, so Next never needs
        // `babel-plugin-react-compiler` (enabling `reactCompiler` alone makes Next look for it).
        reactCompiler: process.env.NEXT_WEBPACK !== '1',
        allowedDevOrigins: allowedDevOrigins(),
        // Workspace packages ship TypeScript sources through their `exports`.
        transpilePackages: ['@deployer/bff-contracts', '@deployer/ui'],
        experimental:
            process.env.NEXT_WEBPACK === '1'
                ? {}
                : {
                      turbopackRustReactCompiler: true,
                      turbopackFileSystemCacheForDev: true,
                      // Never reuse a build cache from a failed run: Turbopack can panic on
                      // a partially written CSS graph. CI builds each app from clean output.
                      turbopackFileSystemCacheForBuild: false,
                      ...(bunStoreRoots === undefined
                          ? {}
                          : { turbopackAdditionalRoots: bunStoreRoots }),
                  },
        turbopack: {
            root: path.join(__dirname, '../..'),
        },
        // `/api/*` is handled by the catch-all Route Handler
        // (`src/app/api/[...path]/route.ts`), which owns the timeout, correlation id and
        // structured JSON error contract. Do not add an `/api/:path*` rewrite here: Next's
        // rewrite proxy would bypass the handler and its error contract.
        async headers() {
            return [
                {
                    source: '/:path*',
                    headers: [
                        { key: 'X-Content-Type-Options', value: 'nosniff' },
                        {
                            key: 'Referrer-Policy',
                            value: 'strict-origin-when-cross-origin',
                        },
                        { key: 'X-Frame-Options', value: 'DENY' },
                        {
                            key: 'Permissions-Policy',
                            value: 'camera=(), microphone=(), geolocation=(), payment=()',
                        },
                    ],
                },
            ]
        },
    }
}
