import { domainError } from '@n0safe-labs/effect-core'

/**
 * Upgrade failures. The coordinator reports a stable code so the CLI can map an
 * exit code without matching on prose; the oRPC boundary turns `kind` into the
 * HTTP status.
 */
export class UpgradeConflict extends domainError(
    'UpgradeConflict',
    'conflict'
)<{ readonly code: string; readonly reason: string }>() {
    override publicData() {
        return { code: this.code }
    }

    override publicMessage() {
        return this.reason
    }
}

export class UpgradeValidation extends domainError(
    'UpgradeValidation',
    'validation'
)<{ readonly code: string; readonly reason: string }>() {
    override publicData() {
        return { code: this.code }
    }

    override publicMessage() {
        return this.reason
    }
}

export class UpgradeDependency extends domainError(
    'UpgradeDependency',
    'dependency_missing'
)<{ readonly code: string; readonly reason: string }>() {
    override publicData() {
        return { code: this.code }
    }

    override publicMessage() {
        return this.reason
    }
}

export class UpgradeInternal extends domainError(
    'UpgradeInternal',
    'bad_gateway'
)<{ readonly code: string; readonly reason: string }>() {
    override publicData() {
        return { code: this.code }
    }

    override publicMessage() {
        return this.reason
    }
}

export type UpgradeFailure =
    UpgradeConflict | UpgradeValidation | UpgradeDependency | UpgradeInternal

export const upgradeReason = (error: unknown): string => {
    if (typeof error === 'object' && error !== null) {
        const publicMessage = (error as { publicMessage?: unknown })
            .publicMessage
        if (typeof publicMessage === 'function') {
            // Call on the error, not detached: the method reads its own fields.
            const message: unknown = (
                publicMessage as (this: unknown) => unknown
            ).call(error)
            if (typeof message === 'string') return message
        }
        if (error instanceof Error) return error.message
    }
    return String(error)
}
