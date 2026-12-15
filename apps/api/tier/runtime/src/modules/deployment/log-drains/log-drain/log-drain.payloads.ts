import type { LogDrainKind, LogDrainLevel } from '@deployer/runtime-contracts'

import { knownSecretsOf, outboundMessage } from './log-drain.rules'

import type { LogDrainDestination, LogDrainRecord } from './log-drain.types'

/** One record as it leaves the platform: no internal metadata, redacted message. */
type OutboundRecord = Omit<LogDrainRecord, 'message'> & {
    readonly message: string
}

export type LogDrainPayload = {
    readonly contentType: string
    readonly body: string
}

function outboundRecords(
    drain: LogDrainDestination,
    records: readonly LogDrainRecord[]
): OutboundRecord[] {
    const known = knownSecretsOf(drain)
    return records.map((record) => ({
        ...record,
        message: outboundMessage(record, known),
    }))
}

function toWebhookBody(
    drain: LogDrainDestination,
    records: readonly OutboundRecord[]
): unknown {
    return {
        source: 'deployer',
        event: 'log.batch',
        drain: { id: drain.id, name: drain.name },
        records: records.map((record) => ({
            id: record.id,
            // Absent deployment/environment metadata is explicit JSON null, never
            // a fabricated value or the string "null".
            deploymentId: record.deploymentId,
            serviceId: record.serviceId,
            projectId: record.projectId,
            service: record.serviceName,
            environment: record.environment,
            level: record.level,
            message: record.message,
            phase: record.phase,
            step: record.step,
            stage: record.stage,
            timestamp: record.timestamp.toISOString(),
        })),
    }
}

const LEVEL_LABEL: Record<LogDrainLevel, string> = {
    debug: 'debug',
    info: 'info',
    warn: 'warn',
    error: 'error',
}

const OTLP_SEVERITY: Record<LogDrainLevel, { number: number; text: string }> = {
    debug: { number: 5, text: 'DEBUG' },
    info: { number: 9, text: 'INFO' },
    warn: { number: 13, text: 'WARN' },
    error: { number: 17, text: 'ERROR' },
}

function nanoseconds(record: LogDrainRecord): string {
    return (BigInt(record.timestamp.getTime()) * 1_000_000n).toString()
}

function serviceNameOf(record: OutboundRecord): string {
    return record.serviceName ?? record.serviceId ?? 'deployer'
}

/**
 * Loki push API (`POST /loki/api/v1/push`).
 *
 * Lines are grouped by their low-cardinality label set; the deployment id and phase
 * travel as structured metadata instead of labels, because a unique label per
 * deployment is the classic way to explode a Loki index. The URL is used as saved:
 * the administrator may include a tenant path.
 */
function toLokiBody(records: readonly OutboundRecord[]): unknown {
    type LokiStream = {
        stream: Record<string, string>
        values: [string, string, Record<string, string>?][]
    }
    const streams = new Map<string, LokiStream>()
    for (const record of records) {
        // Labels are strings only: absent environment/deployment metadata is
        // omitted, never rendered as "null"/"undefined". The key is the JSON of
        // the exact label set, so a mixed batch keeps stable low-cardinality groups.
        const stream: Record<string, string> = {
            service: serviceNameOf(record),
            level: LEVEL_LABEL[record.level],
        }
        if (record.environment !== null && record.environment !== '')
            stream.environment = record.environment
        const key = JSON.stringify(stream)
        const entry: LokiStream = streams.get(key) ?? {
            stream,
            values: [],
        }
        const metadata: Record<string, string> = {}
        if (record.deploymentId !== null && record.deploymentId !== '')
            metadata.deployment_id = record.deploymentId
        if (record.phase !== null) metadata.phase = record.phase
        if (record.step !== null) metadata.step = record.step
        if (record.stage !== null) metadata.stage = record.stage
        entry.values.push([nanoseconds(record), record.message, metadata])
        streams.set(key, entry)
    }
    return { streams: [...streams.values()] }
}

function stringAttribute(key: string, value: string) {
    return { key, value: { stringValue: value } }
}

/**
 * OTLP/HTTP JSON logs (`POST /v1/logs`).
 *
 * One `resourceLogs` entry per service, because `service.name` is a resource attribute
 * in the OTLP model. A record's deployment/project/phase identifiers are log-record
 * attributes. No metadata map is copied.
 */
function toOtlpBody(records: readonly OutboundRecord[]): unknown {
    const groups = new Map<
        string,
        {
            service: string
            environment: string | null
            records: OutboundRecord[]
        }
    >()
    for (const record of records) {
        const service = serviceNameOf(record)
        // A stable key for the (service, nullable environment) pair.
        const key = JSON.stringify([service, record.environment])
        const group = groups.get(key) ?? {
            service,
            environment: record.environment,
            records: [],
        }
        group.records.push(record)
        groups.set(key, group)
    }
    return {
        resourceLogs: [...groups.values()].map((group) => {
            const resourceAttributes = [
                stringAttribute('service.name', group.service),
                ...(group.environment === null || group.environment === ''
                    ? []
                    : [
                          stringAttribute(
                              'deployment.environment.name',
                              group.environment
                          ),
                      ]),
            ]
            return {
                resource: { attributes: resourceAttributes },
                scopeLogs: [
                    {
                        scope: {
                            name: 'deployer.log-drains',
                            version: '1.0.0',
                        },
                        logRecords: group.records.map((record) => {
                            const severity = OTLP_SEVERITY[record.level]
                            const attributes = [
                                ...(record.deploymentId === null ||
                                record.deploymentId === ''
                                    ? []
                                    : [
                                          stringAttribute(
                                              'deployment.id',
                                              record.deploymentId
                                          ),
                                      ]),
                                ...(record.serviceId === null
                                    ? []
                                    : [
                                          stringAttribute(
                                              'service.id',
                                              record.serviceId
                                          ),
                                      ]),
                                ...(record.projectId === null
                                    ? []
                                    : [
                                          stringAttribute(
                                              'project.id',
                                              record.projectId
                                          ),
                                      ]),
                                ...(record.phase === null
                                    ? []
                                    : [
                                          stringAttribute(
                                              'log.phase',
                                              record.phase
                                          ),
                                      ]),
                                ...(record.step === null
                                    ? []
                                    : [
                                          stringAttribute(
                                              'log.step',
                                              record.step
                                          ),
                                      ]),
                                ...(record.stage === null
                                    ? []
                                    : [
                                          stringAttribute(
                                              'log.stage',
                                              record.stage
                                          ),
                                      ]),
                            ]
                            return {
                                timeUnixNano: nanoseconds(record),
                                observedTimeUnixNano: nanoseconds(record),
                                severityNumber: severity.number,
                                severityText: severity.text,
                                body: { stringValue: record.message },
                                attributes,
                            }
                        }),
                    },
                ],
            }
        }),
    }
}

/** Build the exact JSON body and content type one destination expects. */
export function buildLogDrainPayload(
    kind: LogDrainKind,
    drain: LogDrainDestination,
    records: readonly LogDrainRecord[]
): LogDrainPayload {
    const redacted = outboundRecords(drain, records)
    const value =
        kind === 'webhook'
            ? toWebhookBody(drain, redacted)
            : kind === 'loki'
              ? toLokiBody(redacted)
              : toOtlpBody(redacted)
    return { contentType: 'application/json', body: JSON.stringify(value) }
}

/** One synthetic line for the "Test" button. It uses the same redaction and payload path. */
export function syntheticLogDrainRecord(
    now: Date = new Date()
): LogDrainRecord {
    return {
        id: `test-${now.toISOString()}`,
        deploymentId: '00000000-0000-4000-8000-000000000000',
        serviceId: null,
        projectId: null,
        serviceName: 'deployer-log-drain-test',
        environment: 'test',
        level: 'info',
        message:
            'Deployer log drain test: this synthetic line confirms the destination accepts the configured payload.',
        phase: 'test',
        step: 'log_drain_test',
        stage: 'test',
        timestamp: now,
    }
}
