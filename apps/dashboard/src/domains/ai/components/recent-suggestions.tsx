'use client'

import {
    Duration,
    NotChecked,
    Panel,
    ReadError,
    SkeletonRows,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import {
    aiKindLabel,
    costText,
    suggestionStatusMark,
    tokenText,
} from '../models'

import type { AiSuggestion } from '../types'

/**
 * The recorded suggestions for the selected reference. This is the audit view,
 * not a second copy of the answer: the newest one may also be the suggestion
 * above, but an older row is how "what did it say before the evidence moved"
 * stays answerable.
 */
export function RecentSuggestions({
    items,
    pending,
    error,
    notChecked,
    onRetry,
}: {
    items: AiSuggestion[]
    pending: boolean
    error: unknown
    notChecked: boolean
    onRetry: () => void
}) {
    return (
        <Panel
            title="Recent suggestions for this reference"
            meta={pending ? undefined : String(items.length)}
            description="Newest first. Tokens and cost are shown as the server recorded them; a value the provider omitted says “Not recorded”."
            padded
        >
            {notChecked ? (
                <NotChecked
                    sources={['the suggestion ledger']}
                    onRetry={onRetry}
                />
            ) : null}

            {pending ? (
                <SkeletonRows rows={4} />
            ) : error !== null && items.length === 0 ? (
                <ReadError what="the recorded suggestions" onRetry={onRetry} />
            ) : items.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                    No suggestion has been recorded for this reference yet.
                </p>
            ) : (
                <ul className="divide-border divide-y">
                    {items.map((item) => {
                        const mark = suggestionStatusMark(item.status)
                        return (
                            <li
                                key={item.id}
                                className="space-y-2 py-3 first:pt-0 last:pb-0"
                            >
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                    <StatusMark
                                        tone={mark.tone}
                                        word={mark.word}
                                    />
                                    <span className="font-medium">
                                        {aiKindLabel(item.kind)}
                                    </span>
                                    <Time
                                        value={item.createdAt}
                                        className="text-muted-foreground"
                                    />
                                </div>
                                <dl className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-sm">
                                    <div className="flex gap-1">
                                        <dt>Provider</dt>
                                        <dd className="text-foreground font-mono text-xs">
                                            {item.provider}
                                        </dd>
                                    </div>
                                    <div className="flex gap-1">
                                        <dt>Model</dt>
                                        <dd className="text-foreground font-mono text-xs">
                                            {item.model}
                                        </dd>
                                    </div>
                                    <div className="flex gap-1">
                                        <dt>Tokens</dt>
                                        <dd>
                                            {tokenText(item.promptTokens)} in /{' '}
                                            {tokenText(item.completionTokens)}{' '}
                                            out
                                        </dd>
                                    </div>
                                    <div className="flex gap-1">
                                        <dt>Latency</dt>
                                        <dd>
                                            <Duration ms={item.latencyMs} />
                                        </dd>
                                    </div>
                                    <div className="flex gap-1">
                                        <dt>Cost</dt>
                                        <dd>{costText(item.costUsd)}</dd>
                                    </div>
                                </dl>
                                {item.refusalCode === null ? null : (
                                    <p className="font-mono text-xs">
                                        refused: {item.refusalCode}
                                    </p>
                                )}
                            </li>
                        )
                    })}
                </ul>
            )}
        </Panel>
    )
}
