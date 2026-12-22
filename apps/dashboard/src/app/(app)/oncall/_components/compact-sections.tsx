'use client'

import {
    Button,
    EmptyState,
    KeyValueList,
    Panel,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { compactCopy } from '@/domains/on-call/copy'
import type {
    CompactAttemptRow,
    CompactHandoff,
    CompactOnCallNowRow,
    CompactOnCallView,
    CompactOverrideRow,
} from '@/domains/on-call/models/compact-model'
import { AppLink } from '@/lib/nav/app-link'
import { SettingsOnCall } from '@/routes'

function OnCallNowPanel({ rows }: { rows: readonly CompactOnCallNowRow[] }) {
    return (
        <Panel
            title={compactCopy.now.title}
            description={compactCopy.now.description}
            meta={String(rows.length)}
            padded
        >
            {rows.length === 0 ? (
                <EmptyState
                    title={compactCopy.now.emptyTitle}
                    hint={compactCopy.now.emptyHint}
                    action={
                        <Button asChild size="sm" variant="secondary">
                            <AppLink href={SettingsOnCall()}>
                                {compactCopy.now.emptyAction}
                            </AppLink>
                        </Button>
                    }
                />
            ) : (
                <ul className="divide-border divide-y">
                    {rows.map((row) => (
                        <li
                            key={row.scheduleId}
                            className="space-y-2 py-3 first:pt-0 last:pb-0"
                        >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-medium">
                                    {row.scheduleName}
                                </span>
                                <span className="flex flex-wrap items-center gap-2">
                                    {row.scheduleDisabled ? (
                                        <StatusMark
                                            tone="idle"
                                            word={compactCopy.now.disabled}
                                        />
                                    ) : null}
                                    <StatusMark
                                        tone={row.tone}
                                        word={row.stateWord}
                                    />
                                </span>
                            </div>
                            {row.personName === null ? null : (
                                <div className="text-sm font-medium">
                                    {row.personName}
                                </div>
                            )}
                            {row.email === null || row.email === '' ? null : (
                                <div className="text-muted-foreground text-sm">
                                    {row.email}
                                </div>
                            )}
                            <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                                <span>{row.sourceWord}</span>
                                <span>{row.timezone}</span>
                            </div>
                            {row.since === null ? null : (
                                <div className="text-muted-foreground text-sm">
                                    <span>{compactCopy.now.since}</span>{' '}
                                    <Time value={row.since} />
                                </div>
                            )}
                            <div className="text-muted-foreground text-sm">
                                {row.until === null ? (
                                    compactCopy.now.noUntil
                                ) : (
                                    <span className="flex flex-wrap items-center gap-1">
                                        <span>{compactCopy.now.until}</span>
                                        <Time value={row.until} />
                                    </span>
                                )}
                            </div>
                            {row.overrideReason === null ||
                            row.overrideReason === '' ? null : (
                                <div className="text-muted-foreground text-sm">
                                    {compactCopy.now.overrideReason(
                                        row.overrideReason
                                    )}
                                </div>
                            )}
                        </li>
                    ))}
                </ul>
            )}
        </Panel>
    )
}

function OverridesPanel({ rows }: { rows: readonly CompactOverrideRow[] }) {
    return (
        <Panel
            title={compactCopy.overrides.title}
            description={compactCopy.overrides.description}
            meta={String(rows.length)}
            padded
        >
            {rows.length === 0 ? (
                <EmptyState
                    title={compactCopy.overrides.emptyTitle}
                    hint={compactCopy.overrides.emptyHint}
                />
            ) : (
                <ul className="divide-border divide-y">
                    {rows.map((row) => (
                        <li
                            key={row.id}
                            className="space-y-1 py-3 first:pt-0 last:pb-0"
                        >
                            <div className="font-medium">
                                {row.scheduleName}
                            </div>
                            <div className="text-sm">{row.personName}</div>
                            {row.email === null || row.email === '' ? null : (
                                <div className="text-muted-foreground text-sm">
                                    {row.email}
                                </div>
                            )}
                            <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                                <span>
                                    {compactCopy.overrides.starts}{' '}
                                    <Time value={row.startsAt} />
                                </span>
                                <span>
                                    {compactCopy.overrides.ends}{' '}
                                    <Time value={row.endsAt} />
                                </span>
                            </div>
                            {row.reason === null || row.reason === '' ? null : (
                                <div className="text-muted-foreground text-sm">
                                    <span>{compactCopy.overrides.reason}</span>{' '}
                                    {row.reason}
                                </div>
                            )}
                        </li>
                    ))}
                </ul>
            )}
        </Panel>
    )
}

function HandoffPanel({ handoff }: { handoff: CompactHandoff | null }) {
    return (
        <Panel
            title={compactCopy.handoff.title}
            description={compactCopy.handoff.description}
            padded
        >
            {handoff === null ? (
                <p className="text-muted-foreground text-sm">
                    {compactCopy.handoff.none}
                </p>
            ) : (
                <KeyValueList
                    items={[
                        {
                            label: compactCopy.handoff.schedule,
                            value: handoff.scheduleName,
                        },
                        {
                            label: compactCopy.handoff.timezone,
                            value: handoff.timezone,
                        },
                        {
                            label: compactCopy.handoff.until,
                            value: (
                                <Time value={handoff.until} mode="absolute" />
                            ),
                        },
                        {
                            label: compactCopy.handoff.person,
                            value: handoff.personName,
                            hidden: handoff.personName === null,
                        },
                    ]}
                />
            )}
        </Panel>
    )
}

function AttemptsPanel({
    attempts,
}: {
    attempts: readonly CompactAttemptRow[]
}) {
    return (
        <Panel
            title={compactCopy.attempts.title}
            description={compactCopy.attempts.description}
            meta={String(attempts.length)}
            padded
        >
            {attempts.length === 0 ? (
                <EmptyState
                    title={compactCopy.attempts.emptyTitle}
                    hint={compactCopy.attempts.emptyHint}
                />
            ) : (
                <ul className="divide-border divide-y">
                    {attempts.map((attempt) => (
                        <li
                            key={attempt.id}
                            className="space-y-1 py-3 first:pt-0 last:pb-0"
                        >
                            <div className="flex flex-wrap items-center gap-2">
                                <StatusMark
                                    tone={attempt.tone}
                                    word={attempt.statusWord}
                                />
                                <span className="font-mono text-xs">
                                    {attempt.resourceKey}
                                </span>
                                <span className="text-muted-foreground text-xs">
                                    {attempt.eventType}
                                </span>
                            </div>
                            <div className="text-muted-foreground text-sm">
                                {attempt.stepLabel}
                            </div>
                            {attempt.policyName === null ? null : (
                                <div className="text-muted-foreground text-sm">
                                    <span>{compactCopy.attempts.policy}</span>{' '}
                                    {attempt.policyName}
                                </div>
                            )}
                            <div className="text-muted-foreground text-sm">
                                <Time value={attempt.scheduledFor} />
                            </div>
                            {attempt.error === null ||
                            attempt.error === '' ? null : (
                                <div className="text-sm">{attempt.error}</div>
                            )}
                        </li>
                    ))}
                </ul>
            )}
        </Panel>
    )
}

export function CompactOnCallSections({ view }: { view: CompactOnCallView }) {
    return (
        <>
            <OnCallNowPanel rows={view.now} />
            <OverridesPanel rows={view.activeOverrides} />
            <HandoffPanel handoff={view.nextHandoff} />
            <AttemptsPanel attempts={view.attempts} />
        </>
    )
}
