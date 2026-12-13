/**
 * The dashboard's pure formatters: lean single-purpose modules, one per
 * concern, re-exported here as the `@/lib/format` surface. All are
 * deterministic (UTC-pinned dates, explicit clock for relative times) with
 * an `—` fallback for absent/invalid input, except `humanizeStamps`, which
 * intentionally keeps the viewer's local form it has always had.
 */

export { formatBytes, type FormatBytesOptions } from './bytes'
export {
    formatDate,
    formatDateTime,
    formatClock,
    formatTime,
    type DateTimeInput,
} from './date'
export { formatDurationMs, formatDurationSeconds } from './duration'
export {
    humanizeDateTime,
    humanizeStamps,
    humanizeTimestamps,
} from './humanize'
export { formatInteger, formatNumber, type FormatNumberOptions } from './number'
export {
    formatPercent,
    type FormatPercentOptions,
    type PercentScale,
} from './percent'
export { textValue } from './text'
export { formatAbsoluteTime, formatRelativeTime } from './time'
