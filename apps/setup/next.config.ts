import { $ } from 'bun'
import path from 'node:path'

import type { NextConfig } from 'next'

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

function allowedDevOrigins(): string[] | undefined {
    const list = process.env.NEXT_ALLOWED_DEV_ORIGINS?.split(',')
        .map((origin) => origin.trim())
        .filter(Boolean)
    return list !== undefined && list.length > 0 ? list : undefined
}

/**
 * An async function, not a top-level `await`: Next compiles this file as CommonJS, which cannot
 * parse a top-level await (the dashboard's config is shaped the same way for the same reason).
 *
 * There is NO `rewrites()` here, on purpose. `/setup/*` and `/api/auth/*` are Route Handlers
 * (`src/app/setup/[[...path]]/route.ts`, `src/app/api/auth/[...path]/route.ts`): a rewrite
 * cannot answer 503 when the upstream is down, cannot inject the claim header, and cannot mark
 * the run complete. The environment is validated in `src/instrumentation.ts`, not here, so
 * `next build` does not need the runtime URLs.
 */
export default async function config(): Promise<NextConfig> {
    const bunStoreRoots = await getBunStoreRoots()

    return {
        reactStrictMode: true,
        output: 'standalone',
        outputFileTracingRoot: path.join(__dirname, '../..'),
        // Same compiler setup as the dashboard: the RUST compiler does the work, so Next never
        // needs `babel-plugin-react-compiler` (enabling `reactCompiler` alone makes Next look
        // for it).
        reactCompiler: true,
        allowedDevOrigins: allowedDevOrigins(),
        // The setup stream is server-sent events behind a Route Handler. Next's gzip middleware
        // would buffer it; Traefik compresses at the edge if it wants to.
        compress: false,
        // Compose/wizard poll /setup/health by design; forward logs gate transitions instead.
        logging: {
            incomingRequests: {
                ignore: [/^\/setup\/health(?:\?|$)/],
            },
        },
        // Workspace packages ship TypeScript sources through their `exports`.
        transpilePackages: ['@deployer/bff-contracts', '@deployer/ui'],
        experimental: {
            turbopackRustReactCompiler: true,
            turbopackFileSystemCacheForDev: true,
            // Never reuse a build cache from a failed run: Turbopack can panic on
            // a partially written CSS graph. CI builds each app from clean output.
            turbopackFileSystemCacheForBuild: false,
            ...(bunStoreRoots === undefined
                ? {}
                : { turbopackAdditionalRoots: bunStoreRoots }),
        },
        // DL-081: dependency output publishes under the workspace root, so Turbopack warns on
        // frequent file updates. R0.2 gating should remove that after stable startup; repeated
        // settle warnings are builder churn. No subdirectory watch-exclude; cache stays on.
        turbopack: {
            root: path.join(__dirname, '../..'),
        },
        async headers() {
            return [
                {
                    source: '/:path*',
                    headers: [
                        { key: 'X-Content-Type-Options', value: 'nosniff' },
                        // Stricter than the dashboard: this page is reached through a claim link,
                        // and no other site has any business learning where it lives.
                        { key: 'Referrer-Policy', value: 'no-referrer' },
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
