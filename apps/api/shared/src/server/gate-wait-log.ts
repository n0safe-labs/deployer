import { logger } from '@n0safe-labs/logger'

import { getBootId } from './bootstrap'

export type GateWaitLogLevel = 'info' | 'warn'

export type GateWaitLog = (
    level: GateWaitLogLevel,
    message: string,
    fields: Record<string, unknown>
) => void

/**
 * Gate-wait lifecycle lines bound to one app's structured logger.
 *
 * Scope is the app name, and `app`/`bootId` ride every line so a boot's wait
 * (start → denials → release/timeout) can be followed from main.ts without
 * repeating the binding at each call site.
 */
export function createGateWaitLog(
    appName: string,
    extra: Record<string, unknown> = {}
): GateWaitLog {
    const log = logger.scope(appName).child({
        app: appName,
        bootId: getBootId(),
        ...extra,
    })
    return (level, message, fields) => {
        if (level === 'warn') log.warn(message, fields)
        else log.info(message, fields)
    }
}
