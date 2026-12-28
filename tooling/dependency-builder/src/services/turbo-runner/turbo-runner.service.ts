import { spawn } from 'node:child_process'
import {
    copyFileSync,
    existsSync,
    mkdirSync,
    readdirSync,
    readlinkSync,
    realpathSync,
    renameSync,
    rmSync,
    statSync,
    symlinkSync,
    lstatSync,
    readFileSync,
} from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'

import { Injectable } from '@nestjs/common'

import {
    BuildFailedError,
    TurboGraphError,
    boundedTail,
    failedTaskFromOutput,
} from '../../core/errors'
import { scopedLogger } from '../../core/logger'

import { stripApplications } from '../graph-scope'

import { turboPlanSchema } from '../../core/schemas'

import type { TurboBuildPlan, UnionMember } from '../../core/schemas'

/**
 * Where built artifacts are published for the application containers.
 *
 * ── INSIDE THE WORKSPACE ROOT, AND THAT IS LOAD-BEARING ─────────────────
 * This path must resolve BELOW the repository root (`/app` in a container).
 * Turbo refuses to package a cache entry whose declared `outputs` resolve
 * outside the workspace root, and says so once per package:
 *
 *     WARNING  tar attempts to write outside of directory:
 *              /dep-output/packages/@n0safe-labs/pkg-build/dist
 *
 * The result is not a partial cache but NO cache: measured 2 entries written for
 * 38 packages, so every run rebuilt everything and `cache hit` never appeared.
 *
 * The `dist/` symlinks this class creates are what make that happen — each one
 * points at this root, and Turbo follows it to decide where the output lives.
 * Pointing the root at `/app/dep-output` instead removed every warning and
 * produced `Cached: 1 cached, 1 total >>> FULL TURBO` on the second run.
 *
 * It was `/dep-output` (a SIBLING of `/app`), which is exactly the shape Turbo
 * rejects. Compose must mount the shared volume at this same path.
 */
export const DEFAULT_OUTPUT_ROOT = '/app/dep-output'

/**
 * Is this workspace directory an application container's workspace?
 *
 * Applications live under `apps/**` or `products/<category>/<product>/apps/**`.
 * Turbo never builds or hashes them here (the image strip/filters exclude
 * `apps/**`), so they are not published to the volume either: a union member
 * whose dir is an application would have an empty volume target forever and
 * make every boot look incomplete. Normalized to forward slashes so a Windows
 * path cannot slip through.
 */
export function isApplicationWorkspaceDir(dir: string): boolean {
    const normalized = dir
        .replace(/\\/g, '/')
        .replace(/^\.\//, '')
        .replace(/^\/+/, '')
        .replace(/\/+$/, '')
    return /^(?:products\/[^/]+\/[^/]+\/)?apps(?:\/|$)/.test(normalized)
}

/** What a Turbo child process produced, for failure diagnostics. */
export interface TurboRunResult {
    readonly exitCode: number
    readonly outputTail: string
    readonly failedTask?: string
}

/** Minimal logger surface the Turbo output collector writes through. */
export interface TurboLogSink {
    info(message: string): void
    debug(message: string): void
    warn(message: string): void
    error(message: string): void
}

export type TurboOutputStream = 'stdout' | 'stderr'

export interface TurboOutputCollectorOptions {
    /** Emit one summary per completed batch as soon as Turbo prints its summary. */
    readonly watch?: boolean
    /** Injectable clock so batch elapsed time is deterministic in tests. */
    readonly now?: () => number
    /** Per-task line buffer bound in characters. */
    readonly maxTaskBufferChars?: number
}

export interface TurboOutputFinish {
    readonly exitCode: number
    /** Total spawn-to-close elapsed time in milliseconds. */
    readonly elapsedMs?: number
    /** Failed task id extracted by the unchanged `failedTaskFromOutput` logic. */
    readonly failedTask?: string
}

interface ParsedTurboTaskLine {
    readonly packageName: string
    readonly taskName: string
    readonly taskId: string
    readonly message: string
}

interface BufferedTaskLine {
    readonly line: string
    readonly level?: 'warn' | 'error'
}

interface TaskOutputBuffer {
    readonly lines: BufferedTaskLine[]
    chars: number
}

interface TurboBatchStats {
    readonly packages: Set<string>
    readonly tasks: Set<string>
    readonly failedIds: Set<string>
    readonly errorTasks: Set<string>
    cacheHits: number
    cacheMisses: number
    activity: boolean
    turboTasks?: string
    turboCached?: string
    turboTime?: string
    startedAt: number
}

const TURBO_ANSI_ESCAPE = /\u001b\[[0-9;?]*[ -/]*[@-~]/g
const TURBO_PACKAGE_PATTERN =
    '(?:@[A-Za-z0-9][A-Za-z0-9._-]*\\/[A-Za-z0-9][A-Za-z0-9._-]*|[A-Za-z][A-Za-z0-9._-]*)'
const TURBO_COLON_TASK = new RegExp(
    `^[ \\t]*(${TURBO_PACKAGE_PATTERN}):([A-Za-z][A-Za-z0-9._:-]*): (.*)$`
)
const TURBO_HASH_TASK = new RegExp(
    `^[ \\t]*(${TURBO_PACKAGE_PATTERN})#([A-Za-z][A-Za-z0-9._:-]*): (.*)$`
)
const TURBO_TASK_ID = /[@A-Za-z0-9][A-Za-z0-9._/@-]*#[A-Za-z0-9._:-]+/g

function parseTurboTaskLine(plain: string): ParsedTurboTaskLine | undefined {
    const colon = TURBO_COLON_TASK.exec(plain)
    if (colon !== null) {
        const packageName = colon[1]
        const taskName = colon[2]
        if (packageName !== undefined && taskName !== undefined) {
            return {
                packageName,
                taskName,
                taskId: `${packageName}#${taskName}`,
                message: colon[3] ?? '',
            }
        }
    }

    const hash = TURBO_HASH_TASK.exec(plain)
    if (hash !== null) {
        const packageName = hash[1]
        const taskName = hash[2]
        if (packageName !== undefined && taskName !== undefined) {
            return {
                packageName,
                taskName,
                taskId: `${packageName}#${taskName}`,
                message: hash[3] ?? '',
            }
        }
    }

    return undefined
}

function taskLineLevel(message: string): 'warn' | 'error' | undefined {
    if (
        /\b(?:ERROR|Failed)\b/.test(message) ||
        /^\s*(?:error|Error)\b/.test(message) ||
        /\berror TS\d+/.test(message) ||
        /^\s*x\s+.*\bfailed\b/.test(message)
    ) {
        return 'error'
    }
    if (
        /\b(?:WARNING|WARN)\b/.test(message) ||
        /^\s*warning\b/.test(message)
    ) {
        return 'warn'
    }
    return undefined
}

function normalizeTaskId(value: string): string {
    return value.trim().replace(/[:.,;)\]]+$/, '')
}

function extractTaskIds(text: string): string[] {
    const matches = text.match(TURBO_TASK_ID) ?? []
    return [
        ...new Set(
            matches.map(normalizeTaskId).filter((task) => task !== '')
        ),
    ]
}

function withoutTrailingCr(line: string): string {
    return line.endsWith('\r') ? line.slice(0, -1) : line
}

function parseTurboTotal(value: string | undefined): number | undefined {
    if (value === undefined) return undefined
    const match = value.match(/(\d+)\s+total\b/)
    return match?.[1] !== undefined ? Number(match[1]) : undefined
}

function parseTurboCached(value: string | undefined): {
    readonly cached?: number
    readonly total?: number
} {
    if (value === undefined) return {}
    const cached = value.match(/(\d+)\s+cached\b/)
    const total = value.match(/(\d+)\s+total\b/)
    return {
        ...(cached?.[1] !== undefined ? { cached: Number(cached[1]) } : {}),
        ...(total?.[1] !== undefined ? { total: Number(total[1]) } : {}),
    }
}

/**
 * Turns raw Turbo stdout/stderr into a small structured stream through the logger.
 *
 * Per-package/task lines are buffered and emitted at DEBUG only; they are
 * flushed at ERROR/WARN when their task fails, so compiler diagnostics stay
 * visible without the wall of pkg-build chatter. Turbo's narrative, status and
 * failure lines pass through at their matching levels, and one INFO summary per
 * run (or per watch batch) carries task/package/cache/elapsed/failure counts.
 */
export class TurboOutputCollector {
    private readonly lineRemainders: Record<TurboOutputStream, string> = {
        stdout: '',
        stderr: '',
    }
    private readonly taskBuffers = new Map<string, TaskOutputBuffer>()
    private readonly sink: TurboLogSink
    private readonly watch: boolean
    private readonly now: () => number
    private readonly maxTaskBufferChars: number
    private batch: TurboBatchStats
    private batchNumber = 1
    private summariesEmitted = 0
    private finished = false

    constructor(
        sink: TurboLogSink,
        options: TurboOutputCollectorOptions = {}
    ) {
        this.sink = sink
        this.watch = options.watch === true
        this.now = options.now ?? ((): number => Date.now())
        this.maxTaskBufferChars = options.maxTaskBufferChars ?? 64 * 1024
        this.batch = this.newBatch()
    }

    /** Feed a raw stdout or stderr chunk. Partial lines are buffered per stream. */
    write(chunk: string, stream: TurboOutputStream = 'stdout'): void {
        if (this.finished || chunk === '') return
        const combined = this.lineRemainders[stream] + chunk
        const lines = combined.split('\n')
        this.lineRemainders[stream] = lines.pop() ?? ''
        for (const raw of lines) {
            this.consumeLine(withoutTrailingCr(raw), stream)
        }
    }

    /** Alias for {@link write}. */
    push(chunk: string, stream: TurboOutputStream = 'stdout'): void {
        this.write(chunk, stream)
    }

    /** Flush partial lines, failed-task buffers and the final summary. */
    finish(options: TurboOutputFinish): void {
        if (this.finished) return
        this.finished = true

        for (const stream of ['stdout', 'stderr'] as const) {
            const remainder = this.lineRemainders[stream]
            this.lineRemainders[stream] = ''
            if (remainder !== '') {
                this.consumeLine(withoutTrailingCr(remainder), stream)
            }
        }

        const { exitCode } = options
        if (exitCode !== 0) {
            if (options.failedTask !== undefined) {
                const taskId = normalizeTaskId(options.failedTask)
                if (taskId !== '') this.batch.failedIds.add(taskId)
            }
            for (const taskId of this.batch.errorTasks) {
                this.batch.failedIds.add(taskId)
            }
            for (const taskId of this.batch.failedIds) {
                this.flushTask(taskId)
            }
        }

        this.flushImportantTaskLines()

        const hasActivity =
            this.batch.activity || this.batch.failedIds.size > 0
        if (hasActivity || this.summariesEmitted === 0) {
            const elapsedMs =
                options.elapsedMs ?? this.now() - this.batch.startedAt
            this.emitSummary(exitCode, elapsedMs)
        }
    }

    private newBatch(): TurboBatchStats {
        return {
            packages: new Set<string>(),
            tasks: new Set<string>(),
            failedIds: new Set<string>(),
            errorTasks: new Set<string>(),
            cacheHits: 0,
            cacheMisses: 0,
            activity: false,
            startedAt: this.now(),
        }
    }

    private consumeLine(line: string, stream: TurboOutputStream): void {
        const plain = line.replace(TURBO_ANSI_ESCAPE, '')
        if (plain.trim() === '') return

        const task = parseTurboTaskLine(plain)
        if (task !== undefined) {
            this.consumeTaskLine(line, task)
            return
        }

        const tasksMatch = plain.match(/^\s*Tasks:\s*(.*?)\s*$/)
        if (tasksMatch !== null) {
            this.batch.turboTasks = tasksMatch[1] ?? ''
            this.batch.activity = true
            this.sink.info(line)
            return
        }

        const cachedMatch = plain.match(/^\s*Cached:\s*(.*?)\s*$/)
        if (cachedMatch !== null) {
            this.batch.turboCached = cachedMatch[1] ?? ''
            this.batch.activity = true
            this.sink.info(line)
            return
        }

        const timeMatch = plain.match(/^\s*Time:\s*(.*?)\s*$/)
        if (timeMatch !== null) {
            this.batch.turboTime = timeMatch[1] ?? ''
            this.batch.activity = true
            this.sink.info(line)
            if (this.watch) {
                const failed =
                    this.batch.failedIds.size > 0 ||
                    this.batch.errorTasks.size > 0
                this.emitSummary(
                    failed ? 1 : 0,
                    this.now() - this.batch.startedAt
                )
            }
            return
        }

        const failedMatch = plain.match(/^\s*Failed:\s*(.*?)\s*$/)
        if (failedMatch !== null) {
            this.batch.activity = true
            for (const taskId of extractTaskIds(failedMatch[1] ?? '')) {
                this.batch.failedIds.add(taskId)
                this.flushTask(taskId)
            }
            this.sink.error(line)
            return
        }

        if (
            /^\s*(?:[•·]\s*)?Running\s+\S+\s+in\s+\d+\s+packages?\b/i.test(plain)
        ) {
            if (this.batch.activity) {
                const failed =
                    this.batch.failedIds.size > 0 ||
                    this.batch.errorTasks.size > 0
                this.emitSummary(
                    failed ? 1 : 0,
                    this.now() - this.batch.startedAt
                )
            }
            this.batch.startedAt = this.now()
            this.sink.info(line)
            return
        }

        if (/Packages in scope:/.test(plain)) {
            this.sink.info(line)
            return
        }

        const warning =
            /^\s*(?:WARNING|WARN)\b/.test(plain) ||
            /^\s*warning\s*:/.test(plain) ||
            /\bWARNING\b/.test(plain)
        const error =
            /^\s*ERROR\b/.test(plain) ||
            /^\s*error\s*:/.test(plain) ||
            /^\s*x\s+/.test(plain) ||
            /\bERROR\b/.test(plain) ||
            /\bFailed\s*:/.test(plain)

        if (warning || error) {
            this.batch.activity = true
            if (error) {
                for (const taskId of extractTaskIds(plain)) {
                    this.batch.failedIds.add(taskId)
                    this.flushTask(taskId)
                }
                this.sink.error(line)
            } else {
                this.sink.warn(line)
            }
            return
        }

        if (stream === 'stderr') {
            this.batch.activity = true
            this.sink.error(line)
            return
        }

        this.sink.info(line)
    }

    private consumeTaskLine(line: string, task: ParsedTurboTaskLine): void {
        const { packageName, taskId, message } = task
        this.batch.activity = true
        this.batch.packages.add(packageName)
        this.batch.tasks.add(taskId)

        if (/\bcache hit\b/i.test(message)) this.batch.cacheHits += 1
        else if (/\bcache miss\b/i.test(message)) this.batch.cacheMisses += 1

        const level = taskLineLevel(message)
        if (level === 'error') this.batch.errorTasks.add(taskId)

        this.sink.debug(line)

        let buffer = this.taskBuffers.get(taskId)
        if (buffer === undefined) {
            buffer = { lines: [], chars: 0 }
            this.taskBuffers.set(taskId, buffer)
        }
        buffer.lines.push({
            line,
            ...(level !== undefined ? { level } : {}),
        })
        buffer.chars += line.length + 1
        while (
            buffer.chars > this.maxTaskBufferChars &&
            buffer.lines.length > 1
        ) {
            const removed = buffer.lines.shift()
            if (removed === undefined) break
            buffer.chars -= removed.line.length + 1
        }
    }

    private flushTask(taskId: string): void {
        const buffer = this.taskBuffers.get(taskId)
        if (buffer === undefined) return
        this.taskBuffers.delete(taskId)
        for (const entry of buffer.lines) {
            if (entry.level === 'warn') this.sink.warn(entry.line)
            else this.sink.error(entry.line)
        }
    }

    private flushImportantTaskLines(): void {
        for (const buffer of this.taskBuffers.values()) {
            for (const entry of buffer.lines) {
                if (entry.level === 'error') this.sink.error(entry.line)
                else if (entry.level === 'warn') this.sink.warn(entry.line)
            }
        }
        this.taskBuffers.clear()
    }

    private emitSummary(exitCode: number, elapsedMs: number): void {
        const failedIds =
            exitCode === 0 ? [] : [...this.batch.failedIds].sort()
        const failedCount =
            exitCode === 0 ? 0 : Math.max(1, failedIds.length)
        const turboTasksTotal = parseTurboTotal(this.batch.turboTasks)
        const parsedCached = parseTurboCached(this.batch.turboCached)
        const derivedMisses =
            parsedCached.cached !== undefined &&
            parsedCached.total !== undefined
                ? Math.max(0, parsedCached.total - parsedCached.cached)
                : 0
        const tasks = Math.max(this.batch.tasks.size, turboTasksTotal ?? 0)
        const cacheHits = Math.max(
            this.batch.cacheHits,
            parsedCached.cached ?? 0
        )
        const cacheMisses = Math.max(this.batch.cacheMisses, derivedMisses)

        const fields = [
            `batch=${String(this.batchNumber)}`,
            `tasks=${String(tasks)}`,
            `packages=${String(this.batch.packages.size)}`,
            `cacheHits=${String(cacheHits)}`,
            `cacheMisses=${String(cacheMisses)}`,
            `elapsedMs=${String(Math.max(0, Math.round(elapsedMs)))}`,
            ...(this.batch.turboTasks !== undefined
                ? [`turboTasks=${JSON.stringify(this.batch.turboTasks)}`]
                : []),
            ...(this.batch.turboCached !== undefined
                ? [`turboCached=${JSON.stringify(this.batch.turboCached)}`]
                : []),
            ...(this.batch.turboTime !== undefined
                ? [`turboTime=${JSON.stringify(this.batch.turboTime)}`]
                : []),
            `failed=${String(failedCount)}`,
            ...(failedIds.length > 0
                ? [`failedIds=${failedIds.join(',')}`]
                : []),
            `exitCode=${String(exitCode)}`,
            `result=${exitCode === 0 ? 'ok' : 'failed'}`,
        ]

        this.sink.info(`turbo summary: ${fields.join(' ')}`)
        this.summariesEmitted += 1
        this.batchNumber += 1
        this.batch = this.newBatch()
    }
}

/**
 * Turbo's cache directory, as a child of the output root.
 *
 * Deliberately not the repository's `.turbo/cache`, so a build never unpacks
 * into the same tree the editor and the dev server are reading.
 *
 * ── WHERE IT ACTUALLY LIVES ─────────────────────────────────────────────
 * The image's cache when one was baked ({@link BAKED_CACHE_DIR}), so the runtime
 * REUSES builds the Dockerfile already paid for. The volume is only the fallback
 * for a host run, where no image was involved.
 *
 * ── WHAT THE CACHE MUST NOT DO ─────────────────────────────────────────
 * Turbo's restore REPLACES an `outputs` entry with the cached directory rather
 * than writing through a symlink: verified on the dev stack, a replay turns
 * each `dist/` link into a real directory and detaches the package from the
 * volume. The cache is still safe because {@link TurboRunner.relinkOutputs}
 * merges the restored tree back into the volume (newer files win) and restores
 * the link after every build, after watch exits, and on the watch timer.
 */
export function cacheDirFor(outputRoot: string): string {
    // ── PREFER THE CACHE THE IMAGE BUILT ────────────────────────────────────
    // Present from the first container start, and warm with every internal
    // package the Dockerfile built. Falling back to the volume keeps the tool
    // usable on a host, where no image was involved and `/app` does not exist.
    if (existsSync(BAKED_CACHE_DIR)) return BAKED_CACHE_DIR
    return join(outputRoot, '.turbo-cache')
}

/** Written once the first build succeeds; the applications gate on it. */
export const BUILD_MARKER = '.initial-build-complete'

/**
 * Turbo's cache directory as BAKED INTO THE IMAGE by the Dockerfile.
 *
 * ── WHY THE CACHE IS BAKED, NOT CREATED AT RUNTIME ───────────────────────
 * The Dockerfile builds every internal package, so this directory is already
 * populated before the container starts. Reusing it saves rebuilding whatever
 * the volume does not already hold.
 *
 * ── WHY IT IS NOT ON THE OUTPUT VOLUME ──────────────────────────────────
 * {@link cacheDirFor} originally returned a path under `outputRoot`, which is a
 * freshly-created volume on a first run — and therefore EMPTY. A cache that
 * does not exist cannot be hit.
 *
 * ── WHY IT IS OUTSIDE `/app` ────────────────────────────────────────────
 * `develop.watch` syncs the HOST tree into `/app`, and a directory under `/app`
 * is therefore subject to that sync — a path the host does not have is one the
 * sync may remove. `/opt` is outside the synced tree, so the baked cache is
 * untouched for the life of the container.
 *
 * ── WHAT MUST NOT REACH IT ──────────────────────────────────────────────
 * `turbo.json` lists the `.env` files in `globalDependencies`, so a synced host
 * `.env` changes the GLOBAL hash and misses every baked entry at once. The
 * compose `develop.watch` rules therefore ignore every `.env` file; this cache
 * assumes the image's (empty) `.env` state, which is what the container keeps.
 */
export const BAKED_CACHE_DIR = '/opt/turbo-cache'

/**
 * How often {@link TurboRunner.watch} reconciles the published links.
 *
 * Turbo has no post-task hook, and a cache hit REPLAYS by replacing each
 * `dist/` symlink with a real directory (measured: 40 of 40 packages were real
 * directories after the first watch pass). The timer is what turns that silent
 * detachment back into a published tree without restarting the builder.
 */
export const RELINK_INTERVAL_MS = 10_000

/**
 * A detached `dist/` younger than this is probably being written right now.
 *
 * Adopting it mid-write would publish a partial tree. The check is on the
 * directory's own mtime — cheap, and it catches the moment a build clears or
 * creates entries. A deeper write that leaves the root untouched is still
 * possible; the next tick re-links and the volume converges.
 */
export const RELINK_SETTLE_MS = 2_000

/** What {@link TurboRunner.relinkOutputs} changed, for logging and tests. */
export interface RelinkReport {
    /** Packages whose `dist/` was a real directory (or a wrong link) and was re-published. */
    readonly relinked: readonly string[]
    /** Packages whose `dist/` was missing and now links into the volume. */
    readonly created: readonly string[]
    /** Packages whose link was already correct. */
    readonly unchanged: number
}

/** A published package older than the sources it claims to publish. */
export interface StaleOutput {
    readonly name: string
    readonly newestSource: number
    readonly newestPublished: number
}

/**
 * Points each union package's `dist/` at the shared output volume, builds, then
 * watches.
 *
 * The symlink is what lets an application container consume artifacts this
 * container produced without sharing a workspace: the application's own
 * `packages/<pkg>/dist` points at the same volume path, and the link is
 * resolved through the shared volume.
 */
@Injectable()
export class TurboRunner {
    private readonly logger = scopedLogger(TurboRunner.name)

    /**
     * Link every union member's `dist/` into the shared output volume.
     *
     * Ordering, each step verified and each silently fatal if violated:
     *  - the volume's target directory must exist FIRST; a dangling symlink
     *    cannot be written through, and `mkdir -p` on it fails with EEXIST
     *  - the existing `dist/` is removed only when it is not already the link
     *  - `rm -rf` is applied to the TARGET, never to the symlink, or the link is
     *    destroyed and later writes land in the package directory instead
     *
     * @returns `true` when EVERY union member already had published artifacts —
     *   which is the case on a first run from the baked image, where the
     *   Dockerfile built them. The caller uses it to skip a build that would be
     *   entirely a cache hit.
     */
    linkOutputs(
        root: string,
        union: readonly UnionMember[],
        outputRoot: string
    ): boolean {
        // Refuse before touching any `dist/`. On the host this root is not
        // creatable without root, and replacing real build output with symlinks
        // into a directory that does not exist would leave the repository broken.
        // In the container the root is a mounted volume and already exists.
        mkdirSync(outputRoot, { recursive: true })

        let allPublished = true

        for (const member of union) {
            // Applications are outside Turbo's build graph; their targets never
            // fill, so treating them as union members would report an
            // incomplete volume on every boot.
            if (isApplicationWorkspaceDir(member.dir)) continue

            const pkgPath = join(root, member.dir)

            if (!existsSync(join(pkgPath, 'package.json'))) {
                this.logger.warn(`skip (not on disk): ${member.name}`)
                continue
            }

            if (!this.hasBuildScript(pkgPath)) {
                this.logger.info(`skip (no build script): ${member.name}`)
                continue
            }

            const target = join(outputRoot, 'packages', member.name, 'dist')
            mkdirSync(target, { recursive: true })

            const link = join(pkgPath, 'dist')
            const existing = lstatSync(link, { throwIfNoEntry: false })

            // ── PRESERVE AN IMAGE-BUILT `dist` ─────────────────────────────────
            // The Dockerfile builds every internal package, so on the FIRST run
            // `dist/` is a real directory holding finished output. Removing it
            // would discard work the image already did and force a rebuild at
            // exactly the moment the operator is waiting on the stack.
            //
            // It is merged into the volume first, newest file winning, so the
            // image's build is published without rolling the volume back to an
            // older artifact a previous run already served. That is also the
            // restart-time repair for a `dist/` a cache replay detached: the
            // build that landed there after the detach re-publishes, instead of
            // being deleted in favour of the stale volume copy.
            if (
                existing?.isDirectory() === true &&
                !existing.isSymbolicLink()
            ) {
                this.mergeInto(link, target)
                this.logger.info(
                    `adopted image-built output for ${member.name} into the volume`
                )
            }

            // Judged AFTER the adoption above, which is what makes a first run
            // from the baked image report COMPLETE: the image's output moved into
            // the volume, so nothing is left to build.
            if (this.isDirEmpty(target)) allPublished = false

            this.replaceSymlink(link, target, existing)
            this.logger.info(`linked ${member.dir}/dist -> ${target}`)
        }

        this.publishResolutionContext(root, union, outputRoot)

        return allPublished
    }

    /**
     * Re-publish every package whose `dist/` stopped being a symlink.
     *
     * ── THE FAILURE THIS REPAIRS ────────────────────────────────────────────
     * Turbo restores a cached task by REPLACING its declared `outputs` with a
     * real directory. When `outputs` is a `dist/` symlink into the shared
     * volume, the link is destroyed: the build then writes into the package
     * directory and every consumer keeps reading the artifacts adopted at
     * startup. Nothing fails — the volume just silently stops changing.
     *
     * Measured on the dev stack: after the first `turbo watch` pass, 40 of 40
     * packages had a real `dist/`, the volume had not been written since
     * 23:22, and packages rebuilt at 00:26–00:56 never reached it. That is the
     * outage this method exists to recover from.
     *
     * Called after a blocking build (which can replay too), on watch exit, and
     * on the timer from {@link watch}; it logs one summary per call when
     * anything changed. A real directory's contents are merged INTO the volume
     * first (newer files win, so a stale replay cannot roll a newer publish
     * back), then the directory is replaced by the link.
     *
     * `settleMs` skips a directory modified more recently than that window, so
     * the timer does not adopt one a build is still writing. A caller whose
     * child process has exited passes `0`: nothing can still be writing.
     *
     * ── WHAT IT DELIBERATELY DOES NOT DO ────────────────────────────────────
     * It never deletes artifacts from the volume. A build that removed a chunk
     * therefore leaves the old chunk behind: harmless for resolution, and much
     * safer than emptying a directory consumer containers are reading.
     */
    relinkOutputs(
        root: string,
        union: readonly UnionMember[],
        outputRoot: string,
        settleMs = RELINK_SETTLE_MS
    ): RelinkReport {
        mkdirSync(outputRoot, { recursive: true })

        const relinked: string[] = []
        const created: string[] = []
        let unchanged = 0

        for (const member of union) {
            if (isApplicationWorkspaceDir(member.dir)) continue
            const pkgPath = join(root, member.dir)
            if (!existsSync(join(pkgPath, 'package.json'))) continue
            if (!this.hasBuildScript(pkgPath)) continue

            const published = join(outputRoot, 'packages', member.name)
            const target = join(published, 'dist')
            mkdirSync(target, { recursive: true })

            const link = join(pkgPath, 'dist')
            const existing = lstatSync(link, { throwIfNoEntry: false })

            if (existing === undefined) {
                this.replaceSymlink(link, target)
                created.push(member.name)
                this.publishResolutionContext(root, [member], outputRoot)
                continue
            }

            // ── THE DETACH ──────────────────────────────────────────────────
            // A real directory here is never the intended state once
            // `linkOutputs` has run; it means Turbo replaced the link. Merge
            // its contents into the volume first (newer files win, and files
            // only in the volume are kept), then restore the link. Silence is
            // deliberate: one summary per reconcile replaces a warning per
            // package in the logs.
            if (existing.isDirectory() && !existing.isSymbolicLink()) {
                if (settleMs > 0 && Date.now() - existing.mtimeMs < settleMs) {
                    // A build is writing into it; the next tick retries.
                    continue
                }
                this.mergeInto(link, target)
                this.replaceSymlink(link, target, existing)
                relinked.push(member.name)
                this.publishResolutionContext(root, [member], outputRoot)
                continue
            }

            if (existing.isSymbolicLink()) {
                if (readlinkSync(link) === target) {
                    // The link is right; only the copied manifest can drift
                    // (a build may add an export subpath).
                    this.syncManifest(pkgPath, published)
                    unchanged += 1
                    continue
                }
                this.replaceSymlink(link, target, existing)
                relinked.push(member.name)
                this.publishResolutionContext(root, [member], outputRoot)
                continue
            }

            // A regular file where `dist/` belongs — no contents to publish.
            this.replaceSymlink(link, target, existing)
            relinked.push(member.name)
            this.publishResolutionContext(root, [member], outputRoot)
        }

        if (relinked.length > 0 || created.length > 0) {
            this.logger.info(
                `reconciled published output: ${String(relinked.length)} re-linked, ` +
                    `${String(created.length)} created, ` +
                    `${String(unchanged)} unchanged`
            )
        }

        return { relinked, created, unchanged }
    }

    /**
     * Warn when the volume is older than the sources it is meant to publish.
     *
     * A warning, never a throw: the volume being stale is exactly the state the
     * builder exists to repair, and refusing to boot would take the whole stack
     * down for a condition the watch phase can still fix. The comparison is a
     * bounded mtime sample, not a hash — precise enough to catch a detached
     * package, cheap enough to run at startup, and never a gate.
     */
    assertFreshness(
        root: string,
        union: readonly UnionMember[],
        outputRoot: string
    ): StaleOutput[] {
        const stale: StaleOutput[] = []

        for (const member of union) {
            if (isApplicationWorkspaceDir(member.dir)) continue
            const pkgPath = join(root, member.dir)
            if (!existsSync(join(pkgPath, 'package.json'))) continue
            if (!this.hasBuildScript(pkgPath)) continue

            const newestPublished = this.newestMtime([
                join(outputRoot, 'packages', member.name, 'dist'),
            ])
            if (newestPublished === 0) continue

            const newestSource = this.newestMtime([
                join(pkgPath, 'src'),
                join(pkgPath, 'assets'),
                join(pkgPath, 'package.json'),
            ])
            if (newestSource === 0 || newestSource <= newestPublished) continue

            stale.push({ name: member.name, newestSource, newestPublished })
            this.logger.warn(
                `published output for ${member.name} is OLDER than its sources ` +
                    `(${new Date(newestPublished).toISOString()} < ${new Date(newestSource).toISOString()}); ` +
                    'a cache replay has probably detached dist/ from the volume — it will be re-linked ' +
                    'after the next build'
            )
        }

        if (stale.length > 0) {
            this.logger.warn(
                `${String(stale.length)} package(s) have stale published output; consumers must not ` +
                    'trust the volume until the build/watch phase refreshes them'
            )
        }

        return stale
    }

    /**
     * Packages whose published output is not usable by an application.
     *
     * Every eligible union member (not an application dir, present on disk,
     * declares a build script) must have a non-empty volume target AND a `dist/`
     * symlink that resolves to that target. Run immediately before the gate
     * marker is written: a non-empty marker with a missing/empty/unlinked target
     * would let applications start against artifacts that are not there.
     *
     * @returns names of packages failing either check; empty means verified.
     */
    verifyPublished(
        root: string,
        union: readonly UnionMember[],
        outputRoot: string
    ): string[] {
        const missing: string[] = []

        for (const member of union) {
            if (isApplicationWorkspaceDir(member.dir)) continue
            const pkgPath = join(root, member.dir)
            if (!existsSync(join(pkgPath, 'package.json'))) continue
            if (!this.hasBuildScript(pkgPath)) continue

            const target = join(outputRoot, 'packages', member.name, 'dist')
            const link = join(pkgPath, 'dist')
            const linked =
                lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink() ===
                true && this.linkResolvesTo(link, target)

            if (!linked || !this.hasPublishedFiles(target)) {
                missing.push(member.name)
            }
        }

        return missing
    }

    /** True when `dir` exists, is a directory, and holds at least one entry. */
    private hasPublishedFiles(dir: string): boolean {
        try {
            return statSync(dir).isDirectory() && readdirSync(dir).length > 0
        } catch {
            return false
        }
    }

    /** Does `link` resolve (after following all links) to `target`? */
    private linkResolvesTo(link: string, target: string): boolean {
        try {
            return realpathSync(link) === realpathSync(target)
        } catch {
            return false
        }
    }

    /** Newest mtime under `seeds`, bounded. Symlinks are not followed. */
    private newestMtime(seeds: readonly string[], budget = 5_000): number {
        let newest = 0
        let visited = 0
        const stack = [...seeds]

        while (stack.length > 0 && visited < budget) {
            const current = stack.pop()
            if (current === undefined) continue

            const entry = lstatSync(current, { throwIfNoEntry: false })
            if (entry === undefined) continue
            visited += 1

            // A link points into another container's tree (or back into this
            // one); following it would measure the wrong tree or loop.
            if (entry.isSymbolicLink()) continue

            if (entry.isDirectory()) {
                try {
                    for (const name of readdirSync(current)) {
                        if (name === 'node_modules' || name === '.git') continue
                        stack.push(join(current, name))
                    }
                } catch {
                    // Unreadable directory: the sample is incomplete, not wrong.
                }
                continue
            }

            if (entry.mtimeMs > newest) newest = entry.mtimeMs
        }

        return newest
    }

    /**
     * Copy `from` over `to`, per file, letting the NEWER file win.
     *
     * Turbo's replay can install an older cache entry than an artifact a
     * previous run already published, so a blind copy would roll the volume
     * back. Files present only in `from` are added; files present only in `to`
     * are left alone (see {@link relinkOutputs}).
     */
    private mergeInto(from: string, to: string): void {
        for (const entry of readdirSync(from, { withFileTypes: true })) {
            const source = join(from, entry.name)
            const destination = join(to, entry.name)

            if (entry.isDirectory()) {
                mkdirSync(destination, { recursive: true })
                this.mergeInto(source, destination)
                continue
            }

            if (entry.isSymbolicLink()) {
                // An older volume tree of a different shape must not wedge reconciliation.
                this.removeIfDirectory(destination)
                rmSync(destination, { force: true })
                symlinkSync(readlinkSync(source), destination)
                continue
            }

            const built = statSync(source, { throwIfNoEntry: false })
            const published = statSync(destination, { throwIfNoEntry: false })
            if (
                built !== undefined &&
                published !== undefined &&
                published.mtimeMs >= built.mtimeMs
            ) {
                continue
            }

            this.replaceFile(source, destination)
        }
    }

    /**
     * Copy `from` to `to` through a temporary name and a rename.
     *
     * A consumer container resolves these files live, so an in-place copy can
     * be read half-written. `rename` within the same volume is atomic: a reader
     * sees the previous file or the new one, never a partial one.
     */
    private replaceFile(from: string, to: string): void {
        const staging = `${to}.relink-tmp`
        copyFileSync(from, staging)
        // An older volume tree of a different shape must not wedge reconciliation.
        this.removeIfDirectory(to)
        renameSync(staging, to)
    }

    /** Remove `path` only when it is a directory; a file is replaced by `rename`. */
    private removeIfDirectory(path: string): void {
        if (lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true) {
            rmSync(path, { recursive: true, force: true })
        }
    }

    /**
     * Point `link` at `target` without leaving a half-created symlink behind.
     *
     * A symlink/file is replaced by renaming a prepared temporary link over it
     * (atomic on POSIX). A real directory is moved aside first, then replaced,
     * then removed; the old directory is restored if the swap fails.
     */
    private replaceSymlink(
        link: string,
        target: string,
        existing = lstatSync(link, { throwIfNoEntry: false })
    ): void {
        mkdirSync(dirname(link), { recursive: true })
        const suffix = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
        const staging = `${link}.relink-tmp-${suffix}`
        symlinkSync(target, staging)

        let backup: string | undefined
        try {
            if (
                existing?.isDirectory() === true &&
                !existing.isSymbolicLink()
            ) {
                backup = `${link}.relink-old-${suffix}`
                renameSync(link, backup)
                try {
                    renameSync(staging, link)
                } catch (error) {
                    try {
                        renameSync(backup, link)
                    } catch {
                        // Best effort: the original error is the one worth surfacing.
                    }
                    backup = undefined
                    throw error
                }
            } else {
                renameSync(staging, link)
            }
        } catch (error) {
            rmSync(staging, { force: true })
            throw error
        }

        if (backup !== undefined) {
            rmSync(backup, { recursive: true, force: true })
        }
    }

    /** Keep the volume's copied manifest in step with a rebuilt package. */
    private syncManifest(pkgPath: string, published: string): void {
        const from = join(pkgPath, 'package.json')
        const to = join(published, 'package.json')

        try {
            if (readFileSync(to).equals(readFileSync(from))) return
        } catch {
            // Missing on either side: fall through to the copy.
        }

        this.replaceFile(from, to)
    }

    /**
     * Make the published artifacts RESOLVABLE from where they now live.
     *
     * A package's built `.mjs` contains bare imports (`@n0safe-labs/type-guards`,
     * `rxjs`, `react`). Node and Bun resolve those by walking UP from the
     * importing file, so once `dist/` is published outside its package the walk
     * starts at `<outputRoot>/packages/<name>/` — which holds only `dist/`.
     * Every bare import then fails:
     *
     *     error: Cannot find module '@n0safe-labs/type-guards' from
     *     '/dep-output/packages/@deployer/nest-docker/dist/esm/index-b7a21c1e.mjs'
     *
     * Verified in the running stack: symlinked `dist/` gave exactly that error
     * for `@deployer/nest-docker`, `@deployer/orpc-utils` and `@n0safe-labs/ui`, and copying
     * `package.json` next to the published `dist/` plus a `node_modules`
     * symlink at the volume root made all three resolve.
     *
     * Three things are therefore placed alongside each published package:
     *
     *  - `package.json`, for the `exports` map that maps `./dist/esm/*.mjs`
     *    subpaths onto the files, and for the package's `name`
     *  - `node_modules` -> the package's own tree, so its declared dependencies
     *    resolve. A RELATIVE symlink, resolved by the kernel against the
     *    symlink's own directory: each container follows it to its OWN copy, so
     *    the one volume entry serves all four applications.
     *  - `src` -> the package's sources, for the same reason and so source maps
     *    and editors keep working
     *
     * Only packages with a build script are published, matching {@link linkOutputs}.
     */
    private publishResolutionContext(
        root: string,
        union: readonly UnionMember[],
        outputRoot: string
    ): void {
        for (const member of union) {
            if (isApplicationWorkspaceDir(member.dir)) continue
            const pkgPath = join(root, member.dir)
            if (!existsSync(join(pkgPath, 'package.json'))) continue
            if (!this.hasBuildScript(pkgPath)) continue

            const published = join(outputRoot, 'packages', member.name)
            mkdirSync(published, { recursive: true })

            // `package.json` — the exports map lives here. Copied, not linked,
            // so a running container never sees it change mid-read.
            copyFileSync(
                join(pkgPath, 'package.json'),
                join(published, 'package.json')
            )

            // `node_modules`, `src` and `assets` — relative links into the live package
            // directory, so the application resolves its own dependencies and
            // picks up source edits. `assets` is what a CLI whose `dist/` moved
            // still reads next to its own entry point (`cli-declarative-routing`
            // resolves `<packageRoot>/assets/shared/*.template`, which is NOT
            // inside `dist/`, so publishing dist alone threw
            // `ENOENT …/assets/shared/index.ts.template`).
            for (const name of ['node_modules', 'src', 'assets'] as const) {
                const from = join(pkgPath, name)
                if (!existsSync(from)) continue

                const at = join(published, name)
                const existing = lstatSync(at, { throwIfNoEntry: false })
                if (existing?.isSymbolicLink() || existing?.isDirectory()) {
                    rmSync(at, { recursive: true, force: true })
                }

                // Relative from the published directory: a relative link is
                // resolved by the kernel against the symlink's own directory, so
                // each container follows it into its OWN tree.
                const linkTarget = relative(dirname(at), from)
                    .split(sep)
                    .join('/')
                symlinkSync(linkTarget, at)
            }
        }

        // The volume root gets a `node_modules` too. A published file that
        // imports something not present in its own package's tree falls back to
        // this one, which is the application's full installed tree.
        //
        // `lstatSync`, not `existsSync`: the latter FOLLOWS the link, so a
        // symlink whose target does not resolve from here (this runs on the host
        // too, where `/app` does not exist) reads as absent and the create below
        // throws EEXIST.
        const volumeNodeModules = join(outputRoot, 'node_modules')
        const volumeEntry = lstatSync(volumeNodeModules, {
            throwIfNoEntry: false,
        })
        if (volumeEntry === undefined) {
            symlinkSync('/app/node_modules', volumeNodeModules)
        }
    }

    /** Does this package declare a `build` script? */
    private hasBuildScript(pkgPath: string): boolean {
        try {
            const raw = JSON.parse(
                readFileSync(join(pkgPath, 'package.json'), 'utf8')
            ) as { scripts?: Record<string, string> }
            return typeof raw.scripts?.build === 'string'
        } catch {
            return false
        }
    }

    /**
     * Is `dir` empty?
     *
     * Used to decide whether an image-built `dist` may be copied over a
     * published one: a NON-empty target means a previous run already published
     * artifacts into this volume, and those must not be overwritten by an older
     * image's output.
     *
     * A directory that cannot be read counts as non-empty, so the copy is
     * skipped rather than attempted on a wrong guess.
     */
    private isDirEmpty(dir: string): boolean {
        try {
            return readdirSync(dir).length === 0
        } catch {
            return false
        }
    }

    /**
     * Run the union's build once, then re-link published outputs.
     *
     * The relink runs in `finally`: a cache replay can detach `dist/` symlinks
     * during a build that later exits non-zero, and the repair must still run
     * before the failure propagates. A relink error is logged and never masks
     * the original build/spawn error; on success it is rethrown so publication
     * cannot silently regress.
     */
    async buildOnce(
        root: string,
        union: readonly UnionMember[],
        cacheDir: string,
        outputRoot: string
    ): Promise<void> {
        const args = [
            'run',
            'build',
            ...this.cacheFlags(cacheDir),
            ...this.scopeFlags(),
        ]
        this.logger.info(`building the union: turbo ${args.join(' ')}`)

        let primaryError: unknown
        try {
            const result = await this.run(root, args)
            if (result.exitCode !== 0) {
                primaryError = new BuildFailedError(args, result.exitCode, {
                    task: result.failedTask,
                    stderrTail: result.outputTail,
                })
            }
        } catch (error) {
            primaryError = error
        }

        let relinkError: unknown
        try {
            this.relinkOutputs(root, union, outputRoot, 0)
        } catch (error) {
            relinkError = error
            this.logger.error(
                `failed to re-link published output after build: ${
                    error instanceof Error ? error.message : String(error)
                }`
            )
        }

        if (primaryError !== undefined) throw primaryError
        if (relinkError !== undefined) throw relinkError
    }

    /**
     * The `build` task graph Turbo computes for everything under `apps/`, without running it.
     *
     * This is Turbo's OWN resolution: `^build` expands every application's dependencies,
     * `dependencies`/`dependents` are the edges and `directory` is the workspace path. Nothing
     * here re-implements package resolution, so a dependency added, a workspace moved, or an
     * application renamed is reflected the next time this runs.
     */
    async buildPlan(root: string): Promise<TurboBuildPlan> {
        const args = ['run', 'build', '--dry=json', '--filter', './apps/**']
        const raw = await this.capture(root, args)
        const parsed = turboPlanSchema.safeParse(JSON.parse(raw))
        if (!parsed.success) {
            throw new TurboGraphError(args, 0, parsed.error.message)
        }
        return parsed.data
    }

    /** Run Turbo and return its stdout, for a query rather than a build. */
    private capture(cwd: string, args: readonly string[]): Promise<string> {
        const wrapper = this.turboWrapper(cwd)

        return new Promise((resolve, reject) => {
            const child = spawn(process.execPath, ['--bun', wrapper, ...args], {
                cwd,
                stdio: ['ignore', 'pipe', 'pipe'],
                env: process.env,
            })
            let stdout = ''
            let stderr = ''
            child.stdout.on('data', (chunk: Buffer) => {
                stdout += chunk.toString()
            })
            child.stderr.on('data', (chunk: Buffer) => {
                stderr += chunk.toString()
            })
            child.on('error', reject)
            child.on('exit', (code, signal) => {
                // A signal is a shutdown, not an answer: no graph, no fallback.
                if (signal !== null) {
                    reject(new TurboGraphError(args, 1, `killed by ${signal}`))
                    return
                }
                if (code === 0) resolve(stdout)
                else reject(new TurboGraphError(args, code ?? 1, stderr))
            })
        })
    }

    /**
     * Remove the applications from Turbo's workspace graph.
     *
     * THIS IS WHY THE BUILDER MUST NOT SHIP THE APPS' WORKSPACE GLOB. Turbo
     * discovers workspaces from the root manifest, and `turbo watch` (unlike
     * `turbo run`) rebuilds whatever in the graph changes. With `apps/**`
     * present, a package rebuild pulls in the applications that DEPEND on it and
     * `api:build` / `web:build` / `setup:build` run inside this container:
     *
     *     web:build: $ bun --bun scripts/build.ts
     *     web:build: error: Unexpected while resolving package 'handlebars'
     *     web#build:  ERROR  command (/app/apps/web) ... exited (1)
     *
     * Measured on the running stack: 40 workspaces (4 of them applications) and
     * app build lines appearing only AFTER `entering watch mode`. Removing
     * `apps/**` left 36 workspaces, zero applications, and zero app build lines
     * across a real source edit.
     *
     * A `--filter=!./apps/api` does NOT fix this — filters select which tasks to
     * RUN, but dependents of a changed package still enter the graph. The
     * workspace list is the structural lever.
     *
     * The edit is to THIS CONTAINER's manifest only: the builder has its own copy
     * of the repository, and writing it there cannot affect the host or the
     * application containers.
     *
     * ── WHY THIS IS SAFE FOR DISCOVERY ──────────────────────────────────────
     * `WorkspaceScanner` reads the SAME `workspaces.packages` list to decide
     * where workspaces live, so stripping `apps/**` looks like it would make the
     * applications undiscoverable — and it did: a build that applied this edit
     * BEFORE discovery resolved `COMPOSE_PROFILES=all` to nothing and died with
     * `Workspace "(none)" is not part of the repository`.
     *
     * The ordering here is what makes it safe: discovery runs BEFORE this is
     * called, and the scan is cached per root. The scanner also treats the
     * conventional trees as always-scanned, so discovery no longer depends on
     * this list at all — see `WorkspaceScanner.workspaceRoots`.
     *
     * ── WHY IT IS PUBLIC, AND WHY IT RUNS EXACTLY ONCE ──────────────────────
     * This used to be called twice: once from `buildOnce`, and again from
     * `watch`. On a cold stack the two runs are MUTUALLY EXCLUSIVE — the initial
     * build is skipped when the image already published everything — so on a
     * cold start the only call was `watch`'s, which happens AFTER the build
     * marker is written. The applications were therefore already compiling when
     * the first call rewrote the manifest.
     *
     * That rewrite is not cosmetic: `package.json` is part of Turbo's global
     * hash, so changing it after the marker invalidated EVERY entry the image
     * had baked and the watch phase rebuilt all 40 packages from scratch, into
     * the same volume the applications were resolving through:
     *
     *   initial build complete (...)            ← gate opens, apps start
     *   excluded applications from the build graph: apps/**
     *   entering watch mode
     *   · Running build in 40 packages
     *   @n0safe-labs/pkg-build:build: cache miss, executing 9f4839ced0cfb079
     *
     * The apps then failed with `Module not found` for eight packages and a
     * Turbopack error naming a file that existed:
     *
     *   Path packages/transport/orpc/dist/esm/index.mjs could not be resolved
     *   because a component does not exist
     *
     * Moving the call to a single explicit step BEFORE the build makes the
     * manifest constant for the rest of the container's life: `buildOnce` and
     * `watch` now see identical workspace sets, so watch starts warm instead of
     * redoing the build, and nothing rewrites the tree under a compiling app.
     */
    excludeApplicationsFromGraph(root: string): void {
        // The body lives in `stripApplications` because the IMAGE runs the same
        // function before baking its cache (`src/strip-applications.ts`). One
        // implementation is what keeps the bake's graph and this one's identical
        // — a second copy is how the cache became unreachable before.
        const result = stripApplications(root)

        if (result.status === 'stripped') {
            this.logger.info(
                `excluded applications from the build graph: ${result.removed.join(', ')}`
            )
        } else if (result.status === 'failed') {
            this.logger.warn(`${result.reason}; the graph keeps its apps`)
        }
    }

    /**
     * Enter Turbo watch mode. Does not return while healthy.
     *
     * One watcher for the whole union means a change to a shared package
     * rebuilds it once, and every application consuming it sees the new output
     * through the shared volume.
     *
     * ── WHY A RECONCILIATION TIMER ──────────────────────────────────────────
     * `turbo watch` has no post-task hook: a cache hit restores `outputs` while
     * the watcher runs, and the restored `dist/` is a real directory, not the
     * symlink {@link linkOutputs} created. The timer is the only place that can
     * notice and repair it. Every tick is a handful of `lstat`s while the links
     * are correct; a copy happens only for a package that was detached.
     */
    async watch(
        root: string,
        union: readonly UnionMember[],
        outputRoot: string,
        cacheDir: string
    ): Promise<never> {
        const args = [
            'watch',
            'build',
            ...this.cacheFlags(cacheDir),
            ...this.scopeFlags(),
        ]
        this.logger.info(`watch command: turbo ${args.join(' ')}`)

        const reconcile = setInterval(() => {
            try {
                // relinkOutputs logs one summary only when it changed something.
                this.relinkOutputs(root, union, outputRoot)
            } catch (err: unknown) {
                // A transient failure (a build mid-rename) must not take the
                // watcher down; the next tick retries.
                this.logger.warn(
                    `output reconciliation failed, keeping the current tree: ${String(err)}`
                )
            }
        }, RELINK_INTERVAL_MS)

        let result: TurboRunResult | undefined
        let primaryError: unknown
        try {
            result = await this.run(root, args, { watch: true })
        } catch (error) {
            primaryError = error
        } finally {
            clearInterval(reconcile)
            try {
                this.relinkOutputs(root, union, outputRoot, 0)
            } catch (error) {
                this.logger.error(
                    `failed to re-link published output after watch: ${
                        error instanceof Error ? error.message : String(error)
                    }`
                )
            }
        }

        if (primaryError !== undefined) throw primaryError
        throw new BuildFailedError(args, result?.exitCode ?? 1, {
            task: result?.failedTask,
            stderrTail: result?.outputTail,
        })
    }

    /**
     * Keep Turbo's cache out of the repository, in this container only.
     *
     * This is load-bearing, not a preference. A populated cache makes Turbo
     * REPLAY a task by unpacking its tarball into `outputs` — and that unpack
     * replaces each `dist/` symlink with a real directory, silently detaching
     * the package from the shared volume so the applications see stale
     * artifacts. Measured: with the repository cache, 4 packages replayed and
     * publishers dropped from 38 files to 0.
     *
     * A private cache directory fixes it in both modes. `watch` accepts
     * `--cache-dir` but rejects `--force`, and `--no-cache` is accepted yet
     * ignored (tasks still replayed), so the cache directory is the only lever
     * that works for the long-running watch process as well as the initial
     * build.
     */
    private cacheFlags(cacheDir: string): string[] {
        mkdirSync(cacheDir, { recursive: true })
        return [`--cache-dir=${cacheDir}`]
    }

    /**
     * `--filter` flags restricting Turbo to the union.
     *
     * Scoping matters now that the whole repository is present in the container:
     * without it, Turbo would build every workspace, including packages belonging
     * only to applications that are not enabled.
     */
    private scopeFlags(): string[] {
        // ── FILTERS MUST MATCH WHAT THE IMAGE BAKED ──────────────────────────
        // This used to emit one `--filter=./<dir>` per union member (~40 of
        // them). Turbo's task hash includes the resolved task graph, so a
        // different selection gives different hashes and the baked entries can
        // never be reused. The Dockerfile bake uses:
        //
        //   --filter='!./apps/**' --filter='!@n0safe-labs/pkg-build'
        //
        // It builds @n0safe-labs/pkg-build directly first (its own build
        // bootstraps every package build), then excludes it from the parallel
        // bake. Runtime must exclude it too or watch rebuilds pkg-build itself
        // and every other hash differs from the bake. The filters are asserted
        // against both Dockerfile sources in the spec.
        return ['--filter=!./apps/**', '--filter=!@n0safe-labs/pkg-build']
    }

    /**
     * Run Turbo, aggregating its output through the structured logger, and
     * resolve with the exit code.
     *
     * Turbo is invoked as `bun <wrapper>` rather than by executing the wrapper
     * directly, for two measured reasons:
     *
     *  - the wrapper's shebang is `#!/usr/bin/env node`, and Node is installed
     *    neither in the dev images nor on this host, so executing it fails with
     *    exit 127
     *  - the native `@turbo/<platform>` binary is not hoisted under Bun's
     *    isolated linker, so it cannot be reached by path
     *
     * Bun runs the wrapper as-is. `bun x turbo` is not used: it resolves through
     * the package installer, which blocks on an interactive prompt when the
     * version is not cached, and there is no TTY in the container to answer it.
     */
    private run(
        cwd: string,
        args: readonly string[],
        options: { readonly watch?: boolean } = {}
    ): Promise<TurboRunResult> {
        const wrapper = this.turboWrapper(cwd)

        return new Promise((resolve, reject) => {
            const startedAt = Date.now()
            const collector = new TurboOutputCollector(
                {
                    info: (line) => {
                        this.logger.info(line)
                    },
                    debug: (line) => {
                        this.logger.debug(line)
                    },
                    warn: (line) => {
                        this.logger.warn(line)
                    },
                    error: (line) => {
                        this.logger.error(line)
                    },
                },
                { watch: options.watch === true }
            )

            const child = spawn(process.execPath, ['--bun', wrapper, ...args], {
                cwd,
                stdio: ['ignore', 'pipe', 'pipe'],
                env: process.env,
            })

            let tail = ''
            let lineRemainder = ''
            let seenTask: string | undefined
            let settled = false

            const consume = (text: string): void => {
                tail = boundedTail(tail + text)
                const combined = lineRemainder + text
                const lines = combined.split(/\r?\n/)
                lineRemainder = boundedTail(lines.pop() ?? '')
                for (const line of lines) {
                    const task = failedTaskFromOutput(line)
                    if (task !== undefined) seenTask = task
                }
            }

            const pipe = (
                source: NodeJS.ReadableStream | null,
                stream: TurboOutputStream
            ): void => {
                source?.on('data', (chunk: Buffer | string) => {
                    const text =
                        typeof chunk === 'string'
                            ? chunk
                            : chunk.toString('utf8')
                    consume(text)
                    collector.write(text, stream)
                })
            }

            pipe(child.stdout, 'stdout')
            pipe(child.stderr, 'stderr')

            child.on('error', (error) => {
                if (settled) return
                settled = true
                reject(error)
            })

            child.on('close', (code, signal) => {
                if (settled) return
                settled = true
                if (lineRemainder !== '') {
                    const task = failedTaskFromOutput(lineRemainder)
                    if (task !== undefined) seenTask = task
                }
                const failedTask = failedTaskFromOutput(tail) ?? seenTask
                // A signal means something killed it (compose shutdown), which is
                // not a build failure and should not be reported as one.
                const exitCode = signal !== null ? 0 : (code ?? 1)
                collector.finish({
                    exitCode,
                    elapsedMs: Date.now() - startedAt,
                    ...(failedTask !== undefined ? { failedTask } : {}),
                })
                resolve({
                    exitCode,
                    outputTail: tail,
                    ...(failedTask !== undefined ? { failedTask } : {}),
                })
            })
        })
    }

    /** Path of Turbo's CLI wrapper, which Bun executes without Node. */
    private turboWrapper(root: string): string {
        const candidates = [
            join(root, 'node_modules', 'turbo', 'bin', 'turbo'),
            join(root, 'node_modules', '.bin', 'turbo'),
        ]

        for (const candidate of candidates) {
            if (existsSync(candidate)) return candidate
        }

        this.logger.warn(
            `no Turbo under ${root}/node_modules; expecting it on PATH`
        )
        return 'turbo'
    }
}
