import { describe, expect, it } from 'vitest'

import {
    eventNodeLabel,
    nodeHistoryLabel,
    provenanceDetailText,
    taskEventKindLabel,
    taskHistorySinceIso,
    taskSourceLabel,
    taskStateTransition,
} from './task-history-model'

describe('node history labels', () => {
    it('labels legacy rows and unresolved node records honestly', () => {
        expect(
            nodeHistoryLabel({
                nodeId: null,
                nodeName: null,
                nodeStatus: null,
            })
        ).toBe('Not recorded (older event)')
        expect(
            nodeHistoryLabel({
                nodeId: 'node-1',
                nodeName: null,
                nodeStatus: 'unknown',
            })
        ).toBe('Node record unavailable')
        expect(
            eventNodeLabel({
                nodeId: null,
                nodeName: null,
                nodeStatus: null,
            })
        ).toBe('Not recorded')
        expect(
            eventNodeLabel({
                nodeId: 'node-1',
                nodeName: null,
                nodeStatus: 'unknown',
            })
        ).toBe('Node record unavailable')
    })

    it('names resolved nodes and marks down nodes', () => {
        expect(
            nodeHistoryLabel({
                nodeId: 'node-1',
                nodeName: 'alpha',
                nodeStatus: 'active',
            })
        ).toBe('alpha')
        expect(
            nodeHistoryLabel({
                nodeId: 'node-1',
                nodeName: 'alpha',
                nodeStatus: 'down',
            })
        ).toBe('alpha (down)')
        expect(
            eventNodeLabel({
                nodeId: 'node-1',
                nodeName: 'alpha',
                nodeStatus: 'down',
            })
        ).toBe('alpha (down)')
    })
})

describe('task history helpers', () => {
    it('formats state transitions and event kinds', () => {
        expect(
            taskStateTransition({ previousState: 'running', state: 'failed' })
        ).toBe('running → failed')
        expect(taskStateTransition({ previousState: null, state: 'new' })).toBe(
            'new'
        )
        expect(taskEventKindLabel('state-change')).toBe('State change')
        expect(taskEventKindLabel('observed')).toBe('Observed')
    })

    it('labels the observation source honestly, including legacy rows', () => {
        expect(taskSourceLabel('docker-event')).toBe('Docker event')
        expect(taskSourceLabel('poll')).toBe('Poll snapshot')
        expect(taskSourceLabel(null)).toBe('Not recorded')
    })

    it('normalizes a since value only when parseable', () => {
        expect(taskHistorySinceIso('')).toBeUndefined()
        expect(taskHistorySinceIso('not a date')).toBeUndefined()
        expect(taskHistorySinceIso('2026-12-15T10:00:00.000Z')).toBe(
            '2026-12-15T10:00:00.000Z'
        )
    })

    it('serializes operation detail only when present', () => {
        expect(provenanceDetailText(null)).toBeNull()
        expect(provenanceDetailText({})).toBeNull()
        expect(provenanceDetailText({ forceUpdate: 2 })).toBe(
            '{"forceUpdate":2}'
        )
    })
})
