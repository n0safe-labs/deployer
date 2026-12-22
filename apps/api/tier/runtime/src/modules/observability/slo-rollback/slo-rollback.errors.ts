import { domainError } from '@n0safe-labs/effect-core'

import type { SloRollbackRefusalCode } from '@deployer/runtime-contracts/modules/observability/slo-rollback'

/** A typed refusal of an SLO rollback request; the controller maps it to its declared ORPC error. */
export class SloRollbackRefused extends domainError(
    'SloRollbackRefused',
    'conflict'
)<{
    readonly code: SloRollbackRefusalCode
    readonly reason: string
    readonly dependency: string | null
    readonly manualPath: string | null
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** Plain helper for constructing the one refusal error in one place. */
export function sloRollbackRefused(
    code: SloRollbackRefusalCode,
    reason: string,
    options: {
        readonly dependency?: string | null
        readonly manualPath?: string | null
    } = {}
): SloRollbackRefused {
    return new SloRollbackRefused({
        code,
        reason,
        dependency: options.dependency ?? null,
        manualPath: options.manualPath ?? null,
    })
}
