import { REQUEST_EVENT_RETENTION_DAYS } from './requests.types'

const DAY_MS = 24 * 60 * 60 * 1000

/** The oldest instant the bounded store keeps. Everything before it is pruned. */
export function retentionCutoff(
    now: Date,
    days: number = REQUEST_EVENT_RETENTION_DAYS
): Date {
    return new Date(now.getTime() - days * DAY_MS)
}
