import { describe, expect, it } from 'vitest'

import {
    swarmAuditAction,
    swarmAuditChangedKeys,
    swarmAuditResourceType,
    swarmAuditSummary,
    toNetworkSwarmData,
    type RuntimeSwarmDataRow,
} from './swarm'

describe('toNetworkSwarmData', () => {
    it('projects the summary fields and drops a value even when a row carries one', () => {
        const row: RuntimeSwarmDataRow = {
            id: 'secret-1',
            kind: 'secret',
            name: 'api-token',
            labels: { 'deployer.managed': 'true' },
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-02T00:00:00.000Z',
            // Defensive: the runtime does not return this; if it did, it must not pass through.
            data: 'super-secret-value',
        }
        const summary = toNetworkSwarmData(row)

        expect(summary).toEqual({
            id: 'secret-1',
            kind: 'secret',
            name: 'api-token',
            labels: { 'deployer.managed': 'true' },
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-02T00:00:00.000Z',
        })
        expect('data' in summary).toBe(false)
        expect(JSON.stringify(summary)).not.toContain('super-secret-value')
    })

    it('keeps the kind so one table can serve secrets and configs', () => {
        const config = toNetworkSwarmData({
            id: 'config-1',
            kind: 'config',
            name: 'nginx',
            labels: {},
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
        })
        expect(config.kind).toBe('config')
    })
})

describe('swarm audit facts', () => {
    it('names one action per kind and verb', () => {
        expect(swarmAuditAction('secret', 'rotate')).toBe('swarm.secret.rotate')
        expect(swarmAuditAction('config', 'mount')).toBe('swarm.config.mount')
        expect(swarmAuditResourceType('secret')).toBe('swarm_secret')
        expect(swarmAuditResourceType('config')).toBe('swarm_config')
    })

    it('summarises a rotation with the services it repointed, never a value', () => {
        const summary = swarmAuditSummary({
            kind: 'secret',
            action: 'rotate',
            name: 'api-token',
            updatedServices: ['api', 'worker'],
            removedOld: true,
        })
        expect(summary).toBe(
            'Rotated swarm secret api-token and repointed 2 services'
        )
        expect(summary).not.toContain('value')
    })

    it('says when a rotation found nothing to repoint', () => {
        expect(
            swarmAuditSummary({
                kind: 'config',
                action: 'rotate',
                name: 'nginx',
                updatedServices: [],
                removedOld: false,
            })
        ).toBe('Rotated swarm config nginx; no service mounted it')
    })

    it('names the service on a mount and only field names as changed keys', () => {
        const facts = {
            kind: 'secret' as const,
            action: 'mount' as const,
            name: 'api-token',
            serviceName: 'api',
        }
        expect(swarmAuditSummary(facts)).toBe(
            'Mounted swarm secret api-token on api'
        )
        expect(swarmAuditChangedKeys(facts)).toEqual(['mount'])
        expect(swarmAuditChangedKeys({ ...facts, action: 'rotate' })).toEqual([
            'version',
        ])
    })
})
