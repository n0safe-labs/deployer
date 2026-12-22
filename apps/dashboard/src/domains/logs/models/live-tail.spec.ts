import { describe, expect, it } from 'vitest'

import {
    LOG_TAIL_MAX_LINES,
    LOG_TAIL_RECONNECT_ATTEMPTS,
    advanceLogTailCursor,
    appendLogTailLines,
    compareLogTailCursors,
    initialLogTailState,
    liveTailStatus,
    logTailCursorOf,
    logTailLineView,
    logTailReducer,
    logTailStreamQuery,
    nextLogTailReconnect,
} from './live-tail'

interface Row {
    readonly id: string
    readonly occurredAt: string
    readonly message: string
}

const row = (id: string, at: string, message = id): Row => ({
    id,
    occurredAt: at,
    message,
})

const line = (id: string, at: string) => ({
    id,
    occurredAt: at,
    serviceId: '11111111-1111-4111-8111-111111111111',
    containerId: 'c',
    containerName: 'api-1',
    nodeId: null,
    deploymentId: null,
    projectId: null,
    environment: 'production',
    stream: 'stdout' as const,
    level: 'info' as const,
    message: 'hello',
})

describe('log tail ring buffer', () => {
    it('deduplicates by line id and keeps the newest copy', () => {
        const previous = [
            row('a', '2026-12-09T10:00:00.000Z', 'queued'),
            row('b', '2026-12-09T10:00:01.000Z'),
        ]
        const incoming = [
            row('a', '2026-12-09T10:00:00.000Z', 'completed'),
            row('c', '2026-12-09T10:00:02.000Z'),
        ]

        expect(appendLogTailLines(previous, incoming, 10)).toEqual([
            row('a', '2026-12-09T10:00:00.000Z', 'completed'),
            row('b', '2026-12-09T10:00:01.000Z'),
            row('c', '2026-12-09T10:00:02.000Z'),
        ])
    })

    it('bounds the window to the newest lines', () => {
        const previous = [
            row('a', '2026-12-09T10:00:00.000Z'),
            row('b', '2026-12-09T10:00:01.000Z'),
        ]
        const incoming = [row('c', '2026-12-09T10:00:02.000Z')]

        expect(
            appendLogTailLines(previous, incoming, 2).map((r) => r.id)
        ).toEqual(['b', 'c'])
        expect(LOG_TAIL_MAX_LINES).toBe(5_000)
    })

    it('preserves scrollback order while appending a new line', () => {
        const scrollback = [
            row('old-1', '2026-12-09T09:00:00.000Z'),
            row('old-2', '2026-12-09T09:05:00.000Z'),
        ]
        const merged = appendLogTailLines(scrollback, [
            row('new-1', '2026-12-09T10:00:00.000Z'),
        ])
        expect(merged.map((r) => r.id)).toEqual(['old-1', 'old-2', 'new-1'])
    })
})

describe('log tail cursor', () => {
    it('advances to the last emitted line using occurredAt and id', () => {
        const first = logTailCursorOf(row('b', '2026-12-09T10:00:00.000Z'))
        const next = advanceLogTailCursor(
            first,
            row('c', '2026-12-09T10:00:01.000Z')
        )
        expect(next).toEqual({
            occurredAt: '2026-12-09T10:00:01.000Z',
            id: 'c',
        })
    })

    it('breaks equal timestamps by id and never rewinds on replay', () => {
        const current = logTailCursorOf(row('b', '2026-12-09T10:00:00.000Z'))
        expect(
            compareLogTailCursors(
                row('a', '2026-12-09T10:00:00.000Z'),
                row('b', '2026-12-09T10:00:00.000Z')
            )
        ).toBeLessThan(0)
        expect(
            advanceLogTailCursor(current, row('a', '2026-12-09T10:00:00.000Z'))
        ).toBe(current)
        expect(
            advanceLogTailCursor(current, row('c', '2026-12-09T10:00:00.000Z'))
        ).toEqual({ occurredAt: '2026-12-09T10:00:00.000Z', id: 'c' })
    })
})

describe('log tail stream query', () => {
    const since = new Date('2026-12-09T09:00:00.000Z')
    const now = new Date('2026-12-09T10:00:00.000Z')
    const base = {
        projectId: '',
        serviceIds: [],
        environment: ' ',
        deploymentId: '',
        levels: [],
        streams: [],
        search: '',
        since,
        cursor: null,
        follow: true,
        now,
    }

    it('resumes from the cursor with after and afterId', () => {
        const query = logTailStreamQuery({
            ...base,
            projectId: 'proj-1',
            serviceIds: ['svc-1'],
            levels: ['error'],
            streams: ['stderr'],
            search: 'timeout',
            cursor: {
                occurredAt: '2026-12-09T09:59:59.000Z',
                id: 'line-9',
            },
        })
        expect(query).toMatchObject({
            projectId: 'proj-1',
            serviceIds: ['svc-1'],
            levels: ['error'],
            streams: ['stderr'],
            search: 'timeout',
            since,
            after: new Date('2026-12-09T09:59:59.000Z'),
            afterId: 'line-9',
            follow: true,
            limit: 300,
        })
        expect(query).not.toHaveProperty('environment')
    })

    it('starts a fresh live tail at now when no scrollback exists', () => {
        expect(logTailStreamQuery(base)).toMatchObject({
            after: now,
            follow: true,
        })
        expect(
            logTailStreamQuery({ ...base, follow: false })
        ).not.toHaveProperty('after')
    })
})

describe('log tail lifecycle model', () => {
    it('pauses and resumes with follow state', () => {
        const paused = logTailReducer(initialLogTailState(), {
            type: 'follow',
            follow: false,
        })
        expect(paused.follow).toBe(false)
        expect(liveTailStatus(paused)).toEqual({ tone: 'idle', word: 'Paused' })

        const catchingUp = logTailReducer(paused, { type: 'connecting' })
        expect(liveTailStatus(catchingUp)).toEqual({
            tone: 'idle',
            word: 'Catching up',
        })
        const caughtUp = logTailReducer(catchingUp, { type: 'end' })
        expect(liveTailStatus(caughtUp)).toEqual({
            tone: 'idle',
            word: 'Caught up',
        })

        const resumed = logTailReducer(caughtUp, {
            type: 'follow',
            follow: true,
        })
        const live = logTailReducer(logTailReducer(resumed, { type: 'open' }), {
            type: 'line',
        })
        expect(live.follow).toBe(true)
        expect(liveTailStatus(live)).toEqual({
            tone: 'live',
            word: 'Live tail',
        })
    })

    it('reports reconnecting, failure and not checked states honestly', () => {
        const connecting = logTailReducer(initialLogTailState(), {
            type: 'connecting',
        })
        expect(liveTailStatus(connecting)).toEqual({
            tone: 'idle',
            word: 'Connecting',
        })

        const reconnecting = logTailReducer(connecting, {
            type: 'disconnect',
            message: 'socket dropped',
        })
        expect(reconnecting.phase).toBe('reconnecting')
        expect(reconnecting.error).toBe('socket dropped')
        expect(liveTailStatus(reconnecting)).toEqual({
            tone: 'motion',
            word: 'Reconnecting',
        })

        const failed = logTailReducer(reconnecting, {
            type: 'failed',
            message: 'socket dropped',
        })
        expect(liveTailStatus(failed)).toEqual({
            tone: 'fault',
            word: 'Stream stopped',
        })
        expect(
            liveTailStatus(initialLogTailState(), { enabled: false })
        ).toEqual({ tone: 'idle', word: 'Not checked' })
    })

    it('bounds reconnect attempts with exponential backoff', () => {
        expect(nextLogTailReconnect(0)).toEqual({
            retry: true,
            attempt: 1,
            delayMs: 1_000,
        })
        expect(nextLogTailReconnect(1)).toEqual({
            retry: true,
            attempt: 2,
            delayMs: 2_000,
        })
        expect(nextLogTailReconnect(LOG_TAIL_RECONNECT_ATTEMPTS)).toEqual({
            retry: false,
            attempt: LOG_TAIL_RECONNECT_ATTEMPTS,
            delayMs: 0,
        })
    })

    it('maps a stream line to the explorer display shape with resolved name', () => {
        const names = new Map([['11111111-1111-4111-8111-111111111111', 'api']])
        expect(
            logTailLineView(line('l1', '2026-12-09T10:00:00.000Z'), names)
        ).toMatchObject({
            serviceName: 'api',
            nodeName: null,
            message: 'hello',
        })
    })
})
