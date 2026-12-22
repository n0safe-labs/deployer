'use client'

import { TriangleAlert } from 'lucide-react'

import { Panel } from '@deployer/ui/dashboard'

import { visibleViolations } from '../../routing-policy/violations-view'

import { narrowingCopy, violationsCopy } from './narrowing-copy'

import type { SchemaEditorContext } from './types'

/**
 * The allow-policy violations that touch this node, with the holder and the policy group named.
 * Existing values are never rewritten; the row stays visible and deploys stay blocked.
 */
export function ViolationsPanel({ ctx }: { ctx: SchemaEditorContext }) {
    const items = visibleViolations(
        ctx.state,
        ctx.schemaCtx,
        ctx.specs,
        ctx.nodeId
    )
    if (items.length === 0) return null
    return (
        <Panel
            title={violationsCopy.panelHeading(
                violationsCopy.count(items.length)
            )}
            description={violationsCopy.panelDescription}
            as="h3"
        >
            <div className="space-y-2 px-4 py-3 text-sm">
                <p className="text-fault flex items-center gap-1.5 text-xs font-medium">
                    <TriangleAlert aria-hidden className="size-3.5" />
                    {violationsCopy.blocked}
                </p>
                <ul className="space-y-2">
                    {items.map((item, index) => (
                        <li
                            key={`${item.nodeId}-${item.key}-${String(index)}`}
                            className="border-border rounded-lg border px-3 py-2"
                        >
                            <p className="font-mono text-xs">
                                {violationsCopy.line(item.code, item.key)}
                            </p>
                            <p>{item.message}</p>
                            <p className="text-muted-foreground text-xs">
                                {violationsCopy.policyLine(item.policyName)}
                            </p>
                        </li>
                    ))}
                </ul>
                <p className="text-muted-foreground text-xs">
                    {violationsCopy.noSilentFix}
                </p>
            </div>
        </Panel>
    )
}
