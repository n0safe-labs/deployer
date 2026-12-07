import { domainError } from '@n0safe-labs/effect-core'

import type { SetupIssue } from '@deployer/setup-contracts'

/**
 * Setup-engine failures, split by the transport kind each one maps to.
 *
 * The engine reports a stable `code` alongside the sentence so a CLI can map an
 * exit code and the UI can pick a card without matching on prose. The oRPC
 * boundary turns `kind` into the HTTP status; the code travels in `publicData`.
 */
export class SetupRunConflict extends domainError(
    'SetupRunConflict',
    'conflict'
)<{ readonly code: string; readonly reason: string }>() {
    override publicData() {
        return { code: this.code }
    }

    override publicMessage() {
        return this.reason
    }
}

export class SetupRunValidation extends domainError(
    'SetupRunValidation',
    'validation'
)<{
    readonly code: string
    readonly reason: string
    readonly issues?: readonly SetupIssue[]
}>() {
    override publicData() {
        return {
            code: this.code,
            ...(this.issues === undefined ? {} : { issues: this.issues }),
        }
    }

    override publicMessage() {
        return this.reason
    }
}

export class SetupRunDependency extends domainError(
    'SetupRunDependency',
    'dependency_missing'
)<{ readonly code: string; readonly reason: string }>() {
    override publicData() {
        return { code: this.code }
    }

    override publicMessage() {
        return this.reason
    }
}

export class SetupRunInternal extends domainError(
    'SetupRunInternal',
    'bad_gateway'
)<{ readonly code: string; readonly reason: string }>() {
    override publicData() {
        return { code: this.code }
    }

    override publicMessage() {
        return this.reason
    }
}

export type SetupRunFailure =
    | SetupRunConflict
    | SetupRunValidation
    | SetupRunDependency
    | SetupRunInternal

/** Coerce an unknown thrown value to the sentence a client may see. */
export function reasonOf(error: unknown): string {
    if (typeof error === 'object' && error !== null) {
        const publicMessage = (error as { publicMessage?: unknown })
            .publicMessage
        if (typeof publicMessage === 'function') {
            const message: unknown = (publicMessage as () => unknown).call(
                error
            )
            if (typeof message === 'string' && message.length > 0)
                return message
        }
        if (error instanceof Error && error.message.length > 0) {
            return error.message
        }
    }
    return String(error)
}
