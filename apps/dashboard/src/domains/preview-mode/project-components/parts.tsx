'use client'

import { AppLink } from '@/lib/app-link'

import { Badge, StatusMark, Time } from '@deployer/ui/dashboard'

import { HEALTH_MARK, SEVERITY_MARK, STATUS_MARK } from './wiring-model'

import type { PreviewStatus, Violation, WiringHealth } from '../types'

/** Small shared pieces of the project's Previews screens. */

export function DeploymentStatus({ status }: { status: PreviewStatus }) {
    const mark = STATUS_MARK[status]
    return <StatusMark tone={mark.tone} word={mark.word} />
}

export function HealthMark({ health }: { health: WiringHealth }) {
    const mark = HEALTH_MARK[health]
    return <StatusMark tone={mark.tone} word={mark.word} />
}

export function PinnedBadge() {
    return <Badge>Pinned</Badge>
}

/** "expires in 3 days", or "no expiry". */
export function ExpiryText({ value, className }: { value: string | null; className?: string }) {
    if (value === null) return <span className={className}>No expiry</span>
    return (
        <span className={className}>
            Expires <Time value={value} />
        </span>
    )
}

/**
 * Things worth a look, calmly: a mark with a word, one sentence, and a way to the preview. No
 * red banner; the list is the whole message.
 */
export function ViolationList({ violations, projectId, emptyText }: { violations: readonly Violation[]; projectId: string; emptyText: string }) {
    if (violations.length === 0) return <p className="text-muted-foreground px-4 py-3">{emptyText}</p>
    return (
        <ul className="divide-border divide-y">
            {violations.map((violation, index) => {
                const mark = SEVERITY_MARK[violation.severity]
                return (
                    <li key={`${violation.previewId ?? 'policy'}-${String(index)}`} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-4 py-3">
                        <span className="w-24 shrink-0">
                            <StatusMark tone={mark.tone} word={mark.word} />
                        </span>
                        <span className="min-w-0 flex-1 text-sm">{violation.message}</span>
                        {violation.previewId === null ? null : (
                            <AppLink href={`/releases/previews/${violation.previewId}`} className="text-sm hover:underline">
                                View preview
                            </AppLink>
                        )}
                    </li>
                )
            })}
        </ul>
    )
}
