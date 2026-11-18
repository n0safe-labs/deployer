/**
 * One format per quantity. Import from here — never format a number inline.
 */

export { formatBytes } from './bytes'
export { formatDurationMs, formatDurationSeconds } from './duration'
export { formatNumber, type NumberOptions } from './number'
export {
    formatPercent,
    type PercentOptions,
    type PercentScale,
} from './percent'
