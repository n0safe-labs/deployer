import { describe, expect, it } from 'vitest'

import {
    canLoadOlder,
    filterLogLinesByNode,
    logLineNodeLabel,
    logNodeOptions,
    logStreamStatus,
    MAX_LOG_LINES,
} from './observability-logs.model'

describe('logStreamStatus', () => {
    it('reports Paused when the operator stopped the stream', () => {
        expect(
            logStreamStatus({
                paused: true,
                streaming: true,
                retrying: true,
                error: 'connection reset',
            })
        ).toEqual({ tone: 'idle', word: 'Paused' })
    })

    it('reports Stream stopped when the retries gave up', () => {
        expect(
            logStreamStatus({
                paused: false,
                streaming: false,
                retrying: false,
                error: 'connection reset',
            })
        ).toEqual({ tone: 'fault', word: 'Stream stopped' })
    })

    it('reports Reconnecting while a retry is scheduled', () => {
        expect(
            logStreamStatus({
                paused: false,
                streaming: false,
                retrying: true,
                error: 'connection reset',
            })
        ).toEqual({ tone: 'motion', word: 'Reconnecting' })
    })

    it('reports Streaming once connected', () => {
        expect(
            logStreamStatus({
                paused: false,
                streaming: true,
                retrying: false,
                error: null,
            })
        ).toEqual({ tone: 'live', word: 'Streaming' })
    })

    it('reports Connecting before the first connection', () => {
        expect(
            logStreamStatus({
                paused: false,
                streaming: false,
                retrying: false,
                error: null,
            })
        ).toEqual({ tone: 'idle', word: 'Connecting' })
    })
})

describe('canLoadOlder', () => {
    it('is false without a cursor', () => {
        expect(canLoadOlder(null, 10)).toBe(false)
    })

    it('is false at the cap even with a cursor', () => {
        expect(canLoadOlder('2026-01-01T00:00:00.000Z', MAX_LOG_LINES)).toBe(
            false
        )
    })

    it('is true below the cap with a cursor', () => {
        expect(canLoadOlder('2026-01-01T00:00:00.000Z', 10)).toBe(true)
    })
})

describe('log node attribution and selector', () => {
    const lines = [
        { nodeId: 'node-a', nodeName: 'alpha' },
        { nodeId: 'node-a', nodeName: 'alpha' },
        { nodeId: 'node-b', nodeName: null },
        { nodeId: null, nodeName: null },
    ]

    it('labels a node line without inventing a label for unknown rows', () => {
        expect(logLineNodeLabel({ nodeId: 'node-a', nodeName: 'alpha' })).toBe(
            'alpha'
        )
        expect(logLineNodeLabel({ nodeId: 'node-b', nodeName: null })).toBe(
            'node-b'
        )
        expect(logLineNodeLabel({ nodeId: null, nodeName: null })).toBeNull()
    })

    it('builds distinct node options and filters local vs unknown rows', () => {
        expect(logNodeOptions(lines)).toEqual([
            { value: 'node-a', label: 'alpha' },
            { value: 'node-b', label: 'node-b' },
        ])
        expect(filterLogLinesByNode(lines, 'node-a')).toHaveLength(2)
        expect(filterLogLinesByNode(lines, 'node-b')).toHaveLength(1)
        expect(filterLogLinesByNode(lines, '')).toHaveLength(4)
        expect(filterLogLinesByNode(lines, 'node-c')).toEqual([])
    })
})
