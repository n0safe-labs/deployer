import { formatBytes, formatDuration, formatNumber } from '../lib/format/format'

/** `<Bytes value={1536} />` -> "1.5 KiB", with the exact byte count in the tooltip. */
export function Bytes({
    value,
    decimals,
    className,
}: {
    value: number | null | undefined
    decimals?: number
    className?: string
}) {
    return (
        <span
            className={className}
            title={
                typeof value === 'number' && Number.isFinite(value)
                    ? `${formatNumber(value)} bytes`
                    : undefined
            }
        >
            {formatBytes(value, decimals)}
        </span>
    )
}

/** `<Duration ms={185000} />` -> "3m 05s", with the exact milliseconds in the tooltip. */
export function Duration({
    ms,
    className,
}: {
    ms: number | null | undefined
    className?: string
}) {
    return (
        <span
            className={className}
            title={
                typeof ms === 'number' && Number.isFinite(ms)
                    ? `${formatNumber(ms)} ms`
                    : undefined
            }
        >
            {formatDuration(ms)}
        </span>
    )
}

/** `<Num value={1234567} />` -> "1,234,567"; unreadable input is an em dash, never 0. */
export function Num({
    value,
    className,
}: {
    value: number | null | undefined
    className?: string
}) {
    return <span className={className}>{formatNumber(value)}</span>
}
