'use client'

import {
    Badge,
    Button,
    Duration,
    EmptyState,
    errorMessage,
    InlineAlert,
    KeyValueList,
    Panel,
    SkeletonRows,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { offlineRefusalFromError } from '@/lib/offline/policy'

import {
    aiKindLabel,
    aiRefusalCopy,
    aiRefusalFromError,
    costText,
    suggestionStatusMark,
    tokenText,
} from '../models'

import type { AiSuggestion } from '../types'

/**
 * The suggestion, alone in its own block.
 *
 * ── WHY THE LABEL IS SO BLUNT ───────────────────────────────────────────────
 * A model's paragraph reads like an instruction. It is not one: it has no tools,
 * cannot deploy, roll back, approve, reveal a secret or edit anything, and this
 * screen offers no control that claims to apply it. The title says so before the
 * paragraph is read, and the body repeats it after.
 *
 * A refusal is a recorded answer, not an error to hide: the typed code and its
 * plain sentence are shown instead of a suggestion.
 */
export function SuggestionPanel({
    suggestion,
    pending,
    error,
    canAsk,
    blockedReason,
    onAsk,
}: {
    suggestion: AiSuggestion | null
    pending: boolean
    error: unknown
    canAsk: boolean
    blockedReason: string | null
    onAsk: () => void
}) {
    const refusalCode = offlineRefusalFromError(error)
        ? 'offline_read_only'
        : aiRefusalFromError(error)
    const refusal =
        suggestion !== null && suggestion.status !== 'succeeded'
            ? aiRefusalCopy(suggestion.refusalCode)
            : null

    return (
        <Panel
            title="Suggestion — a human must act"
            description="Advisory text from a model. It cannot deploy, roll back, approve or reveal a secret, and nothing on this screen applies it."
            actions={
                <Button
                    variant="primary"
                    loading={pending}
                    disabled={!canAsk || pending}
                    onClick={onAsk}
                >
                    Ask for a suggestion
                </Button>
            }
            padded
        >
            <div className="space-y-4">
                {blockedReason === null ? null : (
                    <p className="text-muted-foreground text-sm">
                        {blockedReason}
                    </p>
                )}

                {pending ? (
                    <SkeletonRows rows={4} />
                ) : error !== null ? (
                    <InlineAlert
                        tone="danger"
                        title={
                            refusalCode === null
                                ? 'The suggestion was not produced'
                                : aiRefusalCopy(refusalCode).title
                        }
                    >
                        {refusalCode === null
                            ? errorMessage(error)
                            : aiRefusalCopy(refusalCode).body}
                    </InlineAlert>
                ) : suggestion === null ? (
                    <EmptyState
                        title="No suggestion yet"
                        hint="Choose a reference above, then ask. The evidence beside this panel is the record the server will ground the answer in."
                    />
                ) : refusal !== null ? (
                    <InlineAlert tone="warn" title={refusal.title}>
                        <span className="font-mono text-xs">
                            {suggestion.refusalCode ?? 'no_refusal_code'}
                        </span>
                        <br />
                        {refusal.body}
                    </InlineAlert>
                ) : suggestion.suggestion === null ||
                  suggestion.suggestion.trim() === '' ? (
                    <InlineAlert
                        tone="info"
                        title="No text was recorded for this answer"
                    >
                        The suggestion row exists, but the provider returned no
                        text. Nothing is inferred here.
                    </InlineAlert>
                ) : (
                    <div className="space-y-4">
                        <div className="flex flex-wrap items-center gap-2">
                            <StatusMark
                                tone={
                                    suggestionStatusMark(suggestion.status).tone
                                }
                                word={
                                    suggestionStatusMark(suggestion.status).word
                                }
                            />
                            <Badge>Advisory only</Badge>
                            <Badge>{aiKindLabel(suggestion.kind)}</Badge>
                        </div>
                        <p className="max-w-prose whitespace-pre-wrap">
                            {suggestion.suggestion}
                        </p>
                        <p className="text-muted-foreground border-border border-t pt-3 text-sm">
                            A suggestion is not a decision. A person has to act,
                            and the action happens on its own screen with its
                            own confirmation.
                        </p>
                    </div>
                )}

                {suggestion === null ? null : (
                    <KeyValueList
                        className="border-border border-t pt-3"
                        items={[
                            {
                                label: 'Provider',
                                value: suggestion.provider,
                                mono: true,
                            },
                            {
                                label: 'Model',
                                value: suggestion.model,
                                mono: true,
                            },
                            {
                                label: 'Input tokens',
                                value: tokenText(suggestion.promptTokens),
                            },
                            {
                                label: 'Output tokens',
                                value: tokenText(suggestion.completionTokens),
                            },
                            {
                                label: 'Latency',
                                value: <Duration ms={suggestion.latencyMs} />,
                            },
                            {
                                label: 'Cost',
                                value: costText(suggestion.costUsd),
                            },
                            {
                                label: 'Recorded',
                                value: <Time value={suggestion.createdAt} />,
                            },
                        ]}
                    />
                )}
            </div>
        </Panel>
    )
}
