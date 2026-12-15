import { describe, expect, it } from 'vitest'

import { buildLogDrainPayload } from './log-drain.payloads'
import { normalizeLogDrainFilter } from './log-drain.rules'

import type { LogDrainDestination, LogDrainRecord } from './log-drain.types'

const drain = (
    overrides: Partial<LogDrainDestination> = {}
): LogDrainDestination => ({
    id: 'drain-1',
    name: 'Production logs',
    kind: 'webhook',
    url: 'https://logs.example.com/ingest',
    enabled: true,
    headers: { 'X-Scope-OrgID': 'tenant' },
    token: 'supersecret-token',
    filters: normalizeLogDrainFilter(null),
    batchSize: 100,
    flushIntervalMs: 5000,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
})

const record = (overrides: Partial<LogDrainRecord> = {}): LogDrainRecord => ({
    id: 'log-1',
    deploymentId: '11111111-1111-4111-8111-111111111111',
    serviceId: '22222222-2222-4222-8222-222222222222',
    projectId: '33333333-3333-4333-8333-333333333333',
    serviceName: 'api',
    environment: 'production',
    level: 'warn',
    message: 'Container failed password=hunter2',
    phase: 'deploy',
    step: 'start_container',
    stage: 'deploy',
    timestamp: new Date('2026-01-01T00:00:00.123Z'),
    ...overrides,
})

describe('webhook payload', () => {
    it('is one JSON batch with no headers or token', () => {
        const payload = buildLogDrainPayload('webhook', drain(), [record()])
        expect(payload.contentType).toBe('application/json')
        const body = JSON.parse(payload.body) as {
            source: string
            event: string
            drain: { id: string; name: string }
            records: { message: string; service: string; environment: string }[]
        }
        expect(body.source).toBe('deployer')
        expect(body.event).toBe('log.batch')
        expect(body.drain).toEqual({
            id: 'drain-1',
            name: 'Production logs',
        })
        expect(body.records).toHaveLength(1)
        expect(body.records[0]?.message).not.toContain('hunter2')
        expect(body.records[0]?.service).toBe('api')
        expect(body.records[0]?.environment).toBe('production')
        expect(payload.body).not.toContain('supersecret-token')
        expect(payload.body).not.toContain('X-Scope-OrgID')
    })
})

describe('Loki payload', () => {
    it('groups by service/environment/level and uses nanosecond timestamps', () => {
        const payload = buildLogDrainPayload('loki', drain({ kind: 'loki' }), [
            record(),
            record({ id: 'log-2', level: 'error' }),
        ])
        const body = JSON.parse(payload.body) as {
            streams: {
                stream: Record<string, string>
                values: [string, string, Record<string, string>][]
            }[]
        }
        expect(body.streams).toHaveLength(2)
        expect(body.streams[0]?.stream).toMatchObject({
            service: 'api',
            environment: 'production',
        })
        expect(body.streams[0]?.values[0]?.[0]).toBe('1767225600123000000')
        expect(body.streams[0]?.values[0]?.[2]?.deployment_id).toBe(
            '11111111-1111-4111-8111-111111111111'
        )
    })
})

describe('nullable runtime log metadata', () => {
    const runtimeRecord = () =>
        record({
            deploymentId: null,
            environment: null,
            serviceId: null,
            projectId: null,
            serviceName: 'container-api-1',
            phase: null,
            step: null,
            stage: null,
        })

    it('omits absent Loki labels and metadata instead of emitting null strings', () => {
        const payload = buildLogDrainPayload('loki', drain({ kind: 'loki' }), [
            runtimeRecord(),
            record({ id: 'log-2', environment: 'production' }),
        ])
        const body = JSON.parse(payload.body) as {
            streams: {
                stream: Record<string, string>
                values: [string, string, Record<string, string>][]
            }[]
        }
        expect(body.streams).toHaveLength(2)
        const unlabelled = body.streams.find(
            (entry) => entry.stream.environment === undefined
        )
        expect(unlabelled?.stream).toEqual({
            service: 'container-api-1',
            level: 'warn',
        })
        expect(unlabelled?.values[0]?.[2]).toEqual({})
        expect(JSON.stringify(body)).not.toContain('"null"')
        expect(JSON.stringify(body)).not.toContain('"undefined"')
    })

    it('omits absent OTLP resource and record attributes instead of emitting null strings', () => {
        const payload = buildLogDrainPayload('otlp', drain({ kind: 'otlp' }), [
            runtimeRecord(),
            record({ id: 'log-2', environment: 'production' }),
        ])
        const body = JSON.parse(payload.body) as {
            resourceLogs: {
                resource: {
                    attributes: {
                        key: string
                        value: { stringValue: string }
                    }[]
                }
                scopeLogs: {
                    logRecords: {
                        attributes: {
                            key: string
                            value: { stringValue: string }
                        }[]
                    }[]
                }[]
            }[]
        }
        expect(body.resourceLogs).toHaveLength(2)
        const unlabelled = body.resourceLogs.find((group) =>
            group.resource.attributes.some(
                (attribute) => attribute.value.stringValue === 'container-api-1'
            )
        )
        expect(
            unlabelled?.resource.attributes.map((attribute) => attribute.key)
        ).toEqual(['service.name'])
        const recordAttributes =
            unlabelled?.scopeLogs[0]?.logRecords[0]?.attributes ?? []
        expect(
            recordAttributes.map((attribute) => attribute.key)
        ).not.toContain('deployment.id')
        expect(
            body.resourceLogs.flatMap((group) =>
                group.resource.attributes.map(
                    (attribute) => attribute.value.stringValue
                )
            )
        ).not.toContain('null')
        expect(JSON.stringify(body)).not.toContain('"null"')
    })

    it('keeps null metadata as JSON null in webhook records', () => {
        const payload = buildLogDrainPayload('webhook', drain(), [
            runtimeRecord(),
        ])
        const body = JSON.parse(payload.body) as {
            records: { deploymentId: unknown; environment: unknown }[]
        }
        expect(body.records[0]?.deploymentId).toBeNull()
        expect(body.records[0]?.environment).toBeNull()
    })
})

describe('OTLP payload', () => {
    it('renders one resource per service and the OTLP severity', () => {
        const payload = buildLogDrainPayload('otlp', drain({ kind: 'otlp' }), [
            record(),
            record({ id: 'log-2', level: 'info' }),
        ])
        const body = JSON.parse(payload.body) as {
            resourceLogs: {
                resource: {
                    attributes: {
                        key: string
                        value: { stringValue: string }
                    }[]
                }
                scopeLogs: {
                    logRecords: {
                        severityNumber: number
                        severityText: string
                        timeUnixNano: string
                        body: { stringValue: string }
                    }[]
                }[]
            }[]
        }
        expect(body.resourceLogs).toHaveLength(1)
        expect(
            body.resourceLogs[0]?.resource.attributes.find(
                (attribute) => attribute.key === 'service.name'
            )?.value.stringValue
        ).toBe('api')
        const records = body.resourceLogs[0]?.scopeLogs[0]?.logRecords ?? []
        expect(records[0]?.severityNumber).toBe(13)
        expect(records[0]?.severityText).toBe('WARN')
        expect(records[1]?.severityNumber).toBe(9)
        expect(records[0]?.timeUnixNano).toBe('1767225600123000000')
        expect(records[0]?.body.stringValue).not.toContain('hunter2')
    })
})
