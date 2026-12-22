import { domainError } from '@n0safe-labs/effect-core'

import type { PlatformPitrRefusalCode } from '@deployer/runtime-contracts/modules/platform-db-pitr'

export class PlatformPitrRefused extends domainError(
    'PlatformPitrRefused',
    'conflict'
)<{
    readonly code: PlatformPitrRefusalCode
    readonly reason: string
    readonly dependency: string | null
    readonly manualPath: string | null
}>() {
    override publicMessage() {
        return this.reason
    }
}

export function platformPitrRefused(input: {
    readonly code: PlatformPitrRefusalCode
    readonly reason: string
    readonly dependency?: string | null
    readonly manualPath?: string | null
}): PlatformPitrRefused {
    return new PlatformPitrRefused({
        code: input.code,
        reason: input.reason,
        dependency: input.dependency ?? null,
        manualPath: input.manualPath ?? null,
    })
}
