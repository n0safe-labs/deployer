import type { LogDrainRecord } from '../deployment/log-drains/log-drain/log-drain.types'

import type { ParsedRuntimeLog } from './logs.parse'

/**
 * Map a persisted service/container log line to the outbound drain shape.
 *
 * The runtime log row carries a service id and container name, not a service
 * display name, so `serviceName` stays null (the payload builders fall back to
 * `serviceId`); deployment/environment may be absent and stay null. Phase/step/
 * stage belong to deployment logs and are null here.
 */
export function toLogDrainRecord(line: ParsedRuntimeLog): LogDrainRecord {
    return {
        id: line.fingerprint,
        deploymentId: line.deploymentId,
        serviceId: line.serviceId,
        projectId: line.projectId,
        serviceName: null,
        environment: line.environment,
        level: line.level,
        message: line.message,
        phase: null,
        step: null,
        stage: null,
        timestamp: line.occurredAt,
        source: 'container',
        stream: line.stream,
    }
}

export function toLogDrainRecords(
    lines: readonly ParsedRuntimeLog[]
): LogDrainRecord[] {
    return lines.map(toLogDrainRecord)
}
