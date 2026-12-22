import { describe, expect, it } from 'vitest'

import {
    heartbeatEvaluatorStatusSchema,
    heartbeatMonitorCreateSchema,
    heartbeatMonitorCreatedSchema,
    heartbeatMonitorEventSchema,
    heartbeatMonitorListSchema,
    heartbeatMonitorPingSchema,
    heartbeatMonitorPingSecretSchema,
    heartbeatMonitorSchema,
    heartbeatMonitorTimelineSchema,
    heartbeatMonitorUpdateSchema,
    monitorsContract,
} from './monitors'

const ID = '11111111-1111-4111-8111-111111111111'
const NOW = '2026-12-16T12:00:00.000Z'
const TOKEN = 'A'.repeat(43)

const monitor = {
    id: ID,
    projectId: null,
    serviceId: null,
    name: 'Backup job',
    description: '',
    expectedIntervalSeconds: 3600,
    graceSeconds: 600,
    state: 'unknown',
    status: 'active',
    pausedAt: null,
    revokedAt: null,
    lastPingAt: null,
    lastStateChangedAt: null,
    createdBy: 'user-1',
    updatedBy: 'user-1',
    createdAt: NOW,
    updatedAt: NOW,
}

describe('heartbeat monitor contract schemas', () => {
    it('enforces interval and grace bounds and defaults', () => {
        const parsed = heartbeatMonitorCreateSchema.parse({
            name: '  Backup job  ',
            expectedIntervalSeconds: 300,
        })
        expect(parsed.name).toBe('Backup job')
        expect(parsed.graceSeconds).toBe(0)
        expect(parsed.description).toBe('')
        expect(parsed.projectId).toBeNull()

        for (const bad of [
            { name: 'x', expectedIntervalSeconds: 0 },
            { name: 'x', expectedIntervalSeconds: 86_401 },
            { name: 'x', expectedIntervalSeconds: 60, graceSeconds: -1 },
            { name: 'x', expectedIntervalSeconds: 60, graceSeconds: 86_401 },
            { name: '   ', expectedIntervalSeconds: 60 },
            { name: 'x', expectedIntervalSeconds: 1.5 },
        ]) {
            expect(heartbeatMonitorCreateSchema.safeParse(bad).success).toBe(
                false
            )
        }
    })

    it('accepts a partial update including explicit null scope clears', () => {
        expect(
            heartbeatMonitorUpdateSchema.parse({
                description: 'nightly',
                projectId: null,
                graceSeconds: 0,
            })
        ).toEqual({
            description: 'nightly',
            projectId: null,
            graceSeconds: 0,
        })
        expect(
            heartbeatMonitorUpdateSchema.safeParse({ graceSeconds: -1 }).success
        ).toBe(false)
    })

    it('never exposes ping secrets on the stored monitor or list shape', () => {
        expect(Object.keys(heartbeatMonitorSchema.shape)).not.toContain(
            'pingToken'
        )
        expect(Object.keys(heartbeatMonitorSchema.shape)).not.toContain(
            'pingUrl'
        )
        expect(Object.keys(heartbeatMonitorSchema.shape)).not.toContain(
            'tokenHash'
        )
        const listed = heartbeatMonitorListSchema.parse({
            items: [monitor],
            generatedAt: NOW,
        })
        expect(JSON.stringify(listed)).not.toContain(TOKEN)
    })

    it('requires one-time ping fields on create and rotate results', () => {
        const ping = heartbeatMonitorPingSecretSchema.parse({
            pingToken: TOKEN,
            pingUrl: `/monitors/heartbeat/${TOKEN}`,
            tokenShownOnce: true,
        })
        expect(ping.tokenShownOnce).toBe(true)
        expect(
            heartbeatMonitorCreatedSchema.safeParse({
                monitor,
                ping: { ...ping, tokenShownOnce: false },
            }).success
        ).toBe(false)
        expect(
            heartbeatMonitorPingSecretSchema.safeParse({
                pingToken: TOKEN,
                pingUrl: '/monitors/heartbeat/short',
                tokenShownOnce: true,
            }).success
        ).toBe(false)
    })

    it('parses ping history, timeline and evaluator status honestly', () => {
        expect(
            heartbeatMonitorPingSchema.parse({
                id: 1,
                monitorId: ID,
                receivedAt: NOW,
                source: '192.0.2.x',
                userAgent: null,
            })
        ).toMatchObject({ id: 1 })
        const event = heartbeatMonitorEventSchema.parse({
            id: ID,
            monitorId: ID,
            kind: 'recovered',
            previousState: 'down',
            nextState: 'healthy',
            occurredAt: NOW,
            detail: { notification: { status: 'not_called' } },
        })
        expect(event.kind).toBe('recovered')
        expect(
            heartbeatMonitorTimelineSchema.parse({
                items: [event],
                limit: 50,
                generatedAt: NOW,
            }).items
        ).toHaveLength(1)
        const status = heartbeatEvaluatorStatusSchema.parse({
            running: false,
            leaseOwner: null,
            leaseExpiresAt: null,
            lastStartedAt: null,
            lastFinishedAt: null,
            lastSuccessAt: null,
            lastError: null,
            evaluatedMonitors: 0,
            transitions: 0,
            generatedAt: NOW,
        })
        expect(status.lastSuccessAt).toBeNull()
    })

    it('declares the complete management router', () => {
        expect(Object.keys(monitorsContract).sort()).toEqual([
            'create',
            'delete',
            'get',
            'history',
            'list',
            'pause',
            'resume',
            'revoke',
            'rotateToken',
            'status',
            'timeline',
            'update',
        ])
    })
})
