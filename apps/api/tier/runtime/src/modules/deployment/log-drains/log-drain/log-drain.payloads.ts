import type { LogDrainKind, LogDrainLevel } from '@deployer/runtime-contracts'

import {
    knownSecretsOf,
    outboundMessage,
    redactLogLine,
} from './log-drain.rules'

import type { LogDrainDestination, LogDrainRecord } from './log-drain.types'

/** One record as it leaves the platform: no internal metadata, redacted message/fields. */
type OutboundRecord = Omit<LogDrainRecord, 'message' | 'fields'> & {
    readonly message: string
    readonly fields: Readonly<Record<string, unknown>> | null
}

const MAX_FIELD_KEYS = 32
const MAX_FIELD_DEPTH = 3
const MAX_FIELD_STRING = 1024
const MAX_FIELDS_JSON_BYTES = 4096
const SECRET_FIELD_KEY =
    /(authorization|cookie|password|passwd|secret|token|api[_-]?key|private[_-]?key|credential)/i

function redactFieldValue(
    value: unknown,
    known: readonly string[],
    depth: number
): unknown {
    if (
        value === null ||
        typeof value === 'number' ||
        typeof value === 'boolean'
    )
        return value
    if (typeof value === 'string') {
        const redacted = redactLogLine(value, known)
        return redacted.length <= MAX_FIELD_STRING
            ? redacted
            : `${redacted.slice(0, MAX_FIELD_STRING)}…`
    }
    if (depth >= MAX_FIELD_DEPTH) return '[truncated]'
    if (Array.isArray(value)) {
        return value
            .slice(0, 10)
            .map((entry) => redactFieldValue(entry, known, depth + 1))
    }
    if (typeof value === 'object') {
        const out: Record<string, unknown> = {}
        let count = 0
        for (const [key, child] of Object.entries(
            value as Record<string, unknown>
        )) {
            if (count >= MAX_FIELD_KEYS) break
            if (SECRET_FIELD_KEY.test(key)) continue
            out[key] = redactFieldValue(child, known, depth + 1)
            count += 1
        }
        return out
    }
    return undefined
}

function outboundFields(
    record: LogDrainRecord,
    known: readonly string[]
): Readonly<Record<string, unknown>> | null {
    if (record.fields === undefined || record.fields === null) return null
    const redacted = redactFieldValue(record.fields, known, 0)
    if (
        redacted === null ||
        typeof redacted !== 'object' ||
        Array.isArray(redacted)
    ) {
        return null
    }
    const serialized = JSON.stringify(redacted)
    if (
        serialized === undefined ||
        Buffer.byteLength(serialized, 'utf8') <= MAX_FIELDS_JSON_BYTES
    ) {
        return redacted as Readonly<Record<string, unknown>>
    }
    return { truncated: true }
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
        fields: outboundFields(record, known),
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
            ...(record.source === undefined || record.source === null
                ? {}
                : { source: record.source }),
            ...(record.stream === undefined || record.stream === null
                ? {}
                : { stream: record.stream }),
            ...(record.fields === null ? {} : { fields: record.fields }),
            ...(record.traceId === undefined || record.traceId === null
                ? {}
                : { traceId: record.traceId }),
            ...(record.traceparent === undefined || record.traceparent === null
                ? {}
                : { traceparent: record.traceparent }),
            ...(record.organizationId === undefined ||
            record.organizationId === null
                ? {}
                : { organizationId: record.organizationId }),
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
        if (record.source !== undefined && record.source !== null)
            metadata.source = record.source
        if (record.stream !== undefined && record.stream !== null)
            metadata.stream = record.stream
        if (record.traceId !== undefined && record.traceId !== null)
            metadata.trace_id = record.traceId
        if (record.traceparent !== undefined && record.traceparent !== null)
            metadata.traceparent = record.traceparent
        if (
            record.organizationId !== undefined &&
            record.organizationId !== null
        )
            metadata.organization_id = record.organizationId
        if (record.fields !== null && Object.keys(record.fields).length > 0) {
            metadata.fields = JSON.stringify(record.fields)
        }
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
                                ...(record.source === undefined ||
                                record.source === null
                                    ? []
                                    : [
                                          stringAttribute(
                                              'log.source',
                                              record.source
                                          ),
                                      ]),
                                ...(record.stream === undefined ||
                                record.stream === null
                                    ? []
                                    : [
                                          stringAttribute(
                                              'log.stream',
                                              record.stream
                                          ),
                                      ]),
                                ...(record.traceId === undefined ||
                                record.traceId === null
                                    ? []
                                    : [
                                          stringAttribute(
                                              'trace.id',
                                              record.traceId
                                          ),
                                      ]),
                                ...(record.traceparent === undefined ||
                                record.traceparent === null
                                    ? []
                                    : [
                                          stringAttribute(
                                              'log.traceparent',
                                              record.traceparent
                                          ),
                                      ]),
                                ...(record.organizationId === undefined ||
                                record.organizationId === null
                                    ? []
                                    : [
                                          stringAttribute(
                                              'organization.id',
                                              record.organizationId
                                          ),
                                      ]),
                                ...(record.fields === null
                                    ? []
                                    : Object.entries(record.fields)
                                          .slice(0, MAX_FIELD_KEYS)
                                          .map(([key, value]) =>
                                              stringAttribute(
                                                  `log.fields.${key}`,
                                                  typeof value === 'string'
                                                      ? value
                                                      : (JSON.stringify(
                                                            value
                                                        ) ?? '')
                                              )
                                          )),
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
