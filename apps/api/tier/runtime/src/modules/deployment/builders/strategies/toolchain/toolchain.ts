import { spawn } from 'node:child_process'
import { accessSync, constants, existsSync } from 'node:fs'
import path from 'node:path'

import { Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import { buildLogSecretGuard } from '@deployer/shared/core/modules/secrets/scan'

import { redactSecrets } from '../../build-output/build-output.log'
import {
    BuilderToolFailed,
    isBuilderToolFailed,
} from '../../builder-tool-failed.error'
import {
    builderUnavailable,
    isBuilderUnavailable,
    type BuilderUnavailable,
} from '../../builder-unavailable.error'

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
 *
 * ── WHAT EACH TOOLCHAIN CAN BE ASKED FOR ───────────────────────────────────
 * Every input is optional and every mapping below is a flag the real tool
 *documents (nixpacks/railpack/pack CLI references):
 *
 *   platform   `--platform <os/arch>`       nixpacks, railpack and pack all have it
 *   buildEnv   `--env KEY=VALUE`            all three (build args reach the tool as
 *                                           build-time env, never as secrets)
 *   cacheFrom  nixpacks `--cache-from <image>`, railpack `--cache-from <buildx>`
 *   cacheTo    nixpacks `--inline-cache`, railpack `--cache-to <buildx>`
 *
 * `pack` gets neither cache flag: its `--cache-image` REQUIRES `--publish`,
 * which would make `pack` push the image itself instead of letting the
 * publisher tag/push/inspect it. A cache the tool cannot honour is refused by
 * the strategy with a typed reason (`toolchainCacheRefusal`), never dropped.
 * BuildKit secrets are refused the same way on every toolchain: there is no
 * secret-mount mechanism to hand them to, and argv/env would leak them.
 */
export type ToolchainBuildInput = {
    readonly buildContextPath: string
    readonly imageTag: string
    /** Target platform (`linux/arm64`, optional `/variant`); validated by the caller. */
    readonly platform?: string | undefined
    /** Build-time variables, passed as the tool's build env (`KEY=VALUE`). */
    readonly buildEnv?: Readonly<Record<string, string>> | undefined
    /** Cache sources: plain image refs and/or BuildKit `type=registry,ref=…` descriptors. */
    readonly cacheFrom?: readonly string[] | undefined
    /** Cache exporters: BuildKit descriptors, or a request to inline the cache. */
    readonly cacheTo?: readonly string[] | undefined
}

export type ToolchainCacheFromStyle =
    'image-refs' | 'buildx-descriptors' | 'unsupported'
export type ToolchainCacheToStyle =
    'inline-cache' | 'buildx-descriptors' | 'unsupported'

export type Toolchain = {
    readonly binary: string
    /** Overrides the binary name/location without a PATH edit. */
    readonly envVar: string
    /** What to tell the operator when the binary is missing. */
    readonly installHint: string
    readonly buildArgs: (input: ToolchainBuildInput) => string[]
    /** How this tool accepts cache sources; absent means 'unsupported'. */
    readonly cacheFromStyle?: ToolchainCacheFromStyle | undefined
    /** How this tool accepts cache exporters; absent means 'unsupported'. */
    readonly cacheToStyle?: ToolchainCacheToStyle | undefined
}

/** `--env KEY=VALUE` pairs, in the caller's key order (the service normalises the keys). */
function envArgs(
    buildEnv: Readonly<Record<string, string>> | undefined
): string[] {
    return Object.entries(buildEnv ?? {}).flatMap(([key, value]) => [
        '--env',
        `${key}=${value}`,
    ])
}

function platformArgs(platform: string | undefined): string[] {
    return platform === undefined || platform === ''
        ? []
        : ['--platform', platform]
}

/** The image ref inside a BuildKit descriptor (`type=registry,ref=<image>,mode=max`), else itself. */
export function cacheImageRefOf(descriptor: string): string {
    const match = /(?:^|,)ref=([^,]+)/.exec(descriptor)
    return match?.[1] ?? descriptor
}

export const NIXPACKS: Toolchain = {
    binary: 'nixpacks',
    envVar: 'DEPLOYER_NIXPACKS_BIN',
    installHint:
        'install nixpacks (https://nixpacks.com) or set DEPLOYER_NIXPACKS_BIN to its path',
    cacheFromStyle: 'image-refs',
    cacheToStyle: 'inline-cache',
    buildArgs: ({
        buildContextPath,
        imageTag,
        platform,
        buildEnv,
        cacheFrom,
        cacheTo,
    }) => [
        'build',
        buildContextPath,
        '--name',
        imageTag,
        ...platformArgs(platform),
        ...envArgs(buildEnv),
        ...(cacheFrom ?? []).flatMap((ref) => [
            '--cache-from',
            cacheImageRefOf(ref),
        ]),
        // nixpacks exports its cache by inlining it into the output image; the
        // publisher pushes that image, so the cache travels with it.
        ...(cacheTo !== undefined && cacheTo.length > 0
            ? ['--inline-cache']
            : []),
    ],
}

export const RAILPACK: Toolchain = {
    binary: 'railpack',
    envVar: 'DEPLOYER_RAILPACK_BIN',
    installHint:
        'install railpack (https://railpack.com) or set DEPLOYER_RAILPACK_BIN to its path',
    cacheFromStyle: 'buildx-descriptors',
    cacheToStyle: 'buildx-descriptors',
    buildArgs: ({
        buildContextPath,
        imageTag,
        platform,
        buildEnv,
        cacheFrom,
        cacheTo,
    }) => [
        'build',
        buildContextPath,
        '--name',
        imageTag,
        ...platformArgs(platform),
        ...envArgs(buildEnv),
        ...(cacheFrom ?? []).flatMap((ref) => ['--cache-from', ref]),
        ...(cacheTo ?? []).flatMap((ref) => ['--cache-to', ref]),
    ],
}

/** Cloud Native Buildpacks: `pack build <image> --path <dir>`. */
export const PACK: Toolchain = {
    binary: 'pack',
    envVar: 'DEPLOYER_PACK_BIN',
    installHint:
        'install the CNB `pack` CLI (https://buildpacks.io) or set DEPLOYER_PACK_BIN to its path',
    cacheFromStyle: 'unsupported',
    cacheToStyle: 'unsupported',
    buildArgs: ({ buildContextPath, imageTag, platform, buildEnv }) => [
        'build',
        imageTag,
        '--path',
        buildContextPath,
        ...platformArgs(platform),
        ...envArgs(buildEnv),
    ],
}

/**
 * The typed refusal for a cache request this toolchain cannot honour, or null
 * when every requested cache direction maps to a real flag. The strategy
 * surfaces this verbatim: silently dropping a cache would still succeed, but
 * would lie about where the layers came from (and, for a shared registry
 * cache, about tenancy isolation).
 */
export function toolchainCacheRefusal(
    toolchain: Toolchain,
    cache: {
        readonly cacheFrom?: readonly string[] | undefined
        readonly cacheTo?: readonly string[] | undefined
    }
): string | null {
    if (
        (cache.cacheFrom?.length ?? 0) > 0 &&
        (toolchain.cacheFromStyle ?? 'unsupported') === 'unsupported'
    ) {
        return `builder '${toolchain.binary}' cannot import a cache from ${(cache.cacheFrom ?? []).join(', ')}: its CLI has no cache-import flag that works without publishing the image itself (--cache-image requires --publish); use the dockerfile builder for a registry-fed cache, or drop the cache request`
    }
    if (
        (cache.cacheTo?.length ?? 0) > 0 &&
        (toolchain.cacheToStyle ?? 'unsupported') === 'unsupported'
    ) {
        return `builder '${toolchain.binary}' cannot export a build cache to ${(cache.cacheTo ?? []).join(', ')}: its CLI has no cache-export flag that works without publishing the image itself (--cache-image requires --publish); use the dockerfile builder for a registry-backed cache, or drop the cache request`
    }
    return null
}

// ─── Platform ────────────────────────────────────────────────────────────────

const BUILD_PLATFORM =
    /^[a-z0-9]+(?:_[a-z0-9]+)?\/[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)?$/

/** The normalised `os/arch[/variant]` platform, or null when the value is not one. */
export function normalizeBuildPlatform(value: string): string | null {
    const trimmed = value.trim().toLowerCase()
    return BUILD_PLATFORM.test(trimmed) ? trimmed : null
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

/** The executable named `binary` on the environment's PATH, or null. */
export function findExecutableOnPath(
    binary: string,
    env: NodeJS.ProcessEnv = process.env
): string | null {
    return findOnPath(binary, env.PATH)
}

/** The executable named `binary` on `searchPath`, or null. Exported for the compose strategy. */
export function findOnPath(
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

// ─── Running the tool ────────────────────────────────────────────────────────

/** Bounded failure tail: the last lines, and never more than this many characters. */
export const TOOLCHAIN_LOG_TAIL_LINES = 40
export const TOOLCHAIN_LOG_TAIL_CHARS = 2_000
const MAX_FORWARDED_LINE_CHARS = 16_384
const MAX_PARTIAL_LINE_CHARS = 64 * 1024

export type ToolchainRunFailure = BuilderUnavailable | BuilderToolFailed

/**
 * Runs the toolchain with an argv (never a shell string), streaming its output
 * as build lines. Output is LINE-buffered across chunks (a secret split over
 * two chunks must not slip past redaction in halves), every forwarded line is
 * passed through the known-secret redaction and the credential-shape guard,
 * and a failure tail is bounded in both lines and characters.
 *
 * Failures are typed, never synthetic successes:
 * - the binary vanished or is not executable → `BuilderUnavailable`
 *   (`code: 'builder_unavailable'`, install hint attached);
 * - a non-zero exit or a kill → `BuilderToolFailed` with the real exit code
 *   (or signal), stage `'build'`, and the bounded redacted `logTail`.
 */
export function runToolchain(input: {
    readonly toolchain: Toolchain
    readonly binary: string
    readonly args: readonly string[]
    /** The builder kind (`nixpacks`…), for the typed errors; defaults to the binary name. */
    readonly builderType?: string | undefined
    readonly onProgressLine?: ((line: string) => void) | undefined
    /** Known secret values to redact from every forwarded line and the failure tail. */
    readonly redactValues?: readonly string[] | undefined
}): Effect.Effect<void, ToolchainRunFailure> {
    const builderType = input.builderType ?? input.toolchain.binary
    const maxTailLines = TOOLCHAIN_LOG_TAIL_LINES
    const toUnavailable = (cause: unknown): BuilderUnavailable =>
        builderUnavailable({
            builderType,
            tool: input.toolchain.binary,
            installHint: input.toolchain.installHint,
            reason: `'${builderType}' is not available on this node: ${input.toolchain.binary} could not be executed (${cause instanceof Error ? cause.message : String(cause)}) — ${input.toolchain.installHint}`,
        })
    const toToolFailed = (failure: {
        readonly exitCode: number | null
        readonly signal: string | null
        readonly logTail: string
    }): BuilderToolFailed => {
        const tail = failure.logTail
        const reason =
            failure.signal !== null
                ? `${input.toolchain.binary} build failed: killed by ${failure.signal}${tail === '' ? '' : `: ${tail}`}`
                : `${input.toolchain.binary} build failed: exited with code ${String(failure.exitCode)}: ${tail === '' ? '(no output)' : tail}`
        return new BuilderToolFailed({
            tool: input.toolchain.binary,
            builderType,
            stage: 'build',
            exitCode: failure.exitCode,
            signal: failure.signal,
            logTail: tail,
            reason,
        })
    }

    return fromAbortable(
        (signal) =>
            new Promise<void>((resolve, reject) => {
                const child = spawn(input.binary, [...input.args], {
                    stdio: ['ignore', 'pipe', 'pipe'],
                    signal,
                })
                const tailLines: string[] = []
                const safeLine = (raw: string): string => {
                    const known = redactSecrets(raw, input.redactValues ?? [])
                    const scanned = buildLogSecretGuard.scan({ message: known })
                    const trimmed = scanned.entry.message.trim()
                    return trimmed.length > MAX_FORWARDED_LINE_CHARS
                        ? `${trimmed.slice(0, MAX_FORWARDED_LINE_CHARS)}…`
                        : trimmed
                }
                const emit = (raw: string): void => {
                    const line = safeLine(raw)
                    if (line.length === 0) return
                    tailLines.push(line)
                    if (tailLines.length > maxTailLines) {
                        tailLines.splice(0, tailLines.length - maxTailLines)
                    }
                    input.onProgressLine?.(line)
                }
                const boundedTail = (): string => {
                    const joined = tailLines.join('\n')
                    if (joined.length <= TOOLCHAIN_LOG_TAIL_CHARS) return joined
                    const suffix = joined.slice(-TOOLCHAIN_LOG_TAIL_CHARS)
                    const firstNewline = suffix.indexOf('\n')
                    return firstNewline >= 0
                        ? suffix.slice(firstNewline + 1)
                        : suffix
                }
                // One buffer per stream; a chunk boundary never splits a line
                // (and therefore never splits a secret across two redactions).
                const buffers: Record<'stdout' | 'stderr', string> = {
                    stdout: '',
                    stderr: '',
                }
                const feed =
                    (stream: 'stdout' | 'stderr') => (chunk: Buffer) => {
                        buffers[stream] += chunk.toString('utf8')
                        if (buffers[stream].length > MAX_PARTIAL_LINE_CHARS) {
                            const head = buffers[stream].slice(
                                0,
                                MAX_PARTIAL_LINE_CHARS
                            )
                            buffers[stream] = buffers[stream].slice(
                                MAX_PARTIAL_LINE_CHARS
                            )
                            emit(head)
                        }
                        let newline = buffers[stream].indexOf('\n')
                        while (newline >= 0) {
                            emit(buffers[stream].slice(0, newline))
                            buffers[stream] = buffers[stream].slice(newline + 1)
                            newline = buffers[stream].indexOf('\n')
                        }
                    }
                child.stdout.on('data', feed('stdout'))
                child.stderr.on('data', feed('stderr'))
                child.on('error', (cause) => {
                    const code = (cause as { code?: unknown }).code
                    reject(
                        code === 'ENOENT' ||
                            code === 'EACCES' ||
                            code === 'EPERM'
                            ? toUnavailable(cause)
                            : toToolFailed({
                                  exitCode: null,
                                  signal: null,
                                  logTail: boundedTail(),
                              })
                    )
                })
                child.on('close', (code, closeSignal) => {
                    for (const stream of ['stdout', 'stderr'] as const) {
                        if (buffers[stream].length > 0) emit(buffers[stream])
                        buffers[stream] = ''
                    }
                    if (code === 0) {
                        resolve()
                        return
                    }
                    reject(
                        toToolFailed({
                            exitCode: code,
                            signal: closeSignal,
                            logTail: boundedTail(),
                        })
                    )
                })
            }),
        (cause) => {
            if (isBuilderUnavailable(cause)) return cause
            if (isBuilderToolFailed(cause)) return cause
            return toToolFailed({ exitCode: null, signal: null, logTail: '' })
        }
    )
}
