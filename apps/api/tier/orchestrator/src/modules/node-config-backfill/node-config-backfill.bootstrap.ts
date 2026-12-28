import { Logger, type OnApplicationBootstrap } from '@nestjs/common'
import { Effect } from 'effect'

import type { NodeConfigBackfillService } from './node-config-backfill.service'

const MAX_MESSAGE_LENGTH = 300

function redactMessage(text: string): string {
    return text
        .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s"'`]+/gi, '$1***')
        .replace(
            /\b(password|passwd|secret|token|api[_-]?key|authorization|dsn)\b\s*(?:[:=]|\s)\s*[^\s,;]+/gi,
            '$1 ***'
        )
        .replace(/\s+/g, ' ')
        .trim()
}

function boundedMessage(text: string): string {
    const cleaned = redactMessage(text)
    return cleaned.length > MAX_MESSAGE_LENGTH
        ? `${cleaned.slice(0, MAX_MESSAGE_LENGTH)}…`
        : cleaned
}

function errorSummary(error: unknown): string {
    const name =
        error instanceof Error
            ? error.name
            : typeof error === 'object' && error !== null
              ? error.constructor.name
              : typeof error
    const message =
        error instanceof Error
            ? error.message
            : typeof error === 'object' &&
                error !== null &&
                'message' in error &&
                typeof (error as { readonly message?: unknown }).message ===
                    'string'
              ? (error as { readonly message: string }).message
              : String(error)
    return `errorName: ${name}, error: ${boundedMessage(message)}`
}

function fieldsOf(fields: readonly string[]): string {
    return fields.length === 0 ? 'none' : fields.join(', ')
}

/**
 * Runs the idempotent projection backfill on orchestrator boot (before `listen()`), matching the
 * boot-before-gate pattern of `ServiceDatabaseBootstrap`. It only logs field names, never values.
 */
export class NodeConfigBackfillBootstrap implements OnApplicationBootstrap {
    private readonly logger = new Logger('NodeConfigBackfill')

    constructor(
        private readonly backfill: Pick<
            NodeConfigBackfillService['Service'],
            'run'
        >
    ) {}

    async onApplicationBootstrap(): Promise<void> {
        try {
            const result = await Effect.runPromise(this.backfill.run())
            if (result.status === 'applied') {
                this.logger.log(
                    `Node config backfilled to agent (fields: ${fieldsOf(result.fields)})`
                )
            } else if (result.status === 'noop') {
                this.logger.log('Node config backfill noop (fields: none)')
            } else if (result.status === 'write-failed') {
                this.logger.warn(
                    `Node config backfill write failed (fields: ${fieldsOf(result.fields)})`
                )
            } else if (
                result.reason === 'local-unreadable' ||
                result.reason === 'agent-unavailable'
            ) {
                this.logger.warn(
                    `Node config backfill skipped (reason: ${result.reason})`
                )
            } else {
                this.logger.log(
                    `Node config backfill skipped (reason: ${result.reason})`
                )
            }
        } catch (error) {
            this.logger.warn(
                `Node config backfill failed; continuing boot (${errorSummary(error)})`
            )
        }
    }
}
