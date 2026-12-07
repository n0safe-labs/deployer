import { fileURLToPath, URL } from 'node:url'

import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

const root = fileURLToPath(new URL('.', import.meta.url))
const uiVersion = process.env.SETUP_UI_VERSION ?? 'dev'
const protocolVersion = Number(process.env.SETUP_PROTOCOL_VERSION ?? 1)
const releaseCommit = process.env.SETUP_RELEASE_COMMIT ?? ''
const outDir = process.env.SETUP_UI_OUT_DIR ?? 'dist'

function bytesOf(source: string | Uint8Array): Uint8Array {
    return typeof source === 'string'
        ? new TextEncoder().encode(source)
        : source
}

async function sha256(source: string | Uint8Array): Promise<string> {
    const bytes = bytesOf(source)
    const data = new Uint8Array(bytes.byteLength)
    data.set(bytes)
    const digest = await crypto.subtle.digest('SHA-256', data)
    return [...new Uint8Array(digest)]
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('')
}

/**
 * The artifact manifest is the version record the host/release tooling can
 * verify. `setup-runtime.json` is host-provided and deliberately excluded from
 * the hashes, as §3.5 of the hosted-UI design requires.
 *
 * It runs at build time; the artifact itself imports no Node built-ins.
 */
function setupManifest(): Plugin {
    return {
        name: 'setup-ui-manifest',
        apply: 'build',
        async generateBundle(_options, bundle) {
            const files = Object.keys(bundle)
                .filter(
                    (file) =>
                        !file.endsWith('.map') && !file.startsWith('.vite/')
                )
                .sort()
            const entries = await Promise.all(
                files.map(async (file) => {
                    const output = bundle[file]
                    if (output === undefined) return null
                    const source =
                        output.type === 'chunk' ? output.code : output.source
                    return {
                        path: file,
                        size: bytesOf(source).byteLength,
                        sha256: await sha256(source),
                    }
                })
            )
            const manifest = {
                uiVersion,
                protocolVersion,
                commit: releaseCommit,
                entry: 'index.html',
                files: entries.filter((entry) => entry !== null),
            }
            this.emitFile({
                type: 'asset',
                fileName: 'manifest.json',
                source: `${JSON.stringify(manifest, null, 4)}\n`,
            })
        },
    }
}

/**
 * The setup artifact is a static bundle. The host supplies `setup-runtime.json`
 * next to `index.html`; the bytes below are immutable.
 *
 * `base: './'` is load-bearing: the same `index.html` is served at
 * `/v34-1/` hosted and `/ui/v34-1/` locally, and every asset must resolve
 * relative to it.
 */
export default defineConfig({
    root,
    base: './',
    plugins: [react(), tailwindcss(), setupManifest()],
    resolve: {
        alias: {
            '@': fileURLToPath(new URL('./src', import.meta.url)),
        },
        // Duplicate React/oRPC instances break hooks and typed clients when a
        // workspace package carries its own nested copy.
        dedupe: ['react', 'react-dom', '@orpc/client', '@orpc/contract'],
    },
    optimizeDeps: {
        // `@deployer/ui/dashboard` is TypeScript source (package.json exports
        // `./dashboard` to src); Vite must transpile it, not pre-bundle it.
        exclude: ['@deployer/ui'],
    },
    define: {
        __SETUP_UI_VERSION__: JSON.stringify(uiVersion),
        __SETUP_PROTOCOL_VERSION__: JSON.stringify(protocolVersion),
        __SETUP_RELEASE_COMMIT__: JSON.stringify(releaseCommit),
    },
    server: {
        host: '127.0.0.1',
        port: 5180,
        strictPort: true,
    },
    build: {
        outDir,
        emptyOutDir: true,
        target: 'es2022',
        sourcemap: false,
        manifest: true,
        assetsDir: 'assets',
        rollupOptions: {
            output: {
                entryFileNames: 'assets/[name]-[hash].js',
                chunkFileNames: 'assets/[name]-[hash].js',
                assetFileNames: 'assets/[name]-[hash][extname]',
            },
        },
    },
})
