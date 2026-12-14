'use client'

import { useEffect, useRef } from 'react'

import {
    EmptyState,
    NotChecked,
    Panel,
    ReadError,
    Skeleton,
    StaleMarker,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'

import { useAcknowledgeBrief, useOperatorBrief } from '../operator-brief-hooks'
import {
    briefHeadline,
    deltaDetailText,
    deltaToneWord,
    sectionEmptyText,
    sectionIsTruncated,
    type BriefDelta,
    type BriefSection,
} from '../operator-brief-model'

import type { Tone } from '@deployer/ui/dashboard'

const TONE_MARK: Record<BriefDelta['tone'], Tone> = {
    good: 'live',
    bad: 'fault',
    neutral: 'idle',
}

function DeltaRow({ delta }: { delta: BriefDelta }) {
    const detail = deltaDetailText(delta)
    const title = <span className="font-medium">{delta.title}</span>
    return (
        <li className="space-y-1 px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                {delta.to !== null ? (
                    <AppLink
                        href={delta.to}
                        className="text-primary font-medium hover:underline"
                    >
                        {title}
                    </AppLink>
                ) : (
                    title
                )}
                <StatusMark
                    tone={TONE_MARK[delta.tone]}
                    word={deltaToneWord(delta.tone)}
                    className="shrink-0"
                />
            </div>
            {detail !== null ? (
                <p className="text-muted-foreground line-clamp-2 text-sm">
                    {detail}
                </p>
            ) : null}
            <p className="text-muted-foreground text-xs">
                <Time value={delta.at} />
            </p>
        </li>
    )
}

function SectionBlock({ section }: { section: BriefSection }) {
    const emptyText = sectionEmptyText(section)
    return (
        <section aria-label={section.title} className="space-y-2">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <h3 className="font-medium">{section.title}</h3>
                <span className="text-muted-foreground text-xs">
                    {sectionIsTruncated(section)
                        ? `Showing ${String(section.items.length)} of ${String(section.total)}`
                        : String(section.total)}
                </span>
            </div>
            {!section.ok ? (
                <NotChecked sources={[section.title]}>{emptyText}</NotChecked>
            ) : emptyText !== null ? (
                <p className="text-muted-foreground text-sm">{emptyText}</p>
            ) : (
                <ul className="divide-border divide-y">
                    {section.items.map((delta) => (
                        <DeltaRow key={delta.id} delta={delta} />
                    ))}
                </ul>
            )}
        </section>
    )
}

/**
 * "Since you were last here": the deltas between the operator's stored
 * mark and now, grouped by section.
 *
 * Reads on mount/focus only — no polling. After the first successful read
 * the panel acknowledges the brief exactly once for this mount (the server
 * stamps the mark; the returned `seenAt` is shown) and deliberately does
 * NOT refetch: invalidating would replace the delta on screen with the
 * empty window the ack just created. A failed refetch keeps the rows and
 * says so (StaleMarker); a failed section names its reason inline instead
 * of reading as empty.
 */
export function OperatorBriefPanel() {
    const query = useOperatorBrief()
    const ack = useAcknowledgeBrief()
    const acked = useRef(false)
    const ackMutate = ack.mutate

    useEffect(() => {
        if (query.data === undefined || acked.current) return
        acked.current = true
        ackMutate()
    }, [query.data, ackMutate])

    const brief = query.data

    return (
        <Panel title="Since you were last here" padded>
            {query.isPending ? (
                <Skeleton className="h-28 w-full" />
            ) : brief === undefined ? (
                <ReadError
                    what="your brief"
                    onRetry={() => void query.refetch()}
                />
            ) : (
                <div className="space-y-4">
                    {query.isError ? (
                        <StaleMarker
                            since={query.errorUpdatedAt}
                            onRetry={() => void query.refetch()}
                        />
                    ) : null}

                    {brief.firstVisit || brief.window === null ? (
                        <div className="space-y-2">
                            <p className="font-medium">
                                First visit — no earlier mark
                            </p>
                            <p className="text-muted-foreground text-sm">
                                There is no earlier visit to compare against.
                                From now on, this panel shows what changed since
                                your last visit.
                            </p>
                        </div>
                    ) : (
                        <>
                            <div className="space-y-1">
                                <p className="font-medium">
                                    {briefHeadline(brief)}
                                </p>
                                <p className="text-muted-foreground text-sm">
                                    Since <Time value={brief.window.from} /> →{' '}
                                    <Time value={brief.window.to} />
                                </p>
                                {ack.data !== undefined ? (
                                    <p className="text-muted-foreground text-xs">
                                        Marked seen{' '}
                                        <Time value={ack.data.seenAt} />
                                    </p>
                                ) : ack.isError ? (
                                    <p className="text-muted-foreground text-xs">
                                        Your last-seen mark was not updated;
                                        this brief will show again next time.
                                    </p>
                                ) : null}
                            </div>

                            {brief.empty ? (
                                <EmptyState
                                    title="Nothing changed since your last visit"
                                    hint="Deployments, services, faults, config and members all read clean for this window."
                                />
                            ) : (
                                brief.sections.map((section) => (
                                    <SectionBlock
                                        key={section.key}
                                        section={section}
                                    />
                                ))
                            )}
                        </>
                    )}
                </div>
            )}
        </Panel>
    )
}
