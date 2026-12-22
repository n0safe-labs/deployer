import { domainError } from '@n0safe-labs/effect-core'

/** A sink id that does not exist or is outside the caller's visibility (hidden 404). */
export class AuditSiemSinkNotFoundError extends domainError(
    'AuditSiemSinkNotFoundError',
    'not_found'
)<{ readonly sinkId: string }>() {
    override publicMessage(): string {
        return 'That audit SIEM sink does not exist.'
    }
}

/** The caller is outside the sink's scope or lacks the platform role ceiling. */
export class AuditSiemSinkForbiddenError extends domainError(
    'AuditSiemSinkForbiddenError',
    'forbidden'
)<{ readonly reason: string }>() {
    override publicMessage(): string {
        return this.reason
    }
}

/** A sink field failed validation (endpoint, filter, retry, credential rules). */
export class AuditSiemSinkInvalidError extends domainError(
    'AuditSiemSinkInvalidError',
    'validation'
)<{ readonly reason: string; readonly code?: string }>() {
    override publicMessage(): string {
        return this.code === undefined
            ? this.reason
            : `${this.code}: ${this.reason}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: this.code ?? 'sink_invalid',
            reason: this.reason,
            ...(this.code === undefined ? {} : { failureCode: this.code }),
        }
    }
}

/** Another sink at the same scope already uses this name. */
export class AuditSiemSinkNameTakenError extends domainError(
    'AuditSiemSinkNameTakenError',
    'conflict'
)<{ readonly name: string }>() {
    override publicMessage(): string {
        return `An audit SIEM sink named “${this.name}” already exists at this scope.`
    }
}

/** Someone else wrote first: the rowVersion the caller read is stale. */
export class AuditSiemSinkStaleError extends domainError(
    'AuditSiemSinkStaleError',
    'conflict'
)<{ readonly sinkId: string; readonly expectedRowVersion: number }>() {
    override publicMessage(): string {
        return 'This audit SIEM sink changed elsewhere. Reload it and try again.'
    }
}

const MANUAL_TEST_PATH =
    'Verify outbound network/DNS egress from the BFF host to the sink endpoint, then retry the connection test or check the persisted delivery ledger.'

/**
 * The sink could not be reached (DNS, connect, TLS, timeout).
 *
 * `bad_gateway` so the client sees an upstream failure; the public code is
 * `sink_unreachable` and names the dependency and manual path.
 */
export class AuditSiemSinkUnreachableError extends domainError(
    'AuditSiemSinkUnreachableError',
    'bad_gateway'
)<{
    readonly sinkId: string
    readonly reason: string
    readonly dependency?: string
    readonly manualPath?: string
}>() {
    override publicMessage(): string {
        return `sink_unreachable: dependency ${this.dependency ?? 'outbound_network'} is unavailable (${this.reason}). Manual path: ${this.manualPath ?? MANUAL_TEST_PATH}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'sink_unreachable',
            sinkId: this.sinkId,
            dependency: this.dependency ?? 'outbound_network',
            manualPath: this.manualPath ?? MANUAL_TEST_PATH,
            reason: this.reason,
        }
    }
}

/** The sink rejected the credential (HTTP 401/403). Names the HTTP status. */
export class AuditSiemSinkAuthFailedError extends domainError(
    'AuditSiemSinkAuthFailedError',
    'bad_gateway'
)<{
    readonly sinkId: string
    readonly httpStatus: number
    readonly reason: string
}>() {
    override publicMessage(): string {
        return `sink_auth_failed: HTTP ${String(this.httpStatus)} from the sink (${this.reason}). Manual path: rotate the sink credential and verify the collector token policy.`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'sink_auth_failed',
            sinkId: this.sinkId,
            httpStatus: this.httpStatus,
            reason: this.reason,
            manualPath:
                'Rotate the sink credential and verify the collector token policy.',
        }
    }
}

/** The sink responded but not with a success acknowledgement. */
export class AuditSiemSinkTestFailedError extends domainError(
    'AuditSiemSinkTestFailedError',
    'bad_gateway'
)<{
    readonly sinkId: string
    readonly httpStatus: number | null
    readonly reason: string
}>() {
    override publicMessage(): string {
        return `sink_test_failed${this.httpStatus === null ? '' : `: HTTP ${String(this.httpStatus)}`} (${this.reason})`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'sink_test_failed',
            sinkId: this.sinkId,
            httpStatus: this.httpStatus,
            reason: this.reason,
        }
    }
}
