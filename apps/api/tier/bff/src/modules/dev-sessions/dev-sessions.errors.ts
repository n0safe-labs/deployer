import { domainError } from '@n0safe-labs/effect-core'

import type { DevSessionRefusalCode } from './dev-sessions.types'

/**
 * A runtime dev-session refusal, preserved verbatim (`code` + `reason`) so
 * the screen switches on the runtime's code and shows the runtime's sentence
 * (the releases/services pattern). `*_not_found` codes use the not-found
 * variant so HTTP mapping stays 404; every other code is a conflict.
 */
export class DevSessionRefusedError extends domainError(
    'DevSessionRefusedError',
    'conflict'
)<{
    readonly code: DevSessionRefusalCode
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

export class DevSessionNotFoundError extends domainError(
    'DevSessionNotFoundError',
    'not_found'
)<{
    readonly code: DevSessionRefusalCode
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

export function isDevSessionNotFoundCode(code: DevSessionRefusalCode): boolean {
    return (
        code === 'environment_not_found' ||
        code === 'dev_session_not_found' ||
        code === 'service_not_found'
    )
}
