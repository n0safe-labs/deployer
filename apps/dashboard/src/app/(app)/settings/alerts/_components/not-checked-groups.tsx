'use client'

import { copy } from '@/domains/alerts/copy'
import type { NotCheckedGroup } from '@/domains/alerts/model'

/** Typed notChecked facts grouped by source/reason: incomplete, never clear. */
export function NotCheckedGroups({
    groups,
    className,
}: {
    groups: readonly NotCheckedGroup[]
    className?: string
}) {
    if (groups.length === 0) return null
    return (
        <ul className={className}>
            {groups.map((group) => (
                <li key={`${group.source}\u0000${group.reason}`}>
                    <span className="font-mono">
                        {copy.evaluator.notCheckedLine(
                            group.source,
                            group.reason,
                            group.count
                        )}
                    </span>
                    {group.refs.length === 0 ? null : (
                        <span className="text-muted-foreground">
                            {copy.common.separator}
                            {copy.evaluator.notCheckedRefs(
                                group.refs.join(', ')
                            )}
                        </span>
                    )}
                </li>
            ))}
        </ul>
    )
}
