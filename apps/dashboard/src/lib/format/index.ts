/**
 * The dashboard's pure formatters: lean single-purpose modules, one per
 * concern, re-exported here as the `@/lib/format` surface. All are
 * deterministic (UTC-pinned dates, explicit clock for relative times) with
 * an `—` fallback for absent/invalid input, except `humanizeStamps`, which
 * intentionally keeps the viewer's local form it has always had.
 */

export { formatBytes, type FormatBytesOptions } from './bytes-number/bytes'
export {
    formatDate,
    formatDateTime,
    formatClock,
    formatTime,
    type DateTimeInput,
} from './time/date'
export { formatDurationMs, formatDurationSeconds } from './time/duration'
export {
    humanizeDateTime,
    humanizeStamps,
    humanizeTimestamps,
} from './text-humanize/humanize'
export {
    formatInteger,
    formatNumber,
    type FormatNumberOptions,
} from './bytes-number/number'
export {
    formatPercent,
    type FormatPercentOptions,
    type PercentScale,
} from './bytes-number/percent'
export { textValue } from './text-humanize/text'
export { formatAbsoluteTime, formatRelativeTime } from './time/time'
