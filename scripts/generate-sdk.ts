#!/usr/bin/env bun
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Root wrapper for the SDK generator CLI in packages/sdk.
 * All arguments pass through (`--from`, `--check`, `--allow-refusals`).
 */
const here = dirname(fileURLToPath(import.meta.url))
const cli = join(here, '..', 'packages', 'sdk', 'scripts', 'generate-sdk.ts')

const result = spawnSync('bun', ['--bun', cli, ...process.argv.slice(2)], {
    stdio: 'inherit',
})
process.exitCode = result.status ?? 1
