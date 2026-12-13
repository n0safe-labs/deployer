#!/usr/bin/env -S bun

import { existsSync } from 'fs'
import { createRequire } from 'module'
import { dirname, join } from 'path'
import { spawnSync } from 'child_process'

// The CLI is resolved through node_modules when the org packages are vendored
// (monorepo product sync links them there); standalone checkouts fall back to
// the vendored copy at `<repo>/vendor/tooling/bin-declarative-routing`. The
// generated `route.info.ts` files are committed, and where the CLI is absent
// (standalone CI: the published tarball is not fetchable by every token)
// `dr:build` is a no-op over the committed `src/routes/index.ts`.
function resolveCliPkgDir(): string {
    try {
        return dirname(
            createRequire(join(process.cwd(), 'package.json')).resolve(
                '@n0safe-labs/cli-declarative-routing/package.json'
            )
        )
    } catch {
        return join(
            process.cwd(),
            '../../vendor/tooling/bin-declarative-routing'
        )
    }
}

const LOCAL_CLI_PKG_DIR = resolveCliPkgDir()
const LOCAL_CLI_DIST_ENTRY = join(LOCAL_CLI_PKG_DIR, 'dist/index.js')

function run(): void {
    const args = process.argv.slice(2)

    if (args.length === 0) {
        console.error(
            '❌ Missing declarative-routing command arguments (e.g. build, build --watch)'
        )
        process.exit(1)
    }

    if (!existsSync(LOCAL_CLI_PKG_DIR)) {
        console.warn(
            '⚠️  declarative-routing CLI not found (no node_modules link, no vendor copy); using the committed src/routes/index.ts'
        )
        return
    }

    if (!existsSync(LOCAL_CLI_DIST_ENTRY)) {
        console.log(
            '⚠️  Local declarative-routing dist missing, building local package...'
        )

        const buildResult = spawnSync(
            'bun',
            ['run', '--cwd', LOCAL_CLI_PKG_DIR, 'build'],
            {
                stdio: 'inherit',
                env: process.env,
            }
        )

        if (buildResult.status !== 0) {
            console.error(
                '❌ Failed to build local declarative-routing package'
            )
            process.exit(buildResult.status ?? 1)
        }
    }

    if (!existsSync(LOCAL_CLI_DIST_ENTRY)) {
        console.error(
            '❌ Local declarative-routing dist/index.js not found after build'
        )
        console.error(`   Expected at: ${LOCAL_CLI_DIST_ENTRY}`)
        process.exit(1)
    }

    const result = spawnSync('bun', ['--bun', LOCAL_CLI_DIST_ENTRY, ...args], {
        stdio: 'inherit',
        env: process.env,
    })

    if (result.status !== 0) {
        process.exit(result.status ?? 1)
    }
}

run()
