'use client'

import { useMemo, useState } from 'react'

import {
    Badge,
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    InlineAlert,
    NotChecked,
    ReadError,
    SearchInput,
    SegmentedControl,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { useAccessCapabilities, usePeople } from '@/domains/access/hooks'
import { useReview } from '@/domains/access-extras/hooks'
import {
    INACTIVE_LIMIT_DAYS,
    inactiveDays,
    needsReview,
    policyAppliesToPerson,
    reviewReasons,
    summarizeReview,
    type ReviewDecision,
    type ReviewPerson,
} from '@/domains/access-extras/model'
import { useMfaPolicy } from '@/domains/identity-sso/hooks'
import { AppLink } from '@/lib/app-link'
import { param } from '@/lib/url-state'
import { useUrlState } from '@/lib/use-url-state'

const VIEWS = ['needs', 'all'] as const

const LIST = {
    view: param.oneOf(VIEWS, 'needs'),
    q: param.string(),
}

/** The first 100 people: every account on a small install. */
const PAGE = {
    q: '',
    role: '',
    status: 'all',
    sort: 'name',
    direction: 'asc',
    limit: 100,
    offset: 0,
} as const

type Row = ReviewPerson & { isYou: boolean }

function DecisionButtons({
    person,
    decision,
    onDecide,
}: {
    person: Row
    decision: ReviewDecision | undefined
    onDecide: (decision: ReviewDecision | null) => void
}) {
    return (
        <span className="flex items-center gap-2">
            <Button
                size="sm"
                variant={decision === 'keep' ? 'primary' : 'quiet'}
                aria-pressed={decision === 'keep'}
                aria-label={`Keep access for ${person.name}`}
                onClick={() => {
                    onDecide(decision === 'keep' ? null : 'keep')
                }}
            >
                Keep
            </Button>
            <Button
                size="sm"
                variant={decision === 'remove' ? 'danger' : 'quiet'}
                aria-pressed={decision === 'remove'}
                aria-label={`Remove access for ${person.name}`}
                disabled={person.isYou}
                onClick={() => {
                    onDecide(decision === 'remove' ? null : 'remove')
                }}
            >
                Remove access
            </Button>
        </span>
    )
}

export default function AccessReviewPage() {
    const { state, set } = useUrlState(LIST)
    const caps = useAccessCapabilities()
    const query = usePeople(PAGE)
    const review = useReview()
    const policy = useMfaPolicy()
    const [completing, setCompleting] = useState(false)
    const data = query.data
    const mfaPolicy = policy.data ?? null

    const now = useMemo(() => new Date(), [])
    const people = useMemo<Row[]>(
        () =>
            (data?.items ?? []).map((user) => ({
                id: user.id,
                name: user.name,
                email: user.email,
                role: user.role,
                roleLabel: user.roleLabel,
                suspended: user.suspended,
                isYou: user.isYou,
                lastActiveAt: user.lastActiveAt,
                mfa: user.twoFactorEnabled,
            })),
        [data]
    )
    const flagged = useMemo(
        () => people.filter((person) => needsReview(person, now, mfaPolicy)),
        [people, now, mfaPolicy]
    )

    if (caps.known && !caps.can('user:list')) {
        return (
            <EmptyState
                title="You can’t see the people list"
                hint="An access review needs the user:list capability. Ask an administrator for a role that has it."
            />
        )
    }

    const needle = state.q.trim().toLowerCase()
    const rows = (state.view === 'needs' ? flagged : people)
        .filter(
            (person) =>
                needle === '' ||
                person.name.toLowerCase().includes(needle) ||
                person.email.toLowerCase().includes(needle)
        )
        .sort(
            (a, b) =>
                (inactiveDays(b.lastActiveAt, now) ?? -1) -
                (inactiveDays(a.lastActiveAt, now) ?? -1)
        )

    const summary = summarizeReview(people, review.decisions)
    const flaggedUndecided = flagged.filter(
        (person) => review.decisions[person.id] === undefined
    ).length
    const toRemove = people.filter(
        (person) => review.decisions[person.id] === 'remove'
    )
    const completed = review.completed
    const removedPeople =
        completed === null
            ? []
            : people.filter((person) => completed.removed.includes(person.id))
    const policyAffected = people.filter((person) =>
        policyAppliesToPerson(person, mfaPolicy)
    ).length

    return (
        <>
            {mfaPolicy?.enabled === true ? (
                <InlineAlert tone="info" title="A sign-in factor is required">
                    {`${String(policyAffected)} ${policyAffected === 1 ? 'person is' : 'people are'} covered by the ${mfaPolicy.factor === 'passkey' ? 'passkey' : 'multi-factor'} policy. Until they enrol, their session keeps read capabilities and loses every mutating one.`}
                </InlineAlert>
            ) : null}
            {completed === null ? null : (
                <InlineAlert tone="info" title="Review completed">
                    <p>
                        {`Recorded ${String(completed.summary.kept)} kept and ${String(completed.summary.removed)} marked for removal. `}
                        <Time value={completed.at} />. This preview does not
                        change anyone’s access: apply each removal on the
                        person’s page.
                    </p>
                    {removedPeople.length > 0 ? (
                        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
                            {removedPeople.map((person) => (
                                <li key={person.id}>
                                    <AppLink
                                        href={`/access/users/${person.id}`}
                                        className="text-primary font-medium hover:underline"
                                    >
                                        {`Open ${person.name}`}
                                    </AppLink>
                                </li>
                            ))}
                        </ul>
                    ) : null}
                    <div className="mt-3">
                        <Button size="sm" onClick={review.restart}>
                            Start a new review
                        </Button>
                    </div>
                </InlineAlert>
            )}
            {data && data.notChecked.length > 0 ? (
                <NotChecked
                    sources={data.notChecked}
                    onRetry={() => void query.refetch()}
                />
            ) : null}
            {data !== undefined && data.total > data.items.length ? (
                <InlineAlert tone="warn" title="Only part of the list is here">
                    {`This review covers the first ${String(data.items.length)} of ${String(data.total)} people. Narrow the people list by role to review the rest.`}
                </InlineAlert>
            ) : null}
            <DataTable
                caption="Access review"
                rows={rows}
                getRowId={(row) => row.id}
                minWidth={880}
                maxHeight="none"
                columns={[
                    {
                        id: 'person',
                        header: 'Person',
                        primary: true,
                        cell: (row) => (
                            <span className="flex flex-col">
                                <span className="flex items-center gap-2">
                                    <AppLink
                                        href={`/access/users/${row.id}`}
                                        className="hover:underline"
                                    >
                                        {row.name}
                                    </AppLink>
                                    {row.isYou ? <Badge>You</Badge> : null}
                                    {row.suspended ? (
                                        <Badge>Suspended</Badge>
                                    ) : null}
                                </span>
                                <span className="text-muted-foreground text-xs">
                                    {row.email}
                                </span>
                            </span>
                        ),
                    },
                    {
                        id: 'role',
                        header: 'Role',
                        hideBelow: 'sm',
                        cell: (row) => row.roleLabel ?? '—',
                    },
                    {
                        id: 'active',
                        header: 'Last active',
                        align: 'end',
                        cell: (row) => <Time value={row.lastActiveAt} />,
                    },
                    {
                        id: 'inactive',
                        header: 'Inactive for',
                        align: 'end',
                        hideBelow: 'md',
                        cell: (row) => {
                            const days = inactiveDays(row.lastActiveAt, now)
                            if (days === null) return '—'
                            return days === 0
                                ? 'Active today'
                                : `${String(days)} days`
                        },
                    },
                    {
                        id: 'mfa',
                        header: 'Multi-factor',
                        hideBelow: 'sm',
                        cell: (row) =>
                            row.mfa === null ? (
                                '—'
                            ) : row.mfa ? (
                                <StatusMark tone="live" word="On" />
                            ) : (
                                <StatusMark tone="fault" word="Off" />
                            ),
                    },
                    {
                        id: 'why',
                        header: 'Why it is listed',
                        hideBelow: 'lg',
                        cell: (row) => {
                            const reasons = reviewReasons(row, now, mfaPolicy)
                            return reasons.length === 0 ? (
                                <span className="text-muted-foreground">
                                    No concern
                                </span>
                            ) : (
                                reasons.join(', ')
                            )
                        },
                    },
                    {
                        id: 'decision',
                        header: 'Decision',
                        cell: (row) => (
                            <DecisionButtons
                                person={row}
                                decision={review.decisions[row.id]}
                                onDecide={(decision) => {
                                    review.decide(row.id, decision)
                                }}
                            />
                        ),
                    },
                ]}
                toolbar={
                    <div className="flex flex-wrap items-center gap-3">
                        <SegmentedControl
                            aria-label="Who to show"
                            value={state.view}
                            onValueChange={(view) => {
                                set({ view: view === 'all' ? 'all' : 'needs' })
                            }}
                            options={[
                                {
                                    value: 'needs',
                                    label: `Needs review (${String(flagged.length)})`,
                                },
                                {
                                    value: 'all',
                                    label: `Everyone (${String(people.length)})`,
                                },
                            ]}
                        />
                        <SearchInput
                            className="max-w-xs"
                            aria-label="Search people"
                            placeholder="Search name or email"
                            value={state.q}
                            onValueChange={(q) => {
                                set({ q })
                            }}
                            debounceMs={250}
                        />
                        <p className="text-muted-foreground text-sm">
                            {`Needs review: inactive more than ${String(INACTIVE_LIMIT_DAYS)} days, or no multi-factor sign-in.`}
                        </p>
                        <Button
                            variant="primary"
                            className="ml-auto"
                            disabled={summary.kept + summary.removed === 0}
                            onClick={() => {
                                setCompleting(true)
                            }}
                        >
                            Complete review
                        </Button>
                    </div>
                }
                loading={query.isPending}
                error={
                    query.isError && !data ? (
                        <ReadError
                            what="the people list"
                            onRetry={() => void query.refetch()}
                        />
                    ) : undefined
                }
                empty={
                    state.q !== '' ? (
                        <EmptyState
                            title="No one matches"
                            hint="Change the search, or switch to everyone."
                            action={
                                <Button
                                    onClick={() => {
                                        set({ q: '' })
                                    }}
                                >
                                    Clear search
                                </Button>
                            }
                        />
                    ) : state.view === 'needs' ? (
                        <EmptyState
                            title="No one needs review"
                            hint="Everyone has signed in recently and uses multi-factor sign-in. Switch to everyone to review the full list."
                            action={
                                <Button
                                    onClick={() => {
                                        set({ view: 'all' })
                                    }}
                                >
                                    Show everyone
                                </Button>
                            }
                        />
                    ) : (
                        <EmptyState
                            title="No accounts yet"
                            hint="People appear here once they have accepted an invitation."
                        />
                    )
                }
                link={AppLink}
            />
            <ConfirmDialog
                open={completing}
                onOpenChange={setCompleting}
                title="Complete this access review?"
                consequence={`You kept ${String(summary.kept)} and marked ${String(summary.removed)} for removal.${
                    flaggedUndecided > 0
                        ? ` ${String(flaggedUndecided)} flagged ${flaggedUndecided === 1 ? 'person has' : 'people have'} no decision yet and stay as they are.`
                        : ''
                } The decisions are recorded in this preview only; no one’s access changes until you apply it on their page.`}
                confirmLabel="Complete review"
                onConfirm={() => {
                    review.complete(people)
                    setCompleting(false)
                }}
            >
                {toRemove.length === 0 ? null : (
                    <div className="space-y-1">
                        <p className="font-medium">To remove</p>
                        <ul className="text-muted-foreground list-disc pl-5">
                            {toRemove.map((person) => (
                                <li
                                    key={person.id}
                                >{`${person.name} (${person.email})`}</li>
                            ))}
                        </ul>
                    </div>
                )}
            </ConfirmDialog>
        </>
    )
}
