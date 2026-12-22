import { describe, expect, it } from 'vitest'

import {
    toLogDrainRecord,
    toLogDrainRecords,
} from './runtime-log-drain.mapping'

import type { ParsedRuntimeLog } from './logs.parse'

const line = (overrides: Partial<ParsedRuntimeLog> = {}): ParsedRuntimeLog => ({
    fingerprint: 'fingerprint-1',
    containerId: 'container-1',
    containerName: 'api-1',
    nodeId: null,
    serviceId: '11111111-1111-4111-8111-111111111111',
    projectId: '22222222-2222-4222-8222-222222222222',
    deploymentId: '33333333-3333-4333-8333-333333333333',
    environment: 'production',
    stream: 'stdout',
    level: 'warn',
    message: 'slow query password=hunter2',
    occurredAt: new Date('2026-12-15T10:00:00.000Z'),
    ...overrides,
})

describe('runtime log drain mapping', () => {
    it('maps the fingerprint to the id and keeps deployment/service metadata', () => {
        expect(toLogDrainRecord(line())).toEqual({
            id: 'fingerprint-1',
            deploymentId: '33333333-3333-4333-8333-333333333333',
            serviceId: '11111111-1111-4111-8111-111111111111',
            projectId: '22222222-2222-4222-8222-222222222222',
            serviceName: null,
            environment: 'production',
            level: 'warn',
            message: 'slow query password=hunter2',
            phase: null,
            step: null,
            stage: null,
            timestamp: new Date('2026-12-15T10:00:00.000Z'),
            source: 'container',
            stream: 'stdout',
        })
    })

    it('keeps absent deployment/environment metadata null instead of fabricating values', () => {
        const mapped = toLogDrainRecord(
            line({
                deploymentId: null,
                environment: null,
                serviceId: null,
                projectId: null,
            })
        )
        expect(mapped.deploymentId).toBeNull()
        expect(mapped.environment).toBeNull()
        expect(mapped.serviceId).toBeNull()
        expect(mapped.projectId).toBeNull()
        expect(mapped.serviceName).toBeNull()
        expect(mapped.phase).toBeNull()
        expect(mapped.step).toBeNull()
        expect(mapped.stage).toBeNull()
    })

    it('maps a batch preserving order', () => {
        const records = toLogDrainRecords([
            line({ fingerprint: 'a' }),
            line({ fingerprint: 'b', level: 'error' }),
        ])
        expect(records.map((record) => record.id)).toEqual(['a', 'b'])
        expect(records[1]?.level).toBe('error')
    })
})
