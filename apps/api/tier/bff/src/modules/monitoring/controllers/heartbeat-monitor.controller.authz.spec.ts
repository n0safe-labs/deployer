import { describe, expect, it } from 'vitest'

import { auditModules } from '@deployer/shared/server'

import { HeartbeatMonitorController } from './heartbeat-monitor.controller'
import { HeartbeatNotificationController } from './heartbeat-notification.controller'
import { HeartbeatPingController } from './heartbeat-ping.controller'

const pingHost = {
    run: () => Promise.resolve(undefined),
    runUnwrapped: () => Promise.resolve(undefined),
    fork: () => () => Promise.resolve(),
    context: () => Promise.resolve({}),
    contextFor: () => ({}),
    size: () => 0,
}

const mounted = {
    controllers: {
        values: () => [
            {
                instance: new HeartbeatMonitorController(),
                metatype: HeartbeatMonitorController,
            },
            {
                instance: new HeartbeatPingController(pingHost as never),
                metatype: HeartbeatPingController,
            },
            {
                instance: new HeartbeatNotificationController(),
                metatype: HeartbeatNotificationController,
            },
        ],
    },
}

const { audit, unauditable } = auditModules([mounted])

describe('HeartbeatMonitorController access declarations', () => {
    it('audits every implemented procedure with exactly one declared access', () => {
        expect(unauditable).toEqual([])
        expect(audit.undeclared).toEqual([])
        expect(audit.ambiguous).toEqual([])
    })

    it('covers the complete management surface and leaves the public ping plain', () => {
        for (const method of [
            'list',
            'get',
            'create',
            'update',
            'delete',
            'pause',
            'resume',
            'revoke',
            'rotateToken',
            'history',
            'timeline',
            'status',
        ]) {
            expect(
                audit.declared.some(
                    (path) =>
                        path.startsWith('HeartbeatMonitorController.') &&
                        path.includes(method)
                ),
                `missing declared access for ${method}`
            ).toBe(true)
        }
        expect(audit.declared).toHaveLength(14)
        for (const method of ['listDeliveries', 'testSend']) {
            expect(
                audit.declared.some(
                    (path) =>
                        path.startsWith('HeartbeatNotificationController.') &&
                        path.includes(method)
                ),
                `missing declared access for ${method}`
            ).toBe(true)
        }
        expect(
            audit.declared.some((path) =>
                path.startsWith('HeartbeatPingController.')
            )
        ).toBe(false)
    })
})
