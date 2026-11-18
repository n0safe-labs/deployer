/**
 * Log console — the one log surface.
 *
 * `LogConsole` renders; `useLogSource` is the adapter contract every mount
 * satisfies; the `to*LogLines` mappers turn producer DTOs into one line shape.
 * Activity events are deliberately absent: they are events, not logs.
 */
export {
    LogConsole,
    type LogConsoleProps,
} from './LogConsole'
export {
    useLogSource,
    type LogSourceInput,
    type LogSourceState,
    type LogSourceStatus,
} from './use-log-source'
export {
    toContainerLogLines,
    toDeploymentLogLines,
    toServiceReplicaLogLines,
    type ContainerScope,
    type ServiceReplicaScope,
} from './adapters'
export {
    LOG_LEVELS,
    formatLogTimestamp,
    isLogLevel,
    levelFrom,
    type LogLevel,
    type LogLine,
} from './log-line'
export {
    DEFAULT_LOG_SEARCH_STATE,
    LOG_SEARCH_KEYS,
    countLinesAfter,
    countLogLevels,
} from './log-search'
export {
    filterLogLines,
    findMatchRanges,
    logSearchState,
    matchLogLines,
    parseLogSearchState,
    serialiseLogSearchState,
    type LineMatch,
    type LogMatchIndex,
    type LogSearchState,
} from './log-search'
export {
    DEFAULT_CONSOLE_CAP,
    LogRingBuffer,
    type ConsoleCap,
    type RingBufferSnapshot,
} from './ring-buffer'
export {
    highlightSegments,
    parseLogLine,
    type HighlightedSegment,
    type MatchRange,
    type ParsedLogLine,
} from './parse'
