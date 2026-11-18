import { spawn } from 'node:child_process'
import { accessSync, constants, existsSync } from 'node:fs'
import path from 'node:path'

import { Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import { RuntimeInvalid } from '../../../../core/runtime.errors'

/**
 * An external builder CLI (nixpacks, railpack, `pack`) that turns a source tree
 * into an image without this platform reimplementing language detection.
 *
 * ── WHY A CLI AND NOT A DOCKERFILE TEMPLATE ────────────────────────────────
 * The old "builder" wrote `FROM alpine:3.20` and ran the operator's command.
 * That is not nixpacks: it has no language detection, no build plan, no cache
 * and no version pinning, and it looked healthy while running the wrong thing.
 * The tools here genuinely do the detection; the cost is that they must be
 * installed on the node, which `isAvailable()` reports honestly.
 */
export type Toolchain = {
    readonly binary: string
    /** Overrides the binary name/location without a PATH edit. */
    readonly envVar: string
    /** What to tell the operator when the binary is missing. */
    readonly installHint: string
    readonly buildArgs: (input: {
        readonly buildContextPath: string
        readonly imageTag: string
    }) => string[]
}

export const NIXPACKS: Toolchain = {
    binary: 'nixpacks',
    envVar: 'DEPLOYER_NIXPACKS_BIN',
    installHint:
        'install nixpacks (https://nixpacks.com) or set DEPLOYER_NIXPACKS_BIN to its path',
    buildArgs: ({ buildContextPath, imageTag }) => [
        'build',
        buildContextPath,
        '--name',
        imageTag,
    ],
}

export const RAILPACK: Toolchain = {
    binary: 'railpack',
    envVar: 'DEPLOYER_RAILPACK_BIN',
    installHint:
        'install railpack (https://railpack.com) or set DEPLOYER_RAILPACK_BIN to its path',
    buildArgs: ({ buildContextPath, imageTag }) => [
        'build',
        buildContextPath,
        '--name',
        imageTag,
    ],
}

/** Cloud Native Buildpacks: `pack build <image> --path <dir>`. */
export const PACK: Toolchain = {
    binary: 'pack',
    envVar: 'DEPLOYER_PACK_BIN',
    installHint:
        'install the CNB `pack` CLI (https://buildpacks.io) or set DEPLOYER_PACK_BIN to its path',
    buildArgs: ({ buildContextPath, imageTag }) => [
        'build',
        imageTag,
        '--path',
        buildContextPath,
    ],
}

/**
 * Where the toolchain is, or null when this node cannot run it.
 *
 * Synchronous on purpose: `isAvailable()` is consulted while rendering the
 * builder catalog and on the trigger path, so the probe must not await.
 */
export function findToolchain(
    toolchain: Toolchain,
    env: NodeJS.ProcessEnv = process.env
): string | null {
    const override = env[toolchain.envVar]?.trim()
    if (override) {
        return isExecutable(override) ? override : null
    }
    return findOnPath(toolchain.binary, env.PATH)
}

function isExecutable(file: string): boolean {
    try {
        accessSync(file, constants.X_OK)
        return true
    } catch {
        return false
    }
}

function findOnPath(
    binary: string,
    searchPath: string | undefined
): string | null {
    if (searchPath === undefined) {
        return null
    }
    for (const directory of searchPath.split(path.delimiter)) {
        if (!directory) {
            continue
        }
        const candidate = path.join(directory, binary)
        if (existsSync(candidate) && isExecutable(candidate)) {
            return candidate
        }
    }
    return null
}

/** The last lines of stderr are the useful part of a CLI failure; a full log can be megabytes. */
const STDERR_TAIL_CHARS = 2_000

/**
 * Runs the toolchain with an argv (never a shell string), streaming its output
 * as build lines. A non-zero exit becomes a `RuntimeInvalid` naming the tool and
 * the tail of its stderr — never a generic "build failed".
 */
export function runToolchain(input: {
    readonly toolchain: Toolchain
    readonly binary: string
    readonly args: readonly string[]
    readonly onProgressLine?: ((line: string) => void) | undefined
}): Effect.Effect<void, RuntimeInvalid> {
    return fromAbortable(
        (signal) =>
            new Promise<void>((resolve, reject) => {
                const child = spawn(input.binary, [...input.args], {
                    stdio: ['ignore', 'pipe', 'pipe'],
                    signal,
                })
                let stderr = ''
                const forward = (chunk: Buffer) => {
                    for (const line of chunk.toString('utf8').split('\n')) {
                        const trimmed = line.trimEnd()
                        if (trimmed.length > 0) {
                            input.onProgressLine?.(trimmed)
                        }
                    }
                }
                child.stdout.on('data', forward)
                child.stderr.on('data', (chunk: Buffer) => {
                    stderr = (stderr + chunk.toString('utf8')).slice(
                        -STDERR_TAIL_CHARS
                    )
                    forward(chunk)
                })
                child.on('error', reject)
                child.on('close', (code, closeSignal) => {
                    if (code === 0) {
                        resolve()
                        return
                    }
                    reject(
                        new Error(
                            closeSignal
                                ? `killed by ${closeSignal}`
                                : `exited with code ${String(code)}: ${stderr.trim() || '(no stderr)'}`
                        )
                    )
                })
            }),
        (cause) =>
            new RuntimeInvalid({
                reason: `${input.toolchain.binary} build failed: ${
                    cause instanceof Error ? cause.message : String(cause)
                }`,
            })
    )
}
