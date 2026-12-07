import { Context } from 'effect'

import { RELAY_VERSION } from '../config/relay-config'

/**
 * The relay's Prometheus-compatible counters. Session and tunnel code only
 * increments names, never payloads or credentials; the renderer escapes label
 * values and emits one HELP/TYPE pair per base metric.
 */
export type RelayMetricsShape = {
    increment(name: string, labels?: Readonly<Record<string, string>>): void
    setGauge(name: string, value: number): void
    render(): string
}

type Series = {
    readonly name: string
    readonly labels: Readonly<Record<string, string>>
}

export class RelayMetrics extends Context.Service<
    RelayMetrics,
    RelayMetricsShape
>()('relay/Metrics') {
    static readonly live = class RelayMetricsImpl implements RelayMetricsShape {
        private readonly counters = new Map<
            string,
            { series: Series; value: number }
        >()
        private readonly gauges = new Map<
            string,
            { series: Series; value: number }
        >()

        increment(
            name: string,
            labels: Readonly<Record<string, string>> = {}
        ): void {
            const series = { name: sanitizeName(name), labels }
            const key = seriesKey(series)
            const current = this.counters.get(key)
            this.counters.set(key, {
                series,
                value: (current?.value ?? 0) + 1,
            })
        }

        setGauge(name: string, value: number): void {
            const series = { name: sanitizeName(name), labels: {} }
            this.gauges.set(seriesKey(series), { series, value })
        }

        render(): string {
            const lines: string[] = []
            this.renderGroup(lines, 'counter', this.counters)
            this.renderGroup(lines, 'gauge', this.gauges)
            lines.push('# HELP relay_uptime_seconds Process uptime in seconds')
            lines.push('# TYPE relay_uptime_seconds gauge')
            lines.push(`relay_uptime_seconds ${process.uptime().toFixed(3)}`)
            lines.push(
                `relay_build_info{version="${escapeLabel(RELAY_VERSION)}"} 1`
            )
            return `${lines.join('\n')}\n`
        }

        private renderGroup(
            lines: string[],
            type: 'counter' | 'gauge',
            values: Map<string, { series: Series; value: number }>
        ): void {
            if (values.size === 0) return
            const byName = new Map<
                string,
                { series: Series; value: number }[]
            >()
            for (const entry of values.values()) {
                const group = byName.get(entry.series.name) ?? []
                group.push(entry)
                byName.set(entry.series.name, group)
            }
            for (const [name, group] of byName) {
                lines.push(`# HELP ${name} Relay ${name}`)
                lines.push(`# TYPE ${name} ${type}`)
                for (const { series, value } of group) {
                    lines.push(
                        `${name}${formatLabels(series.labels)} ${String(value)}`
                    )
                }
            }
        }
    }
}

function sanitizeName(name: string): string {
    return name.replace(/[^a-zA-Z0-9_:]/g, '_')
}

function seriesKey(series: Series): string {
    const labels = Object.entries(series.labels)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, value]) => `${key}=${value}`)
        .join(',')
    return `${series.name}|${labels}`
}

function formatLabels(labels: Readonly<Record<string, string>>): string {
    const entries = Object.entries(labels)
    if (entries.length === 0) return ''
    return `{${entries
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, value]) => `${sanitizeName(key)}="${escapeLabel(value)}"`)
        .join(',')}}`
}

function escapeLabel(value: string): string {
    return value
        .replaceAll('\\', '\\\\')
        .replaceAll('\n', '\\n')
        .replaceAll('"', '\\"')
}
