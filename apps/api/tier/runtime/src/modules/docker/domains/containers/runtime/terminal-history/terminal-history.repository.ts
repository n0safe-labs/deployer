import { and, asc, desc, eq, gt, lte, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    terminalSessionEvents,
    terminalSessions,
    type TerminalSessionEventRow,
    type TerminalSessionRow,
} from '@deployer/schema/global/runtime/terminal-history'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import { MAX_PERSISTED_TERMINAL_EVENTS_PER_SESSION } from './terminal-redaction'

export type PersistedTerminalSession = {
    readonly sessionId: string
    readonly containerId: string
    readonly nodeId: string | null
    readonly shell: string
    readonly user: string
    readonly workingDir: string
    readonly openedByUserId: string | null
    readonly openedAt: Date
    readonly closedAt: Date | null
    readonly closeReason: string | null
    readonly status: 'open' | 'closed'
    readonly latestSequence: number
}

export type PersistedTerminalEvent = {
    readonly sessionId: string
    readonly sequence: number
    readonly timestamp: Date
    readonly type: 'output' | 'status' | 'error' | 'input' | 'exit'
    readonly data: string
    readonly truncated: boolean
    readonly exitCode: number | null
    readonly redacted: boolean
}

export type TerminalHistoryRepositoryShape = {
    readonly createSession: (
        session: PersistedTerminalSession
    ) => Effect.Effect<void, unknown>
    readonly appendEvent: (
        event: PersistedTerminalEvent
    ) => Effect.Effect<void, unknown>
    readonly closeSession: (input: {
        readonly sessionId: string
        readonly closedAt: Date
        readonly closeReason: string
        readonly latestSequence: number
    }) => Effect.Effect<void, unknown>
    readonly findSession: (
        sessionId: string
    ) => Effect.Effect<PersistedTerminalSession | null, unknown>
    readonly listSessions: (
        containerId: string,
        limit: number
    ) => Effect.Effect<readonly PersistedTerminalSession[], unknown>
    readonly listEvents: (
        sessionId: string,
        options: {
            readonly afterSequence?: number
            readonly limit?: number
        }
    ) => Effect.Effect<readonly PersistedTerminalEvent[], unknown>
}

const toSession = (row: TerminalSessionRow): PersistedTerminalSession => ({
    sessionId: row.sessionId,
    containerId: row.containerId,
    nodeId: row.nodeId,
    shell: row.shell,
    user: row.user,
    workingDir: row.workingDir,
    openedByUserId: row.openedByUserId,
    openedAt: row.openedAt,
    closedAt: row.closedAt,
    closeReason: row.closeReason,
    status: row.status,
    latestSequence: row.latestSequence,
})

const toEvent = (row: TerminalSessionEventRow): PersistedTerminalEvent => ({
    sessionId: row.sessionId,
    sequence: row.sequence,
    timestamp: row.occurredAt,
    type: row.type,
    data: row.data,
    truncated: row.truncated,
    exitCode: row.exitCode,
    redacted: row.redacted,
})

/** Drizzle-backed terminal session/event history store. */
export class DrizzleTerminalHistoryRepository implements TerminalHistoryRepositoryShape {
    constructor(private readonly databaseService: GlobalDatabaseServiceShape) {}

    private get db() {
        return this.databaseService.db
    }

    private run<A>(
        query: (signal: AbortSignal) => Promise<A>
    ): Effect.Effect<A, unknown> {
        return Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                const result = await query(signal)
                signal.throwIfAborted()
                return result
            },
            catch: (cause) => cause,
        })
    }

    createSession(
        session: PersistedTerminalSession
    ): ReturnType<TerminalHistoryRepositoryShape['createSession']> {
        return this.run(async () => {
            await this.db
                .insert(terminalSessions)
                .values(session)
                .onConflictDoNothing({
                    target: terminalSessions.sessionId,
                })
        })
    }

    appendEvent(
        event: PersistedTerminalEvent
    ): ReturnType<TerminalHistoryRepositoryShape['appendEvent']> {
        return this.run(async () => {
            await this.db
                .insert(terminalSessionEvents)
                .values({
                    sessionId: event.sessionId,
                    sequence: event.sequence,
                    occurredAt: event.timestamp,
                    type: event.type,
                    data: event.data,
                    truncated: event.truncated,
                    exitCode: event.exitCode,
                    redacted: event.redacted,
                })
                .onConflictDoNothing({
                    target: [
                        terminalSessionEvents.sessionId,
                        terminalSessionEvents.sequence,
                    ],
                })
            await this.db
                .update(terminalSessions)
                .set({
                    latestSequence: sql`greatest(${terminalSessions.latestSequence}, ${event.sequence})`,
                })
                .where(eq(terminalSessions.sessionId, event.sessionId))
            const pruneBefore =
                event.sequence - MAX_PERSISTED_TERMINAL_EVENTS_PER_SESSION
            if (pruneBefore > 0) {
                await this.db
                    .delete(terminalSessionEvents)
                    .where(
                        and(
                            eq(
                                terminalSessionEvents.sessionId,
                                event.sessionId
                            ),
                            lte(terminalSessionEvents.sequence, pruneBefore)
                        )
                    )
            }
        })
    }

    closeSession(input: {
        readonly sessionId: string
        readonly closedAt: Date
        readonly closeReason: string
        readonly latestSequence: number
    }): ReturnType<TerminalHistoryRepositoryShape['closeSession']> {
        return this.run(async () => {
            await this.db
                .update(terminalSessions)
                .set({
                    status: 'closed',
                    closedAt: input.closedAt,
                    closeReason: input.closeReason,
                    latestSequence: sql`greatest(${terminalSessions.latestSequence}, ${input.latestSequence})`,
                })
                .where(eq(terminalSessions.sessionId, input.sessionId))
        })
    }

    findSession(
        sessionId: string
    ): ReturnType<TerminalHistoryRepositoryShape['findSession']> {
        return this.run(async () => {
            const [row] = await this.db
                .select()
                .from(terminalSessions)
                .where(eq(terminalSessions.sessionId, sessionId))
                .limit(1)
            return row === undefined ? null : toSession(row)
        })
    }

    listSessions(
        containerId: string,
        limit: number
    ): ReturnType<TerminalHistoryRepositoryShape['listSessions']> {
        const bounded = Math.max(1, Math.min(100, Math.trunc(limit)))
        return this.run(async () => {
            const rows = await this.db
                .select()
                .from(terminalSessions)
                .where(eq(terminalSessions.containerId, containerId))
                .orderBy(desc(terminalSessions.openedAt))
                .limit(bounded)
            return rows.map(toSession)
        })
    }

    listEvents(
        sessionId: string,
        options: {
            readonly afterSequence?: number
            readonly limit?: number
        }
    ): ReturnType<TerminalHistoryRepositoryShape['listEvents']> {
        const afterSequence = Math.max(0, options.afterSequence ?? 0)
        const limit = Math.max(1, Math.min(500, options.limit ?? 200))
        return this.run(async () => {
            const rows = await this.db
                .select()
                .from(terminalSessionEvents)
                .where(
                    and(
                        eq(terminalSessionEvents.sessionId, sessionId),
                        gt(terminalSessionEvents.sequence, afterSequence)
                    )
                )
                .orderBy(asc(terminalSessionEvents.sequence))
                .limit(limit)
            return rows.map(toEvent)
        })
    }
}

export class TerminalHistoryRepository extends Context.Service<
    TerminalHistoryRepository,
    TerminalHistoryRepositoryShape
>()('runtime/TerminalHistoryRepository') {}
