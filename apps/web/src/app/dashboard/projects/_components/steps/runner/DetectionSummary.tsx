'use client'

import { Sparkles, ChevronDown, ChevronRight } from 'lucide-react'
import { useState } from 'react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import {
    Collapsible,
    CollapsibleTrigger,
    CollapsibleContent,
} from '@n0safe-labs/ui/components/shadcn/collapsible'

import type { useRunnerDetection } from '../runner-detection-context'

/** Compact detection summary — one line + expandable details. */
export function DetectionSummary({
    hints,
    builderId,
}: {
    hints: ReturnType<typeof useRunnerDetection>['hints']
    builderId: string | null
}) {
    const [open, setOpen] = useState(false)
    if (!hints) return null

    const summary = [
        hints.startCommand ? `start: ${hints.startCommand}` : null,
        hints.ports && hints.ports.length > 0
            ? `ports: ${hints.ports.join(', ')}`
            : null,
        hints.composeFile ? `compose: ${hints.composeFile}` : null,
        hints.composeServices?.length
            ? `${String(hints.composeServices.length)} sub-services`
            : null,
    ]
        .filter(Boolean)
        .join(' · ')

    const recommendations = hints.recommendations ?? []

    return (
        <div className="border-primary/30 bg-primary/5 rounded-lg border">
            <Collapsible open={open} onOpenChange={setOpen}>
                <CollapsibleTrigger asChild>
                    <button
                        type="button"
                        className="flex w-full items-center gap-2 px-3 py-2 text-left"
                    >
                        <Sparkles aria-hidden className="text-primary size-4 shrink-0" />
                        <span className="text-xs font-medium">
                            Auto-detected
                        </span>
                        {builderId && (
                            <Badge variant="outline" className="text-xs">
                                {builderId}
                            </Badge>
                        )}
                        {summary && (
                            <span className="text-muted-foreground min-w-0 flex-1 truncate text-xs">
                                {summary}
                            </span>
                        )}
                        {open ? (
                            <ChevronDown aria-hidden className="text-muted-foreground size-4 shrink-0" />
                        ) : (
                            <ChevronRight aria-hidden className="text-muted-foreground size-4 shrink-0" />
                        )}
                    </button>
                </CollapsibleTrigger>
                <CollapsibleContent className="border-t px-3 py-2">
                    {recommendations.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-muted-foreground text-xs tracking-wider uppercase">
                                Found
                            </span>
                            {recommendations.map((r) => (
                                <Badge
                                    key={`${r.kind}-${r.path}`}
                                    variant="secondary"
                                    className="gap-1.5 text-xs"
                                >
                                    <span className="capitalize">{r.kind}</span>
                                    <code className="text-muted-foreground font-mono text-xs">
                                        {r.path}
                                    </code>
                                </Badge>
                            ))}
                        </div>
                    )}
                    {recommendations.length === 0 && (
                        <p className="text-muted-foreground text-xs">
                            No additional files to recommend.
                        </p>
                    )}
                </CollapsibleContent>
            </Collapsible>
        </div>
    )
}
