/**
 * The terminal sessions of containers: opening a shell on the engine, streaming its output, sending input and closing
 * it. The sessions are live state (a stream, a replay subject and a retain timer each), kept in one manager that the
 * Effect service holds as a singleton; the manager takes the engine the session is opened on.
 */
import { randomUUID } from 'node:crypto'

import { Logger } from '@nestjs/common'
import { Effect, PubSub, Stream } from 'effect'

import {
    dockerTerminalProfileSchema,
    type DockerTerminalProfile,
} from '@deployer/contracts-entities'
import type { DockerEngineShape } from '@deployer/docker'
import {
    DOCKER_CONTAINER_TERMINAL_RESIZE_MAX_COLS,
    DOCKER_CONTAINER_TERMINAL_RESIZE_MAX_ROWS,
    DOCKER_CONTAINER_TERMINAL_RESIZE_MIN_COLS,
    DOCKER_CONTAINER_TERMINAL_RESIZE_MIN_ROWS,
    type DockerContainerTerminalCloseBodyInput,
    type DockerContainerTerminalInputBodyInput,
    type DockerContainerTerminalOpenBodyInput,
    type DockerContainerTerminalResizeBodyInput,
    type DockerContainerTerminalStreamQueryInput,
} from '@deployer/runtime-contracts/modules/docker/containers/shared'

import {
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../../../core/runtime.errors'
import { execInContainer } from '../container-exec'
import {
    TERMINAL_SESSION_IDLE_TIMEOUT_MS,
    TERMINAL_SESSION_RETAIN_MS,
    emitTerminalEvent,
    escapeShellArg,
    formatError,
    isReadWriteStream,
    isRecoverableAttachError,
    normalizeContainerPath,
    openTerminalStream,
    resolveContainerWorkingDir,
    toTerminalChunk,
    type TerminalSession,
    type TerminalSessionEvent,
} from '../container-runtime-helpers/container-runtime-helpers'
import {
    boundTerminalHistoryData,
    redactTerminalSecrets,
} from '../terminal-history/terminal-redaction'

import type {
    PersistedTerminalEvent,
    PersistedTerminalSession,
} from '../terminal-history/terminal-history.repository'


/** Promise-facing persistence port injected into the manager (live or test). */
export type TerminalHistoryPersistencePort = {
    readonly createSession: (session: PersistedTerminalSession) => Promise<void>
    readonly appendEvent: (event: PersistedTerminalEvent) => Promise<void>
    readonly closeSession: (input: {
        readonly sessionId: string
        readonly closedAt: Date
        readonly closeReason: string
        readonly latestSequence: number
    }) => Promise<void>
}

type ResizableTerminalStream = {
    resize?: (size: { cols: number; rows: number }) => void
    setWindow?: (rows: number, cols: number) => void
}

function asResizableTerminalStream(
    stream: unknown
): ResizableTerminalStream | null {
    return typeof stream === 'object' && stream !== null ? stream : null
}

type TerminalSessionManagerOptions = {
    readonly persistence?: TerminalHistoryPersistencePort
    readonly logger?: Pick<Logger, 'warn'>
}

export class TerminalSessionManager {
    private readonly terminalSessions = new Map<string, TerminalSession>()
    private readonly terminalSessionCleanupTimers = new Map<
        string,
        ReturnType<typeof setTimeout>
    >()
    private readonly terminalIdleTimers = new Map<
        string,
        ReturnType<typeof setTimeout>
    >()
    private readonly persistQueues = new Map<string, Promise<void>>()
    private readonly persistence?: TerminalHistoryPersistencePort
    private readonly logger = new Logger(TerminalSessionManager.name)

    constructor(options: TerminalSessionManagerOptions = {}) {
        this.persistence = options.persistence
        if (options.logger !== undefined) {
            this.logger = options.logger as Logger
        }
    }

    private enqueuePersistence(
        sessionId: string,
        operation: () => Promise<void>
    ): void {
        if (this.persistence === undefined) return
        const previous = this.persistQueues.get(sessionId) ?? Promise.resolve()
        const next = previous.then(operation).catch((error: unknown) => {
            // History is durable replay evidence, never a reason to break the live shell.
            this.logger.warn(
                `Terminal history persistence failed for session '${sessionId}': ${
                    error instanceof Error ? error.message : String(error)
                }`
            )
        })
        this.persistQueues.set(sessionId, next)
    }

    private emit(
        session: TerminalSession,
        type: TerminalSessionEvent['type'],
        data: string
    ): void {
        emitTerminalEvent(session, type, data, (stored) => {
            const bounded = boundTerminalHistoryData(stored.data)
            this.enqueuePersistence(session.sessionId, async () => {
                await this.persistence?.appendEvent({
                    sessionId: session.sessionId,
                    sequence: stored.sequence,
                    timestamp: new Date(stored.timestamp),
                    type: stored.type,
                    data: bounded.text,
                    truncated: bounded.truncated,
                    exitCode: null,
                    redacted: bounded.redacted,
                })
            })
        })
    }

    private persistInputEvent(session: TerminalSession, input: string): void {
        session.eventSequence += 1
        const sequence = session.eventSequence
        const bounded = boundTerminalHistoryData(input)
        this.enqueuePersistence(session.sessionId, async () => {
            await this.persistence?.appendEvent({
                sessionId: session.sessionId,
                sequence,
                timestamp: new Date(),
                type: 'input',
                data: bounded.text,
                truncated: bounded.truncated,
                exitCode: null,
                redacted: bounded.redacted,
            })
        })
    }

    /** The sessions this replica holds, open or retained for replay: the keys it announces on the mesh. */
    sessionIds(): string[] {
        return [...this.terminalSessions.keys()]
    }

    shutdown(): void {
        // 1. Destroy active streams and shut down each session's PubSub
        for (const session of this.terminalSessions.values()) {
            try {
                if (session.stream) {
                    session.stream.destroy()
                }
            } catch {
                // Ignore — the stream may already be closed/errored.
            }
            session.stream = null
            try {
                // `PubSub.shutdown` is the `complete()` equivalent: it ends every
                // subscriber's stream. Idempotent, so re-shutting-down is safe.
                Effect.runSync(PubSub.shutdown(session.events))
            } catch {
                // Ignore — the PubSub may already be shut down.
            }
        }

        // 2. Clear every per-session retain and idle timer
        for (const timer of this.terminalSessionCleanupTimers.values()) {
            clearTimeout(timer)
        }
        for (const timer of this.terminalIdleTimers.values()) {
            clearTimeout(timer)
        }

        for (const session of this.terminalSessions.values()) {
            if (!session.closed) {
                this.persistClose(session, 'runtime_shutdown')
            }
        }

        this.terminalSessionCleanupTimers.clear()
        this.terminalIdleTimers.clear()
        this.terminalSessions.clear()
    }

    private persistClose(session: TerminalSession, reason: string): void {
        const closedAt = new Date()
        const latestSequence = session.eventSequence
        this.enqueuePersistence(session.sessionId, async () => {
            await this.persistence?.closeSession({
                sessionId: session.sessionId,
                closedAt,
                closeReason: reason,
                latestSequence,
            })
        })
    }

    private emitExitEvent(
        session: TerminalSession,
        closeReason: string,
        exitCode: number | null
    ): void {
        session.eventSequence += 1
        const sequence = session.eventSequence
        this.enqueuePersistence(session.sessionId, async () => {
            await this.persistence?.appendEvent({
                sessionId: session.sessionId,
                sequence,
                timestamp: new Date(),
                type: 'exit',
                data: redactTerminalSecrets(closeReason).text,
                truncated: false,
                exitCode,
                redacted: redactTerminalSecrets(closeReason).redacted,
            })
            await this.persistence?.closeSession({
                sessionId: session.sessionId,
                closedAt: new Date(),
                closeReason,
                latestSequence: sequence,
            })
        })
    }

    openContainerTerminalSession(
        input: DockerContainerTerminalOpenBodyInput,
        engine: DockerEngineShape
    ) {
        const shell = input.shell ?? 'sh'
        const user = input.user ?? 'root'
        const workingDir = normalizeContainerPath(input.workingDir ?? '/')
        const openedAt = new Date().toISOString()
        const sessionId = randomUUID()

        const profiles: DockerTerminalProfile[] = [
            dockerTerminalProfileSchema.parse({
                shell,
                user,
                workingDir,
                recommended: true,
            }),
            dockerTerminalProfileSchema.parse({
                shell: shell === 'sh' ? 'bash' : 'sh',
                user,
                workingDir,
                recommended: false,
            }),
        ]

        // `replay: 200` is the ReplaySubject(200) this replaced: a late subscriber still
        // sees the last 200 events. Created synchronously because the session object is
        // built here and every later publish is fire-and-forget.
        const events = Effect.runSync(
            PubSub.unbounded<TerminalSessionEvent>({ replay: 200 })
        )

        const session: TerminalSession = {
            sessionId,
            containerId: input.containerId,
            shell,
            user,
            workingDir,
            profiles,
            openedAt,
            events,
            eventSequence: 0,
            eventHistory: [],
            engine,
            stream: null,
            mode: 'stream',
            queue: Promise.resolve(),
            attachPromise: null,
            closed: false,
        }

        this.terminalSessions.set(sessionId, session)

        this.enqueuePersistence(sessionId, async () => {
            await this.persistence?.createSession({
                sessionId,
                containerId: input.containerId,
                nodeId: null,
                shell,
                user,
                workingDir,
                openedByUserId: null,
                openedAt: new Date(openedAt),
                closedAt: null,
                closeReason: null,
                status: 'open',
                latestSequence: 0,
            })
        })

        this.emit(
            session,
            'status',
            `Opening terminal session on ${input.containerId}...`
        )
        session.attachPromise = this.initializeTerminalSession(session)
        this.armIdleTimer(session)

        return {
            sessionId,
            containerId: input.containerId,
            shell,
            user,
            workingDir,
            profiles,
            openedAt,
        }
    }

    streamContainerTerminalSession(
        input: DockerContainerTerminalStreamQueryInput
    ) {
        const session = this.getTerminalSessionOrThrow(input.sessionId)
        return Stream.fromPubSub(session.events)
    }

    listContainerTerminalSessionEvents(input: {
        sessionId: string
        afterSequence?: number
    }) {
        const session = this.getTerminalSessionOrThrow(input.sessionId)
        const afterSequence = input.afterSequence ?? 0

        return {
            sessionId: session.sessionId,
            generatedAt: new Date().toISOString(),
            closed: session.closed,
            latestSequence: session.eventSequence,
            events: session.eventHistory.filter(
                (event) => event.sequence > afterSequence
            ),
        }
    }

    /** Resize the PTY when the retained exec stream supports it; otherwise refuse typed. */
    resizeContainerTerminalSession(
        input: DockerContainerTerminalResizeBodyInput
    ): Promise<{ readonly ok: true; readonly timestamp: string }> {
        return Promise.resolve().then(() => {
            if (
                !Number.isInteger(input.cols) ||
                input.cols < DOCKER_CONTAINER_TERMINAL_RESIZE_MIN_COLS ||
                input.cols > DOCKER_CONTAINER_TERMINAL_RESIZE_MAX_COLS
            ) {
                throw new RuntimeInvalid({
                    reason: `Invalid terminal width '${String(input.cols)}': cols must be an integer in ${String(DOCKER_CONTAINER_TERMINAL_RESIZE_MIN_COLS)}..${String(DOCKER_CONTAINER_TERMINAL_RESIZE_MAX_COLS)}.`,
                })
            }
            if (
                !Number.isInteger(input.rows) ||
                input.rows < DOCKER_CONTAINER_TERMINAL_RESIZE_MIN_ROWS ||
                input.rows > DOCKER_CONTAINER_TERMINAL_RESIZE_MAX_ROWS
            ) {
                throw new RuntimeInvalid({
                    reason: `Invalid terminal height '${String(input.rows)}': rows must be an integer in ${String(DOCKER_CONTAINER_TERMINAL_RESIZE_MIN_ROWS)}..${String(DOCKER_CONTAINER_TERMINAL_RESIZE_MAX_ROWS)}.`,
                })
            }
            const session = this.getTerminalSessionOrThrow(input.sessionId)
            if (session.closed) {
                throw new RuntimeNotFound({
                    reason: `Terminal session '${input.sessionId}' is closed`,
                })
            }
            const stream = asResizableTerminalStream(session.stream)
            if (stream === null) {
                throw new RuntimeInvalid({
                    reason: `Terminal resize is unavailable: missing capability docker-exec-resize (Docker exec transport exposes no resize/setWindow handle without a packages/docker change). Session '${input.sessionId}' was not resized. Manual path: run 'stty rows ${String(input.rows)} cols ${String(input.cols)}' inside the shell.`,
                })
            }
            if (
                typeof stream.resize !== 'function' &&
                typeof stream.setWindow !== 'function'
            ) {
                throw new RuntimeInvalid({
                    reason: `Terminal resize is unavailable: missing capability docker-exec-resize (Docker exec transport exposes no resize/setWindow handle without a packages/docker change). Session '${input.sessionId}' was not resized. Manual path: run 'stty rows ${String(input.rows)} cols ${String(input.cols)}' inside the shell.`,
                })
            }
            try {
                if (typeof stream.resize === 'function') {
                    stream.resize({ cols: input.cols, rows: input.rows })
                } else {
                    stream.setWindow?.(input.rows, input.cols)
                }
            } catch (error) {
                throw new RuntimeInvalid({
                    reason: `Terminal resize failed for session '${input.sessionId}': ${formatError(error)}`,
                })
            }
            return {
                ok: true as const,
                timestamp: new Date().toISOString(),
            }
        })
    }

    async sendContainerTerminalInput(
        input: DockerContainerTerminalInputBodyInput
    ) {
        const session = this.getTerminalSessionOrThrow(input.sessionId)
        if (session.closed) {
            throw new RuntimeNotFound({
                reason: `Terminal session '${input.sessionId}' not found`,
            })
        }
        this.persistInputEvent(session, input.input)

        session.queue = session.queue
            .then(async () => {
                if (session.attachPromise) {
                    await session.attachPromise
                }

                await this.writeTerminalInput(session, input.input)
            })
            .catch((error: unknown) => {
                this.emit(session, 'error', formatError(error))
            })

        await session.queue
        this.armIdleTimer(session)

        return {
            ok: true as const,
            timestamp: new Date().toISOString(),
        }
    }

    closeContainerTerminalSession(
        input: DockerContainerTerminalCloseBodyInput
    ) {
        const session = this.getTerminalSessionOrThrow(input.sessionId)
        if (session.closed) {
            return {
                ok: true as const,
                timestamp: new Date().toISOString(),
            }
        }

        this.finalizeTerminalSession(session, {
            statusMessage: 'Session closed',
            destroyStream: true,
        })

        return {
            ok: true as const,
            timestamp: new Date().toISOString(),
        }
    }

    private async attachTerminalStream(
        session: TerminalSession
    ): Promise<'stream' | 'command'> {
        const exec = session.engine.exec

        let rawStream: unknown
        try {
            rawStream = await openTerminalStream(exec, session, true)
        } catch (error) {
            if (isRecoverableAttachError(error)) {
                this.emit(
                    session,
                    'status',
                    'Interactive terminal attach failed; retrying with compatibility transport...'
                )

                try {
                    rawStream = await openTerminalStream(exec, session, false)
                } catch (fallbackError) {
                    this.emit(
                        session,
                        'status',
                        'Interactive terminal transport unavailable; switched to compatibility command mode'
                    )
                    this.emit(session, 'error', formatError(fallbackError))
                    return 'command'
                }
            } else {
                throw error
            }
        }

        if (!isReadWriteStream(rawStream)) {
            this.emit(
                session,
                'status',
                'Interactive terminal stream unavailable; switched to command mode'
            )
            return 'command'
        }

        if (session.closed) {
            try {
                rawStream.destroy()
            } catch {
                // Ignore stream destruction errors when session already closed.
            }

            return 'command'
        }

        session.stream = rawStream

        this.emit(
            session,
            'status',
            `Connected to ${session.containerId} as ${session.user} (${session.shell})`
        )

        rawStream.on('data', (chunk) => {
            const data = toTerminalChunk(chunk)
            if (data.length === 0) {
                return
            }

            this.armIdleTimer(session)
            this.emit(session, 'output', data)
        })

        rawStream.on('error', (error) => {
            this.finalizeTerminalSession(session, {
                errorMessage: formatError(error),
                statusMessage: 'Terminal stream error',
                destroyStream: false,
            })
        })

        rawStream.on('end', () => {
            this.finalizeTerminalSession(session, {
                statusMessage: 'Shell exited',
                destroyStream: false,
            })
        })

        rawStream.on('close', () => {
            this.finalizeTerminalSession(session, {
                statusMessage: 'Shell closed',
                destroyStream: false,
            })
        })

        return 'stream'
    }

    private async initializeTerminalSession(
        session: TerminalSession
    ): Promise<void> {
        try {
            const mode = await this.attachTerminalStream(session)
            session.mode = mode
        } catch (error) {
            this.finalizeTerminalSession(session, {
                errorMessage: formatError(error),
                statusMessage: 'Failed to open shell session',
                destroyStream: true,
            })
        } finally {
            session.attachPromise = null
        }
    }

    private async writeTerminalInput(
        session: TerminalSession,
        input: string
    ): Promise<void> {
        if (input.length === 0) {
            return
        }

        if (session.mode === 'command') {
            await this.executeCommandModeInput(session, input)
            return
        }

        if (!session.stream) {
            throw new RuntimeNotFound({
                reason: `Terminal session '${session.sessionId}' is not active`,
            })
        }

        const stream = session.stream

        await new Promise<void>((resolve, reject) => {
            stream.write(input, (error) => {
                if (error) {
                    reject(error)
                    return
                }

                resolve()
            })
        })
    }

    private async executeCommandModeInput(
        session: TerminalSession,
        input: string
    ): Promise<void> {
        const commands = input
            .replace(/\r/g, '')
            .split('\n')
            .map((line) => line.trim())
            .filter((line) => line.length > 0)

        if (commands.length === 0) {
            return
        }

        for (const command of commands) {
            if (command === 'exit' || command === 'logout') {
                this.finalizeTerminalSession(session, {
                    statusMessage: 'Shell exited',
                    destroyStream: false,
                })
                return
            }

            this.emit(session, 'status', `$ ${command}`)

            const handledBuiltin = await this.handleCommandModeBuiltin(
                session,
                command
            )
            if (handledBuiltin) {
                continue
            }

            const commandWithWorkingDir = `cd ${escapeShellArg(session.workingDir)} && ${command}`

            try {
                const { output } = await execInContainer(
                    session.engine,
                    session.containerId,
                    ['sh', '-lc', commandWithWorkingDir]
                )

                if (output.length > 0) {
                    this.emit(session, 'output', output)
                }
            } catch (error) {
                this.emit(session, 'error', formatError(error))
            }
        }
    }

    private async handleCommandModeBuiltin(
        session: TerminalSession,
        command: string
    ): Promise<boolean> {
        const cdMatch = /^cd(?:\s+(.+))?$/u.exec(command)
        if (!cdMatch) {
            return false
        }

        const requestedTarget = (cdMatch[1] ?? '~').trim()
        const resolvedTarget = resolveContainerWorkingDir(
            session,
            requestedTarget
        )

        try {
            await this.assertContainerDirectoryExists(
                session.engine,
                session.containerId,
                resolvedTarget
            )
            session.workingDir = resolvedTarget
            this.emit(session, 'status', `cwd: ${session.workingDir}`)
        } catch {
            this.emit(
                session,
                'error',
                `cd: ${requestedTarget || '~'}: No such file or directory`
            )
        }

        return true
    }

    private async assertContainerDirectoryExists(
        engine: DockerEngineShape,
        containerId: string,
        directory: string
    ): Promise<void> {
        await execInContainer(engine, containerId, [
            'sh',
            '-lc',
            `test -d ${escapeShellArg(directory)}`,
        ])
    }

    /**
     * (Re)arms the idle timer for `session`. Restarting on activity is what keeps a
     * watched stream alive: only a session with no input AND no output is idle.
     */
    private armIdleTimer(session: TerminalSession): void {
        if (session.closed) return
        const existing = this.terminalIdleTimers.get(session.sessionId)
        if (existing) {
            clearTimeout(existing)
        }
        const timer = setTimeout(() => {
            this.terminalIdleTimers.delete(session.sessionId)
            this.finalizeTerminalSession(session, {
                statusMessage: 'Session closed after inactivity',
                destroyStream: true,
            })
        }, TERMINAL_SESSION_IDLE_TIMEOUT_MS)
        // A pending shell must not hold the process open.
        timer.unref()
        this.terminalIdleTimers.set(session.sessionId, timer)
    }

    /** Runs `command` in the container; a non-zero exit is a failure carrying the output. */
    private finalizeTerminalSession(
        session: TerminalSession,
        options: {
            statusMessage: string
            errorMessage?: string
            destroyStream: boolean
        }
    ): void {
        if (session.closed) {
            return
        }

        session.closed = true

        if (options.errorMessage) {
            this.emit(session, 'error', options.errorMessage)
        }

        this.emit(session, 'status', options.statusMessage)
        this.emitExitEvent(
            session,
            options.errorMessage ?? options.statusMessage,
            null
        )

        if (options.destroyStream && session.stream) {
            try {
                session.stream.destroy()
            } catch {
                // Ignore stream destruction errors during teardown.
            }
        }

        session.stream = null
        Effect.runSync(PubSub.shutdown(session.events))

        const idleTimer = this.terminalIdleTimers.get(session.sessionId)
        if (idleTimer) {
            clearTimeout(idleTimer)
            this.terminalIdleTimers.delete(session.sessionId)
        }

        const existingTimer = this.terminalSessionCleanupTimers.get(
            session.sessionId
        )
        if (existingTimer) {
            clearTimeout(existingTimer)
        }

        const cleanupTimer = setTimeout(() => {
            this.terminalSessionCleanupTimers.delete(session.sessionId)
            this.terminalSessions.delete(session.sessionId)
        }, TERMINAL_SESSION_RETAIN_MS)

        this.terminalSessionCleanupTimers.set(session.sessionId, cleanupTimer)
    }

    private getTerminalSessionOrThrow(sessionId: string): TerminalSession {
        const session = this.terminalSessions.get(sessionId)
        if (!session) {
            throw new RuntimeNotFound({
                reason: `Terminal session '${sessionId}' not found`,
            })
        }

        return session
    }
}
