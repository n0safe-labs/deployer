import { domainError } from '@n0safe-labs/effect-core'

import type { PlatformPitrDependencyCode } from '@deployer/runtime-contracts/modules/platform-db-pitr'

export class PlatformPitrDependencyMissing extends domainError(
    'PlatformPitrDependencyMissing',
    'dependency_missing'
)<{
    readonly code: PlatformPitrDependencyCode
    readonly reason: string
    readonly dependency: string
    readonly manualPath: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

export function platformPitrDependencyMissing(input: {
    readonly code: PlatformPitrDependencyCode
    readonly reason: string
    readonly dependency: string
    readonly manualPath: string
}): PlatformPitrDependencyMissing {
    return new PlatformPitrDependencyMissing(input)
}
