'use client'

import { RefreshCw } from 'lucide-react'

import {
    Badge,
    Button,
    EmptyState,
    InlineAlert,
    KeyValueList,
    Missing,
    Panel,
    ReadError,
    SkeletonRows,
    StatusBadge,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { isForbiddenError, isNotFound } from '@/lib/errors/http-errors'
import { Fleet } from '@/routes'

import {
    useNodeTelemetry,
    useNodeTelemetrySnapshots,
} from '../hooks/node-telemetry-hooks'
import { nodeTelemetryCopy } from '../models/node-telemetry-copy'
import {
    nodeTelemetryPanelState,
    nodeTelemetryTone,
    type NodeTelemetryPanelState,
} from '../models/node-telemetry-model'

function TelemetryFacts({ state }: { state: NodeTelemetryPanelState }) {
    const missing = state.facts.filter((fact) => fact.value === null)
    return (
        <section className="space-y-3">
            <h3 className="font-medium">{nodeTelemetryCopy.factsHeading}</h3>
            <KeyValueList
                items={state.facts.map((fact) => ({
                    label: fact.label,
                    value:
                        fact.value === null ? (
                            <Badge>{nodeTelemetryCopy.factUnknown}</Badge>
                        ) : (
                            fact.value
                        ),
                }))}
            />
            {missing.length > 0 ? (
                <div className="space-y-2">
                    <h4 className="text-muted-foreground text-sm font-medium">
                        {nodeTelemetryCopy.missingHeading}
                    </h4>
                    <ul className="text-muted-foreground list-disc space-y-1 pl-5 text-sm">
                        {missing.map((fact) => (
                            <li key={fact.key}>
                                {nodeTelemetryCopy.missingLine(
                                    fact.label,
                                    fact.unknownReason ??
                                        nodeTelemetryCopy.unknownReason
                                )}
                            </li>
                        ))}
                    </ul>
                </div>
            ) : null}
        </section>
    )
}

function TelemetryRedacted({ fields }: { fields: readonly string[] }) {
    return (
        <section className="space-y-2">
            <h3 className="font-medium">{nodeTelemetryCopy.redactedTitle}</h3>
            {fields.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                    {nodeTelemetryCopy.redactedNone}
                </p>
            ) : (
                <>
                    <p className="text-muted-foreground text-sm">
                        {nodeTelemetryCopy.redactedHint}
                    </p>
                    <ul className="flex flex-wrap gap-2">
                        {fields.map((field) => (
                            <li
                                key={field}
                                className="rounded-md border px-2 py-1 font-mono text-xs"
                            >
                                {field}
                            </li>
                        ))}
                    </ul>
                </>
            )}
        </section>
    )
}

function RecentSnapshots({ nodeId }: { nodeId: string }) {
    const snapshots = useNodeTelemetrySnapshots(nodeId, 5)
    if (snapshots.data === undefined) return null
    const items = snapshots.data.items
    return (
        <section className="space-y-2">
            <h3 className="font-medium">{nodeTelemetryCopy.recentTitle}</h3>
            {items.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                    {nodeTelemetryCopy.recentEmpty}
                </p>
            ) : (
                <ul className="divide-border divide-y text-sm">
                    {items.map((item) => (
                        <li
                            key={item.id}
                            className="flex flex-wrap items-center justify-between gap-2 py-2"
                        >
                            <StatusMark
                                tone={nodeTelemetryTone(item.freshness)}
                                word={
                                    nodeTelemetryCopy.freshness[item.freshness]
                                }
                            />
                            <Time value={item.collectedAt} />
                        </li>
                    ))}
                </ul>
            )}
        </section>
    )
}

/**
 * Node-agent hardware telemetry snapshot panel (H09 feature 2).
 *
 * Reads `nodeTelemetry.inventory` (plus recent snapshots); every state word is
 * explicit: unknown/stale/fresh carry a mark, reason and age, never healthy.
 */
export function NodeTelemetryPanel({ nodeId }: { nodeId: string }) {
    const query = useNodeTelemetry(nodeId)
    const data = query.data
    const error = query.error
    const loading = query.isPending && data === undefined
    const failedWithoutData = query.isError && data === undefined
    const state = nodeTelemetryPanelState(data)
    const tone = nodeTelemetryTone(state.state)
    const refresh = () => {
        void query.refetch()
    }

    const body = loading ? (
        <SkeletonRows rows={6} />
    ) : failedWithoutData ? (
        isNotFound(error) ? (
            <Missing
                what={nodeTelemetryCopy.notFoundWhat}
                hint={nodeTelemetryCopy.notFoundHint}
                action={{
                    label: nodeTelemetryCopy.backToFleet,
                    href: Fleet(),
                }}
            />
        ) : isForbiddenError(error) ? (
            <InlineAlert tone="warn" title={nodeTelemetryCopy.forbiddenTitle}>
                {nodeTelemetryCopy.forbiddenHint}
            </InlineAlert>
        ) : (
            <ReadError what={nodeTelemetryCopy.readWhat} onRetry={refresh} />
        )
    ) : (
        <div className="space-y-6">
            {query.isError ? (
                <InlineAlert
                    tone="warn"
                    title={nodeTelemetryCopy.staleReadTitle}
                >
                    {nodeTelemetryCopy.staleReadMessage}
                </InlineAlert>
            ) : null}

            {state.snapshot === null ? (
                <EmptyState
                    title={nodeTelemetryCopy.emptyTitle}
                    hint={state.reason ?? nodeTelemetryCopy.emptyHint}
                />
            ) : (
                <>
                    {state.reason === null && state.ageLabel === null ? null : (
                        <div className="space-y-2">
                            {state.reason === null ? null : (
                                <p className="text-sm">{state.reason}</p>
                            )}
                            {state.ageLabel === null ? null : (
                                <p className="text-muted-foreground text-sm">
                                    {nodeTelemetryCopy.staleAge(state.ageLabel)}
                                </p>
                            )}
                        </div>
                    )}

                    <KeyValueList
                        items={[
                            {
                                label: nodeTelemetryCopy.sourceLabel,
                                value:
                                    state.source === null
                                        ? nodeTelemetryCopy.noSource
                                        : nodeTelemetryCopy.sourceValue(
                                              state.source.identity,
                                              state.source.version
                                          ),
                            },
                            {
                                label: nodeTelemetryCopy.observedLabel,
                                value:
                                    state.observedAt === null ? null : (
                                        <Time
                                            value={state.observedAt}
                                            mode="absolute"
                                        />
                                    ),
                                hidden: state.observedAt === null,
                            },
                            {
                                label: nodeTelemetryCopy.receivedLabel,
                                value:
                                    state.receivedAt === null ? null : (
                                        <Time
                                            value={state.receivedAt}
                                            mode="absolute"
                                        />
                                    ),
                                hidden: state.receivedAt === null,
                            },
                        ]}
                    />

                    <TelemetryFacts state={state} />
                    <TelemetryRedacted fields={state.redactedFields} />
                </>
            )}

            <RecentSnapshots nodeId={nodeId} />
        </div>
    )

    return (
        <Panel
            title={nodeTelemetryCopy.title}
            description={nodeTelemetryCopy.description}
            meta={
                loading || failedWithoutData ? undefined : (
                    <StatusBadge tone={tone} word={state.headline} />
                )
            }
            actions={
                <Button
                    size="sm"
                    variant="secondary"
                    loading={query.isFetching}
                    onClick={refresh}
                >
                    <RefreshCw aria-hidden />
                    {nodeTelemetryCopy.refresh}
                </Button>
            }
            padded
        >
            {body}
        </Panel>
    )
}
