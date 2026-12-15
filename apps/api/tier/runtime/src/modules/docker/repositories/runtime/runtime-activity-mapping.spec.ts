import { describe, expect, it } from 'vitest'

import {
    buildRuntimeActivityRecord,
    toRuntimeActivityEntity,
    inferRuntimeActivitySeverity,
    inferRuntimeActivityStatus,
    resolveRuntimeActivityNodeId,
    RUNTIME_ACTIVITY_ACTION_MAX_LENGTH,
    toNullableNonEmptyString,
    toProgress,
    toTimestampDate,
} from './runtime-activity-mapping'

describe('runtime activity mapping', () => {
    it('derives the status from the action and the scan state', () => {
        expect(inferRuntimeActivityStatus('scan.queued')).toBe('queued')
        expect(inferRuntimeActivityStatus('scan.run', 'error')).toBe('error')
        expect(inferRuntimeActivityStatus('pull.failed')).toBe('error')
        expect(inferRuntimeActivityStatus('scan.done')).toBe('completed')
        expect(inferRuntimeActivityStatus('image.pull')).toBe('running')
        expect(inferRuntimeActivityStatus('container.health')).toBe('info')
    })

    it('derives the severity from the action', () => {
        expect(inferRuntimeActivitySeverity('scan.error')).toBe('error')
        expect(inferRuntimeActivitySeverity('container.start')).toBe('info')
    })

    it('reads loose values defensively', () => {
        expect(toNullableNonEmptyString('  x ')).toBe('x')
        expect(toNullableNonEmptyString('   ')).toBeNull()
        expect(toNullableNonEmptyString(5)).toBeNull()
        expect(toTimestampDate('not a date')).toBeNull()
        expect(toTimestampDate('2026-10-01T00:00:00.000Z')?.toISOString()).toBe(
            '2026-10-01T00:00:00.000Z'
        )
        expect(toProgress(undefined)).toBeNull()
        expect(toProgress('42')).toBe(42)
    })

    it('chains image scan runs to their queue entry and de-duplicates on a fingerprint', () => {
        const now = new Date('2026-10-02T00:00:00.000Z')
        const event = {
            type: 'docker_event',
            eventId: 'e1',
            scope: null,
            from: null,
            nodeId: null,
            timestampNano: null,
            source: 'image',
            action: 'scan_start',
            actorId: ' img-1 ',
            timestamp: '2026-10-01T00:00:00.000Z',
            actorAttributes: { scanProgress: '10', scanScanner: 'trivy' },
            payload: {
                imageId: 'img-1',
                imageName: null,
                repository: null,
                tag: null,
            },
            raw: {},
        } as never

        const record = buildRuntimeActivityRecord(event, now)
        expect(record.nodeId).toBeNull()
        expect(record.flowId).toBe('image-scan-run:img-1')
        expect(record.dependsOnFlowId).toBe('image-scan-queue:img-1')
        expect(record.category).toBe('image-scanning')
        expect(record.progress).toBe(10)
        expect(record.scanner).toBe('trivy')
        expect(record.occurredAt.toISOString()).toBe('2026-10-01T00:00:00.000Z')
        expect(buildRuntimeActivityRecord(event, now).eventFingerprint).toBe(
            record.eventFingerprint
        )
        expect(
            buildRuntimeActivityRecord(
                { ...(event as object), action: 'scan_queued' } as never,
                now
            ).dependsOnFlowId
        ).toBeNull()
    })

    it('records the node an event happened on without inventing one', () => {
        const now = new Date('2026-10-02T00:00:00.000Z')
        const event = (over: Record<string, unknown> = {}) =>
            ({
                type: 'docker_event',
                eventId: 'e-node',
                scope: null,
                from: null,
                nodeId: null,
                timestampNano: null,
                source: 'container',
                action: 'start',
                actorId: 'c1',
                timestamp: '2026-10-01T00:00:00.000Z',
                actorAttributes: {},
                payload: {
                    containerId: 'c1',
                    containerName: null,
                    image: null,
                    exitCode: null,
                    signal: null,
                },
                raw: {},
                ...over,
            }) as never

        expect(
            buildRuntimeActivityRecord(event({ nodeId: 'node-1' }), now).nodeId
        ).toBe('node-1')
        expect(
            buildRuntimeActivityRecord(
                event({ actorAttributes: { meshNodeId: 'mesh-node' } }),
                now
            ).nodeId
        ).toBe('mesh-node')
        expect(
            buildRuntimeActivityRecord(
                event({
                    actorAttributes: {
                        'com.docker.swarm.node.id': 'swarm-node',
                    },
                }),
                now
            ).nodeId
        ).toBe('swarm-node')
        expect(buildRuntimeActivityRecord(event(), now).nodeId).toBeNull()
        expect(
            resolveRuntimeActivityNodeId({
                nodeId: 'node-1',
                actorAttributes: { meshNodeId: 'mesh-node' },
            })
        ).toBe('node-1')
        expect(
            resolveRuntimeActivityNodeId({
                nodeId: '   ',
                actorAttributes: {},
            })
        ).toBeNull()
    })

    it('normalizes an exec action to its verb and keeps the command in the payload', () => {
        const now = new Date('2026-10-02T00:00:00.000Z')
        const event = {
            type: 'docker_event',
            eventId: 'e2',
            scope: null,
            from: null,
            nodeId: null,
            timestampNano: null,
            source: 'unknown',
            action: 'exec_create: sh -c "echo hello"',
            actorId: 'c1',
            timestamp: '2026-10-01T00:00:00.000Z',
            actorAttributes: {},
            payload: { entityId: 'c1', entityName: null },
            raw: {},
        } as never

        const record = buildRuntimeActivityRecord(event, now)
        expect(record.action).toBe('exec_create')
        expect(record.status).toBe('running')
        expect(record.payload).toMatchObject({
            execCommand: 'sh -c "echo hello"',
        })
    })

    it('reads the command the event mapper moved onto the actor attributes', () => {
        const now = new Date('2026-10-02T00:00:00.000Z')
        const event = {
            type: 'docker_event',
            eventId: 'e3',
            scope: null,
            from: null,
            nodeId: null,
            timestampNano: null,
            source: 'container',
            action: 'exec_start',
            actorId: 'c1',
            timestamp: '2026-10-01T00:00:00.000Z',
            actorAttributes: { execCommand: 'sh -c "echo hello"' },
            payload: {
                containerId: 'c1',
                containerName: null,
                image: null,
                exitCode: null,
                signal: null,
            },
            raw: {},
        } as never

        const record = buildRuntimeActivityRecord(event, now)
        expect(record.action).toBe('exec_start')
        expect(record.payload).toMatchObject({
            execCommand: 'sh -c "echo hello"',
        })
    })

    it('caps the indexed action at 512 characters and keeps the full text in the payload', () => {
        const now = new Date('2026-10-02T00:00:00.000Z')
        const action = `custom_${'x'.repeat(700)}`
        const event = {
            type: 'docker_event',
            eventId: 'e4',
            scope: null,
            from: null,
            nodeId: null,
            timestampNano: null,
            source: 'unknown',
            action,
            actorId: 'c1',
            timestamp: '2026-10-01T00:00:00.000Z',
            actorAttributes: {},
            payload: { entityId: 'c1', entityName: null },
            raw: {},
        } as never

        const record = buildRuntimeActivityRecord(event, now)
        expect(record.action).toHaveLength(RUNTIME_ACTIVITY_ACTION_MAX_LENGTH)
        expect(record.action).toBe(
            action.slice(0, RUNTIME_ACTIVITY_ACTION_MAX_LENGTH)
        )
        expect(record.payload).toMatchObject({ actionFull: action })
    })

    it('rehydrates a persisted row without live swarm state', () => {
        const at = new Date('2026-10-01T00:00:00.000Z')
        const entity = toRuntimeActivityEntity({
            id: '00000000-0000-4000-8000-000000000001',
            eventId: null,
            eventFingerprint: 'f',
            flowId: 'x:1',
            dependsOnFlowId: null,
            source: 'bogus',
            action: 'a',
            actorId: null,
            nodeId: null,
            status: 'info',
            category: 'runtime-event',
            severity: 'info',
            progress: null,
            stage: null,
            scanner: null,
            message: null,
            actorAttributes: {},
            payload: {},
            raw: {},
            occurredAt: at,
            createdAt: at,
            updatedAt: at,
        })
        expect(entity.source).toBe('unknown')
        expect(entity.swarmTasks).toEqual([])
        expect(entity.swarmService).toBeNull()
    })
})
