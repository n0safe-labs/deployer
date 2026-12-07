import type { ReleaseLogs } from '@deployer/bff-contracts'

type ReleaseLogLine = ReleaseLogs['lines'][number]

export function formatLogLine(line: ReleaseLogLine): string {
    const phase = line.phase === null ? '' : ` [${line.phase}]`
    return `${line.at} ${line.level}${phase}: ${line.text}`
}

export function renderLogs(logs: ReleaseLogs, releaseId: string): string {
    if (logs.lines.length === 0) {
        return `No log lines for release ${releaseId}.`
    }
    return logs.lines.map(formatLogLine).join('\n')
}
