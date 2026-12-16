import { describe, expect, it } from 'vitest'

import {
    isManagedRuntimeContainer,
    matchesRuntimeLogQuery,
    parseRuntimeLogLines,
    runtimeLogContainerOf,
    runtimeLogFingerprint,
    runtimeLogLevelOf,
    runtimeLogRetentionCutoff,
    RUNTIME_LOG_RETENTION_DAYS,
    type ParsedRuntimeLog,
} from './logs.parse'

const NOW = new Date('2026-12-08T12:00:00.000Z')

const CONTAINER = {
    id: 'container-1',
    name: 'api-1',
    serviceId: '11111111-1111-4111-8111-111111111111',
    projectId: '22222222-2222-4222-8222-222222222222',
    deploymentId: '33333333-3333-4333-8333-333333333333',
    environment: 'production',
}

function line(overrides: Partial<ParsedRuntimeLog> = {}): ParsedRuntimeLog {
    return {
        fingerprint: runtimeLogFingerprint(
            CONTAINER.id,
            new Date('2026-12-08T11:59:00.000Z'),
            'hello'
        ),
        containerId: CONTAINER.id,
        containerName: CONTAINER.name,
        nodeId: null,
        serviceId: CONTAINER.serviceId,
        projectId: CONTAINER.projectId,
        deploymentId: CONTAINER.deploymentId,
        environment: CONTAINER.environment,
        stream: 'stdout',
        level: 'info',
        message: 'hello',
        occurredAt: new Date('2026-12-08T11:59:00.000Z'),
        ...overrides,
    }
}

describe('persisted runtime logs', () => {
    it('parses the engine timestamp, stream and level', () => {
        const parsed = parseRuntimeLogLines({
            text: '2026-12-08T11:59:00.123456789Z listening on :3000\n2026-12-08T11:59:01.000000000Z WARN slow query',
            container: CONTAINER,
            stream: 'stderr',
            now: NOW,
        })
        expect(parsed).toHaveLength(2)
        expect(parsed[0]?.occurredAt.toISOString()).toBe(
            '2026-12-08T11:59:00.123Z'
        )
        expect(parsed[0]?.level).toBe('info')
        expect(parsed[0]?.stream).toBe('stderr')
        expect(parsed[1]?.level).toBe('warn')
    })

    it('stamps a line without an engine timestamp with the read time', () => {
        const parsed = parseRuntimeLogLines({
            text: 'no timestamp here',
            container: CONTAINER,
            stream: 'stdout',
            now: NOW,
        })
        expect(parsed[0]?.occurredAt).toEqual(NOW)
    })

    it('keeps the same fingerprint for a replayed line', () => {
        const at = new Date('2026-12-08T11:59:00.000Z')
        expect(runtimeLogFingerprint('c', at, 'm')).toBe(
            runtimeLogFingerprint('c', at, 'm')
        )
        expect(runtimeLogFingerprint('c', at, 'm')).not.toBe(
            runtimeLogFingerprint('c', at, 'other')
        )
    })

    it('redacts a credential from the stored line but fingerprints the raw line', () => {
        // Built from parts so this fixture is not itself a repository secret.
        const token = ['ghp_0123456789', 'abcdefghijklmnopqrstuvwxyz'].join('')
        const raw = `GITHUB_TOKEN=${token}`
        const parsed = parseRuntimeLogLines({
            text: raw,
            container: CONTAINER,
            stream: 'stdout',
            now: NOW,
        })

        expect(parsed[0]?.message).toBe('GITHUB_TOKEN=[REDACTED:github-token]')
        expect(parsed[0]?.fingerprint).toBe(
            runtimeLogFingerprint(CONTAINER.id, NOW, raw)
        )
    })

    it('reads the deployer labels from an engine container', () => {
        const container = runtimeLogContainerOf({
            Id: 'abc',
            Names: ['/api-1.1.xyz'],
            Labels: {
                'deployer.service_id': CONTAINER.serviceId,
                'deployer.project_id': CONTAINER.projectId,
                'deployer.deployment_id': CONTAINER.deploymentId,
                'deployer.environment': 'production',
            },
        })
        expect(container).toEqual({
            id: 'abc',
            name: 'api-1',
            serviceId: CONTAINER.serviceId,
            projectId: CONTAINER.projectId,
            deploymentId: CONTAINER.deploymentId,
            environment: 'production',
        })
        expect(isManagedRuntimeContainer({ Labels: {} })).toBe(false)
    })

    it('filters by service, labels, container, level and window', () => {
        const base = line()
        expect(
            matchesRuntimeLogQuery(base, { serviceId: CONTAINER.serviceId })
        ).toBe(true)
        expect(matchesRuntimeLogQuery(base, { serviceId: 'other' })).toBe(false)
        expect(
            matchesRuntimeLogQuery(base, {
                serviceId: CONTAINER.serviceId,
                deploymentId: CONTAINER.deploymentId,
                environment: 'production',
                containers: ['API-1'],
                levels: ['info'],
                search: 'HELLO',
                since: new Date('2026-12-08T11:00:00.000Z'),
                until: NOW,
            })
        ).toBe(true)
        expect(
            matchesRuntimeLogQuery(base, {
                serviceId: CONTAINER.serviceId,
                levels: ['error'],
            })
        ).toBe(false)
        expect(
            matchesRuntimeLogQuery(base, {
                serviceId: CONTAINER.serviceId,
                before: base.occurredAt,
            })
        ).toBe(false)
    })

    it('reports a seven-day retention cutoff', () => {
        expect(runtimeLogRetentionCutoff(NOW).toISOString()).toBe(
            '2026-12-01T12:00:00.000Z'
        )
        expect(RUNTIME_LOG_RETENTION_DAYS).toBe(7)
    })

    it('classifies severity words case-insensitively', () => {
        expect(runtimeLogLevelOf('FATAL: down')).toBe('error')
        expect(runtimeLogLevelOf('Warning: slow')).toBe('warn')
        expect(runtimeLogLevelOf('all good')).toBe('info')
    })
})
