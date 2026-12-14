'use client'

import { Plus, RefreshCw } from 'lucide-react'
import { useState } from 'react'

import type {
    OnCallEscalationEvent,
    OnCallEscalationState,
    OnCallOverride,
    OnCallPolicy,
    OnCallSchedule,
} from '@deployer/bff-contracts'
import {
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    Missing,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    SkeletonRows,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import {
    useDeleteOverride,
    useDeletePolicy,
    useDeleteSchedule,
    useOnCallOverview,
} from '@/domains/on-call/hooks'
import {
    coverageWords,
    currentTone,
    eventStatusWords,
    eventTone,
    weekdayLabel,
} from '@/domains/on-call/model'
import { isNotFound } from '@/lib/errors/http-errors'
import { Settings } from '@/routes'

import { OverrideSheet } from './_components/override-sheet'
import { PolicySheet } from './_components/policy-sheet'
import { ScheduleSheet } from './_components/schedule-sheet'

type Sheet =
    | { readonly kind: 'schedule'; readonly value: OnCallSchedule | null }
    | { readonly kind: 'policy'; readonly value: OnCallPolicy | null }
    | { readonly kind: 'override' }

type Doomed =
    | { readonly kind: 'schedule'; readonly value: OnCallSchedule }
    | { readonly kind: 'policy'; readonly value: OnCallPolicy }
    | { readonly kind: 'override'; readonly value: OnCallOverride }

/**
 * Settings → On-call.
 *
 * The rotation answer, the policy that pages people and the worker's attempt history
 * are one server read, so the page never mixes a schedule from before a save with a
 * policy from after it. Editing lives in sheets; the lists stay visible behind them.
 */
export default function OnCallPage() {
    const query = useOnCallOverview()
    // The API requires `settings:manage` for every write. The page has no
    // client-side capability reader yet, so it shows the controls and lets the
    // server refuse; hiding them would be UX, not the authorization boundary.
    const [sheet, setSheet] = useState<Sheet | null>(null)
    const [doomed, setDoomed] = useState<Doomed | null>(null)
    const [refreshing, setRefreshing] = useState(false)
    const deleteSchedule = useDeleteSchedule()
    const deletePolicy = useDeletePolicy()
    const deleteOverride = useDeleteOverride()
    const data = query.data
    // `current` has no `enabled` field (the contract edge); the schedule rows carry it,
    // so the "On call now" table joins on id to say when a row covers nobody by design.
    const scheduleById = new Map(
        (data?.schedules ?? []).map((schedule) => [schedule.id, schedule])
    )

    const close = () => {
        setSheet(null)
    }

    // Only an explicit Refresh shows progress; the read is not a live stream.
    const refresh = async () => {
        setRefreshing(true)
        try {
            await query.refetch()
        } finally {
            setRefreshing(false)
        }
    }

    return (
        <PageFrame>
            <PageHeader
                title="On-call"
                description="Who is paged, when the next step fires, and what the escalation worker actually attempted."
                actions={
                    <>
                        <Button
                            variant="secondary"
                            loading={refreshing}
                            onClick={() => void refresh()}
                        >
                            <RefreshCw aria-hidden />
                            Refresh
                        </Button>
                        <Button
                            variant="primary"
                            onClick={() => {
                                setSheet({
                                    kind: 'schedule',
                                    value: null,
                                })
                            }}
                        >
                            <Plus aria-hidden />
                            Add schedule
                        </Button>
                        <Button
                            variant="secondary"
                            onClick={() => {
                                setSheet({
                                    kind: 'policy',
                                    value: null,
                                })
                            }}
                        >
                            Add policy
                        </Button>
                        <Button
                            variant="secondary"
                            onClick={() => {
                                setSheet({ kind: 'override' })
                            }}
                        >
                            Add override
                        </Button>
                    </>
                }
            />

            {query.isError && data === undefined ? (
                isNotFound(query.error) ? (
                    <Missing
                        what="on-call settings record"
                        hint="The API answered that this platform has no on-call settings to read."
                        action={{
                            label: 'Back to settings',
                            href: Settings(),
                        }}
                    />
                ) : (
                    <ReadError
                        what="on-call schedules and escalations"
                        onRetry={() => void query.refetch()}
                    />
                )
            ) : query.isPending && data === undefined ? (
                <SkeletonRows rows={6} />
            ) : data === undefined ? null : (
                <>
                    <Panel
                        title="On call now"
                        description="The rotation answer the pager uses. Overrides win while active; disabled schedules are listed but resolve nobody."
                        meta={
                            <>
                                Updated <Time value={data.generatedAt} />
                            </>
                        }
                    >
                        <DataTable
                            caption="Current on-call person by schedule"
                            rows={data.current}
                            getRowId={(row) => row.scheduleId}
                            columns={[
                                {
                                    id: 'schedule',
                                    header: 'Schedule',
                                    primary: true,
                                    cell: (row) => {
                                        const schedule = scheduleById.get(
                                            row.scheduleId
                                        )
                                        return (
                                            <span className="flex flex-col gap-1">
                                                <span className="font-medium">
                                                    {row.scheduleName}
                                                </span>
                                                <span className="text-muted-foreground font-mono text-xs">
                                                    {row.timezone}
                                                </span>
                                                {schedule !== undefined &&
                                                !schedule.enabled ? (
                                                    <StatusMark
                                                        tone="idle"
                                                        word="Disabled"
                                                    />
                                                ) : null}
                                            </span>
                                        )
                                    },
                                },
                                {
                                    id: 'person',
                                    header: 'On call',
                                    cell: (row) =>
                                        row.userId === null ? (
                                            <StatusMark
                                                tone="idle"
                                                word="Nobody"
                                            />
                                        ) : (
                                            <span className="flex flex-col">
                                                <span className="font-medium">
                                                    {row.userName ?? row.userId}
                                                </span>
                                                <span className="text-muted-foreground text-xs">
                                                    {row.email ?? ''}
                                                </span>
                                            </span>
                                        ),
                                },
                                {
                                    id: 'source',
                                    header: 'Source',
                                    hideBelow: 'sm',
                                    cell: (row) =>
                                        row.source === null ? (
                                            <span className="text-muted-foreground">
                                                No coverage
                                            </span>
                                        ) : (
                                            <StatusMark
                                                tone="live"
                                                word={
                                                    row.source === 'override'
                                                        ? 'Override'
                                                        : 'Rotation'
                                                }
                                            />
                                        ),
                                },
                                {
                                    id: 'until',
                                    header: 'Coverage',
                                    hideBelow: 'md',
                                    cell: (row) =>
                                        coverageWords(row.until, row.timezone),
                                },
                                {
                                    id: 'reason',
                                    header: 'Override reason',
                                    hideBelow: 'lg',
                                    cell: (row) => row.overrideReason ?? '—',
                                },
                            ]}
                            empty={
                                <EmptyState
                                    title="No schedules"
                                    hint="Add a schedule and at least one member so the escalation worker has somebody to page."
                                    action={
                                        <Button
                                            variant="secondary"
                                            onClick={() => {
                                                setSheet({
                                                    kind: 'schedule',
                                                    value: null,
                                                })
                                            }}
                                        >
                                            Add schedule
                                        </Button>
                                    }
                                />
                            }
                        />
                    </Panel>

                    <Panel
                        title="Schedules"
                        description="Weekly rotations. The handoff is local wall-clock time in the schedule's zone, including across daylight saving."
                        meta={String(data.schedules.length)}
                    >
                        <DataTable
                            caption="On-call schedules"
                            rows={data.schedules}
                            getRowId={(row) => row.id}
                            columns={[
                                {
                                    id: 'name',
                                    header: 'Schedule',
                                    primary: true,
                                    cell: (row) => (
                                        <span className="flex flex-col">
                                            <span className="font-medium">
                                                {row.name}
                                            </span>
                                            <span className="text-muted-foreground text-xs">
                                                {row.members.length} member
                                                {row.members.length === 1
                                                    ? ''
                                                    : 's'}{' '}
                                                · {row.timezone}
                                            </span>
                                        </span>
                                    ),
                                },
                                {
                                    id: 'rotation',
                                    header: 'Rotation',
                                    hideBelow: 'md',
                                    cell: (row) =>
                                        `${weekdayLabel(row.handoffWeekday)} ${row.handoffTime}`,
                                },
                                {
                                    id: 'anchor',
                                    header: 'Anchor',
                                    hideBelow: 'lg',
                                    cell: (row) => row.rotationAnchor,
                                },
                                {
                                    id: 'enabled',
                                    header: 'Enabled',
                                    cell: (row) => (
                                        <StatusMark
                                            tone={row.enabled ? 'live' : 'idle'}
                                            word={
                                                row.enabled
                                                    ? 'Enabled'
                                                    : 'Disabled'
                                            }
                                        />
                                    ),
                                },
                                {
                                    id: 'members',
                                    header: 'Members',
                                    hideBelow: 'sm',
                                    cell: (row) =>
                                        row.members.length === 0
                                            ? 'Nobody'
                                            : row.members
                                                  .map(
                                                      (member) =>
                                                          member.name ??
                                                          member.userId
                                                  )
                                                  .join(' → '),
                                },
                            ]}
                            rowActions={(row) => [
                                {
                                    label: 'Edit schedule',
                                    onSelect: () => {
                                        setSheet({
                                            kind: 'schedule',
                                            value: row,
                                        })
                                    },
                                },
                                {
                                    label: 'Delete schedule',
                                    tone: 'danger',
                                    separatorBefore: true,
                                    onSelect: () => {
                                        setDoomed({
                                            kind: 'schedule',
                                            value: row,
                                        })
                                    },
                                },
                            ]}
                            rowActionsLabel={(row) => `Actions for ${row.name}`}
                            empty={
                                <EmptyState
                                    title="No schedules"
                                    hint="A schedule is a weekly rotation of people in one timezone."
                                />
                            }
                        />
                    </Panel>

                    <Panel
                        title="Overrides"
                        description="Bounded swaps. The latest active override wins; it disappears when its end passes."
                        meta={String(data.overrides.length)}
                    >
                        <DataTable
                            caption="On-call overrides"
                            rows={data.overrides}
                            getRowId={(row) => row.id}
                            columns={[
                                {
                                    id: 'schedule',
                                    header: 'Schedule',
                                    primary: true,
                                    cell: (row) => row.scheduleName,
                                },
                                {
                                    id: 'person',
                                    header: 'Covering',
                                    cell: (row) => row.userName ?? row.userId,
                                },
                                {
                                    id: 'starts',
                                    header: 'Starts',
                                    cell: (row) => (
                                        <Time value={row.startsAt} />
                                    ),
                                },
                                {
                                    id: 'ends',
                                    header: 'Ends',
                                    cell: (row) => <Time value={row.endsAt} />,
                                },
                                {
                                    id: 'reason',
                                    header: 'Reason',
                                    hideBelow: 'md',
                                    cell: (row) => row.reason ?? '—',
                                },
                            ]}
                            rowActions={(row) => [
                                {
                                    label: 'Delete override',
                                    tone: 'danger',
                                    onSelect: () => {
                                        setDoomed({
                                            kind: 'override',
                                            value: row,
                                        })
                                    },
                                },
                            ]}
                            rowActionsLabel={(row) =>
                                `Actions for ${row.scheduleName}`
                            }
                            empty={
                                <EmptyState
                                    title="No overrides"
                                    hint="An override covers a schedule for a bounded interval without changing the rotation."
                                />
                            }
                        />
                    </Panel>

                    <Panel
                        title="Escalation policies"
                        description="Ordered steps and the repeat policy. The default policy is what the worker applies to a new incident."
                        meta={String(data.policies.length)}
                    >
                        <DataTable
                            caption="Escalation policies"
                            rows={data.policies}
                            getRowId={(row) => row.id}
                            columns={[
                                {
                                    id: 'name',
                                    header: 'Policy',
                                    primary: true,
                                    cell: (row) => (
                                        <span className="flex flex-col">
                                            <span className="font-medium">
                                                {row.name}
                                            </span>
                                            <span className="text-muted-foreground text-xs">
                                                {row.steps.length} step
                                                {row.steps.length === 1
                                                    ? ''
                                                    : 's'}
                                                {row.scheduleName === null
                                                    ? ''
                                                    : ` · ${row.scheduleName}`}
                                            </span>
                                        </span>
                                    ),
                                },
                                {
                                    id: 'default',
                                    header: 'Worker',
                                    cell: (row) =>
                                        row.isDefault ? (
                                            <StatusMark
                                                tone="live"
                                                word="Default"
                                            />
                                        ) : (
                                            <span className="text-muted-foreground">
                                                Not used
                                            </span>
                                        ),
                                },
                                {
                                    id: 'steps',
                                    header: 'Steps',
                                    hideBelow: 'md',
                                    cell: (row) =>
                                        row.steps
                                            .map(
                                                (step) =>
                                                    `${String(step.afterMinutes)}m ${step.channelNames.length + step.userNames.length === 0 ? 'on-call' : [...step.channelNames, ...step.userNames].join(', ')}`
                                            )
                                            .join(' → '),
                                },
                                {
                                    id: 'repeat',
                                    header: 'Repeat',
                                    hideBelow: 'lg',
                                    cell: (row) =>
                                        row.repeatCount === 0
                                            ? 'Once'
                                            : `${String(row.repeatCount)} extra pass${row.repeatCount === 1 ? '' : 'es'} after ${String(row.repeatAfterMinutes)}m`,
                                },
                                {
                                    id: 'enabled',
                                    header: 'Enabled',
                                    cell: (row) => (
                                        <StatusMark
                                            tone={row.enabled ? 'live' : 'idle'}
                                            word={
                                                row.enabled
                                                    ? 'Enabled'
                                                    : 'Disabled'
                                            }
                                        />
                                    ),
                                },
                            ]}
                            rowActions={(row) => [
                                {
                                    label: 'Edit policy',
                                    onSelect: () => {
                                        setSheet({
                                            kind: 'policy',
                                            value: row,
                                        })
                                    },
                                },
                                {
                                    label: 'Delete policy',
                                    tone: 'danger',
                                    separatorBefore: true,
                                    onSelect: () => {
                                        setDoomed({
                                            kind: 'policy',
                                            value: row,
                                        })
                                    },
                                },
                            ]}
                            rowActionsLabel={(row) => `Actions for ${row.name}`}
                            empty={
                                <EmptyState
                                    title="No escalation policies"
                                    hint="A policy names the steps the worker takes when an incident is not acknowledged."
                                />
                            }
                        />
                    </Panel>

                    <Panel
                        title="Recent escalations"
                        description="One state row per open incident campaign. Acknowledgement stops the remaining steps; recovery resolves the state."
                        meta={String(data.escalations.length)}
                    >
                        <DataTable<OnCallEscalationState>
                            caption="Recent escalation state"
                            rows={data.escalations}
                            getRowId={(row) => row.id}
                            columns={[
                                {
                                    id: 'resource',
                                    header: 'Incident',
                                    primary: true,
                                    cell: (row) => (
                                        <span className="flex flex-col">
                                            <span className="font-mono text-xs">
                                                {row.resourceKey}
                                            </span>
                                            <span className="text-muted-foreground text-xs">
                                                {row.eventType}
                                            </span>
                                        </span>
                                    ),
                                },
                                {
                                    id: 'policy',
                                    header: 'Policy',
                                    hideBelow: 'sm',
                                    cell: (row) => row.policyName ?? '—',
                                },
                                {
                                    id: 'status',
                                    header: 'State',
                                    cell: (row) => (
                                        <StatusMark
                                            tone={currentTone(row.status)}
                                            word={row.status}
                                        />
                                    ),
                                },
                                {
                                    id: 'cycle',
                                    header: 'Cycle',
                                    align: 'end',
                                    hideBelow: 'md',
                                    cell: (row) => String(row.cycle + 1),
                                },
                                {
                                    id: 'next',
                                    header: 'Next due',
                                    hideBelow: 'md',
                                    cell: (row) =>
                                        row.nextDueAt === null ? (
                                            '—'
                                        ) : (
                                            <Time value={row.nextDueAt} />
                                        ),
                                },
                                {
                                    id: 'opened',
                                    header: 'Opened',
                                    hideBelow: 'lg',
                                    cell: (row) => (
                                        <Time value={row.createdAt} />
                                    ),
                                },
                            ]}
                            empty={
                                <EmptyState
                                    title="No escalations yet"
                                    hint="One appears when an open notification incident meets the default policy."
                                />
                            }
                        />
                    </Panel>

                    <Panel
                        title="Attempt history"
                        description="Every claimed step and what each target answered. A failed target does not suppress the other targets in the same step."
                        meta={String(data.events.length)}
                    >
                        <DataTable<OnCallEscalationEvent>
                            caption="Recent escalation attempts"
                            rows={data.events}
                            getRowId={(row) => row.id}
                            columns={[
                                {
                                    id: 'resource',
                                    header: 'Incident',
                                    primary: true,
                                    cell: (row) => (
                                        <span className="flex flex-col">
                                            <span className="font-mono text-xs">
                                                {row.resourceKey}
                                            </span>
                                            <span className="text-muted-foreground text-xs">
                                                {row.eventType}
                                            </span>
                                        </span>
                                    ),
                                },
                                {
                                    id: 'step',
                                    header: 'Step',
                                    cell: (row) =>
                                        `Step ${String(row.stepPosition + 1)} · cycle ${String(row.cycle + 1)}`,
                                },
                                {
                                    id: 'status',
                                    header: 'Outcome',
                                    cell: (row) => (
                                        <StatusMark
                                            tone={eventTone(row.status)}
                                            word={eventStatusWords(row.status)}
                                        />
                                    ),
                                },
                                {
                                    id: 'targets',
                                    header: 'Targets',
                                    hideBelow: 'md',
                                    cell: (row) =>
                                        [
                                            ...row.channelIds.map(
                                                (id) =>
                                                    `channel ${id.slice(0, 8)}`
                                            ),
                                            ...row.userIds.map(
                                                (id) => `user ${id}`
                                            ),
                                        ].join(', ') || 'on-call',
                                },
                                {
                                    id: 'scheduled',
                                    header: 'Scheduled',
                                    hideBelow: 'lg',
                                    cell: (row) => (
                                        <Time value={row.scheduledFor} />
                                    ),
                                },
                                {
                                    id: 'error',
                                    header: 'Detail',
                                    hideBelow: 'lg',
                                    cell: (row) => row.error ?? '—',
                                },
                            ]}
                            empty={
                                <EmptyState
                                    title="No attempts"
                                    hint="The worker records a row only when a step becomes due."
                                />
                            }
                        />
                    </Panel>
                </>
            )}

            {sheet?.kind === 'schedule' ? (
                <ScheduleSheet
                    schedule={sheet.value}
                    directory={data?.directory ?? []}
                    onClose={close}
                />
            ) : null}
            {sheet?.kind === 'policy' ? (
                <PolicySheet
                    policy={sheet.value}
                    schedules={data?.schedules ?? []}
                    directory={data?.directory ?? []}
                    channels={data?.channels ?? []}
                    onClose={close}
                />
            ) : null}
            {sheet?.kind === 'override' ? (
                <OverrideSheet
                    schedules={data?.schedules ?? []}
                    directory={data?.directory ?? []}
                    onClose={close}
                />
            ) : null}

            {doomed === null ? null : (
                <ConfirmDialog
                    open
                    onOpenChange={(open) => {
                        if (!open) setDoomed(null)
                    }}
                    title={
                        doomed.kind === 'schedule'
                            ? `Delete ${doomed.value.name}?`
                            : doomed.kind === 'policy'
                              ? `Delete ${doomed.value.name}?`
                              : 'Delete this override?'
                    }
                    consequence={
                        doomed.kind === 'schedule'
                            ? 'Its rotation and overrides are removed. Escalations already history keep their snapshot.'
                            : doomed.kind === 'policy'
                              ? 'Its steps are removed. Open escalations stop on the next worker pass.'
                              : 'The rotation answers again for that interval.'
                    }
                    confirmLabel={
                        doomed.kind === 'schedule'
                            ? 'Delete schedule'
                            : doomed.kind === 'policy'
                              ? 'Delete policy'
                              : 'Delete override'
                    }
                    pending={
                        deleteSchedule.isPending ||
                        deletePolicy.isPending ||
                        deleteOverride.isPending
                    }
                    onConfirm={async () => {
                        if (doomed.kind === 'schedule') {
                            await deleteSchedule.mutateAsync(doomed.value.id)
                        } else if (doomed.kind === 'policy') {
                            await deletePolicy.mutateAsync(doomed.value.id)
                        } else {
                            await deleteOverride.mutateAsync(doomed.value.id)
                        }
                        setDoomed(null)
                    }}
                />
            )}
        </PageFrame>
    )
}
