import { formatUtc, PLACEHOLDER, toDate } from '@deployer/ui/dashboard'

/**
 * One timestamp format for every fleet log surface: UTC date and time, matching the absolute
 * `<Time>` tooltip. An unreadable value shows the placeholder, never a raw ISO string.
 */
export function formatLogTime(value: string | null | undefined): string {
    const date = toDate(value)
    return date === null ? PLACEHOLDER : formatUtc(date)
}
