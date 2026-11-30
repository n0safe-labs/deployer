import { describe, expect, it } from 'vitest'

import type { DockerRuntimeEvent } from '@deployer/contracts-entities'

import { isDenial, toMetricSample, toTerminalEvent } from './containers.mappers'

function containerEvent(
    over: Partial<Extract<DockerRuntimeEvent, { source: 'container' }>>
): DockerRuntimeEvent {
    return {
        type: 'docker_event',
        source: 'container',
        action: 'start',
        actorId: null,
        actorAttributes: {},
        scope: null,
        from: null,
        eventId: null,
        nodeId: null,
        timestamp: '2026-01-01T12:00:00.000Z',
        timestampNano: null,
        raw: {},
        payload: {
            containerId: 'c1',
            containerName: 'api',
            image: 'api:1',
            exitCode: null,
            signal: null,
        },
        ...over,
    }
}

describe('toMetricSample', () => {
    it('projects the metrics payload of a container metrics event', () => {
        const event = containerEvent({
            action: 'metrics',
            payload: {
                containerId: 'c1',
                containerName: 'api',
                image: 'api:1',
                exitCode: null,
                signal: null,
                metrics: {
                    at: '2026-01-01T12:00:01.000Z',
                    cpu: 12,
                    memory: 34,
                    networkRxKb: 1,
                    networkTxKb: 2,
                    ioReadKb: 3,
                    ioWriteKb: 4,
                },
            },
        })
        expect(toMetricSample(event)).toEqual({
            at: '2026-01-01T12:00:01.000Z',
            cpu: 12,
            memory: 34,
            networkRxKb: 1,
            networkTxKb: 2,
            ioReadKb: 3,
            ioWriteKb: 4,
        })
    })

    it('drops every other event on the stream', () => {
        expect(toMetricSample(containerEvent({ action: 'start' }))).toBeNull()
    })
})

describe('toTerminalEvent', () => {
    it('stamps the runtime instant as ISO', () => {
        expect(
            toTerminalEvent({
                sessionId: 's1',
                timestamp: new Date('2026-01-01T12:00:00.000Z'),
                type: 'output',
                data: 'ok\n',
            })
        ).toEqual({
            sessionId: 's1',
            at: '2026-01-01T12:00:00.000Z',
            type: 'output',
            data: 'ok\n',
        })
    })
})

describe('isDenial', () => {
    it('treats a refusal as denied and an outage as not checked', () => {
        expect(isDenial({ code: 'FORBIDDEN' })).toBe(true)
        expect(isDenial({ code: 'UNAUTHORIZED' })).toBe(true)
        expect(isDenial(new Error('ECONNREFUSED'))).toBe(false)
        expect(isDenial(null)).toBe(false)
    })
})
