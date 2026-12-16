'use client'

import { useParams } from 'next/navigation'
import { useState } from 'react'

import type { AccessSession } from '@deployer/bff-contracts'
import {
    Breadcrumbs,
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    InlineAlert,
    KeyValueList,
    NotChecked,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    SkeletonCard,
    StatusMark,
    Time,
    ActionMenu,
    Badge,
} from '@deployer/ui/dashboard'

import { describeDevice } from '@/domains/access/models/format'
import { mayRevokeAllSessions } from '@/domains/access/models/person-model'
import { ACCESS_SECURITY_COPY } from '@/domains/access/models/security-actions-copy'
import { isForbiddenError } from '@/lib/errors/http-errors'
import {
    useAccessCapabilities,
    usePerson,
    useRevokeSession,
} from '@/domains/access/hooks'
import { AppLink } from '@/lib/nav/app-link'
import { Access, AccessAudit, AccessUsers } from '@/routes'
import { usePush } from '@/routes/hooks'

import {
    PersonActionDialogs,
    personActionItems,
    type PersonTarget,
} from '../../_components/person-actions'
import { StepUpNotice, useStepUpBlocked } from '../../_components/step-up'

const CRUMBS = [
    { label: 'Access', href: Access() },
    { label: 'People', href: AccessUsers() },
]

export default function PersonPage() {
    const params = useParams<{ userId: string }>()
    const userId = params.userId
    const pushAccessUsers = usePush(AccessUsers)
    const query = usePerson(userId)
    const caps = useAccessCapabilities()
    const blocked = useStepUpBlocked()
    const [target, setTarget] = useState<PersonTarget | null>(null)
    const [session, setSession] = useState<AccessSession | null>(null)
    const revoke = useRevokeSession(() => {
        setSession(null)
    })
    const data = query.data
    const viewingSelf = caps.viewer?.userId === userId

    if (caps.known && caps.viewer?.administrator === false && !viewingSelf) {
        return (
            <PageFrame>
                <PageHeader
                    title="Person"
                    breadcrumbs={<Breadcrumbs link={AppLink} items={CRUMBS} />}
                />
                <Panel>
                    <EmptyState
                        title="You may not administer accounts"
                        hint="Opening another person’s access details requires a platform administrator role. You can still see your own account."
                        action={
                            <Button asChild>
                                <AppLink href={AccessUsers()}>
                                    Back to people
                                </AppLink>
                            </Button>
                        }
                    />
                </Panel>
            </PageFrame>
        )
    }

    if (query.isPending) {
        return (
            <PageFrame>
                <PageHeader
                    title="Person"
                    breadcrumbs={<Breadcrumbs link={AppLink} items={CRUMBS} />}
                />
                <SkeletonCard lines={4} />
            </PageFrame>
        )
    }

    if (query.isError && !data && isForbiddenError(query.error)) {
        return (
            <PageFrame>
                <PageHeader
                    title="Person"
                    breadcrumbs={<Breadcrumbs link={AppLink} items={CRUMBS} />}
                />
                <Panel>
                    <EmptyState
                        title="You may not administer accounts"
                        hint="Opening another person’s access details requires a platform administrator role. The server refused this read."
                        action={
                            <Button asChild>
                                <AppLink href={AccessUsers()}>
                                    Back to people
                                </AppLink>
                            </Button>
                        }
                    />
                </Panel>
            </PageFrame>
        )
    }

    if (query.isError && !data) {
        return (
            <PageFrame>
                <PageHeader
                    title="Person"
                    breadcrumbs={<Breadcrumbs link={AppLink} items={CRUMBS} />}
                />
                <Panel>
                    <ReadError
                        what="this person"
                        onRetry={() => void query.refetch()}
                    />
                </Panel>
            </PageFrame>
        )
    }

    const person = data?.user ?? null
    if (data === undefined || person === null) {
        return (
            <PageFrame>
                <PageHeader
                    title="Person not found"
                    breadcrumbs={<Breadcrumbs link={AppLink} items={CRUMBS} />}
                />
                <Panel>
                    <EmptyState
                        title="No account has this id"
                        hint="The account may have been deleted, or the link may be older than the account it names. Go back to the list to find who you meant."
                        action={
                            <Button asChild>
                                <AppLink href={AccessUsers()}>
                                    Back to people
                                </AppLink>
                            </Button>
                        }
                    />
                </Panel>
            </PageFrame>
        )
    }

    const items = personActionItems({
        person,
        caps,
        blocked,
        onAction: (action) => {
            setTarget({ person, action })
        },
    })
    const canRevoke = caps.can('session:revoke') && !blocked
    const canRevokeAll = mayRevokeAllSessions({
        viewer: caps.viewer,
        target: {
            roleRank: person.roleRank,
            isYou: person.isYou || viewingSelf,
        },
        canDeleteSessions: caps.can('session:delete'),
        blocked,
    })

    return (
        <PageFrame>
            <PageHeader
                title={person.name}
                description={person.email}
                breadcrumbs={
                    <Breadcrumbs
                        link={AppLink}
                        items={[...CRUMBS, { label: person.name }]}
                    />
                }
                meta={
                    <span className="flex items-center gap-3">
                        {person.suspended ? (
                            <StatusMark tone="fault" word="Suspended" />
                        ) : (
                            <StatusMark tone="live" word="Active" />
                        )}
                        {person.isYou ? <Badge>You</Badge> : null}
                    </span>
                }
                actions={
                    items.length > 0 ? (
                        <ActionMenu
                            items={items}
                            label={`Actions for ${person.name}`}
                            link={AppLink}
                        />
                    ) : undefined
                }
            />
            {person.isYou ? (
                <InlineAlert tone="info" title="This is you">
                    You can’t change your own role, suspend or delete yourself,
                    or end your own session from here.
                </InlineAlert>
            ) : (
                <StepUpNotice quiet />
            )}
            {data.notChecked.length > 0 ? (
                <NotChecked
                    sources={data.notChecked}
                    onRetry={() => void query.refetch()}
                />
            ) : null}

            <Panel title="Platform access" padded>
                <KeyValueList
                    items={[
                        { label: 'Role', value: person.roleLabel ?? undefined },
                        {
                            label: 'Stored role name',
                            value: person.role ?? undefined,
                            mono: true,
                        },
                        {
                            label: 'Rank',
                            value: data.role
                                ? String(data.role.rank)
                                : undefined,
                        },
                        {
                            label: 'Email verified',
                            value: person.emailVerified
                                ? 'Verified'
                                : 'Not verified',
                        },
                        {
                            label: 'MFA',
                            value:
                                person.twoFactorEnabled === null
                                    ? data.notChecked.includes('security')
                                        ? 'Not checked'
                                        : 'Unknown'
                                    : person.twoFactorEnabled
                                      ? 'On'
                                      : 'Off',
                        },
                        {
                            label: 'Last active',
                            value:
                                person.lastActiveAt === null ? (
                                    data.notChecked.includes('security') ? (
                                        'Not checked'
                                    ) : (
                                        'Never'
                                    )
                                ) : (
                                    <Time
                                        value={person.lastActiveAt}
                                        mode="absolute"
                                    />
                                ),
                        },
                        {
                            label: 'Joined',
                            value: <Time value={person.createdAt} />,
                        },
                    ]}
                />
                {data.role ? (
                    <div className="mt-4 space-y-2">
                        <p className="font-medium">
                            What this role allows (
                            {String(data.role.permissions.length)})
                        </p>
                        {data.role.permissions.length === 0 ? (
                            <p className="text-muted-foreground">
                                The role grants no capability.
                            </p>
                        ) : (
                            <ul className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1">
                                {data.role.permissions.map((key) => (
                                    <li key={key} className="font-mono text-xs">
                                        {key}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                ) : data.notChecked.includes('roles') ? null : (
                    <p className="text-muted-foreground mt-4">
                        The role catalogue has no role named{' '}
                        {person.role ?? 'none'}, so what it allows is unknown.
                    </p>
                )}
            </Panel>

            {caps.can('session:list') ? (
                <DataTable
                    caption={`Sessions of ${person.name}`}
                    rows={data.sessions}
                    getRowId={(row) => row.id}
                    minWidth={640}
                    columns={[
                        {
                            id: 'device',
                            header: 'Device',
                            primary: true,
                            cell: (row) => (
                                <span className="flex items-center gap-2">
                                    {describeDevice(row.device)}
                                    {row.isCurrent ? (
                                        <Badge>This session</Badge>
                                    ) : null}
                                    {row.impersonated ? (
                                        <Badge>Impersonated</Badge>
                                    ) : null}
                                </span>
                            ),
                        },
                        {
                            id: 'ip',
                            header: 'Address',
                            hideBelow: 'sm',
                            cell: (row) => row.ipAddress ?? '—',
                        },
                        {
                            id: 'created',
                            header: 'Signed in',
                            align: 'end',
                            cell: (row) => <Time value={row.createdAt} />,
                        },
                        {
                            id: 'expires',
                            header: 'Expires',
                            align: 'end',
                            hideBelow: 'md',
                            cell: (row) => <Time value={row.expiresAt} />,
                        },
                    ]}
                    notChecked={
                        data.notChecked.includes('sessions') ? (
                            <NotChecked
                                sources={['sessions']}
                                onRetry={() => void query.refetch()}
                            />
                        ) : undefined
                    }
                    empty={
                        <EmptyState
                            title="No active sessions"
                            hint="The next sign-in creates one."
                        />
                    }
                    rowActions={(row) =>
                        row.isCurrent || !caps.can('session:revoke')
                            ? []
                            : [
                                  {
                                      label: 'Revoke session',
                                      tone: 'danger',
                                      disabled: !canRevoke,
                                      onSelect: () => {
                                          setSession(row)
                                      },
                                  },
                              ]
                    }
                    rowActionsLabel={(row) =>
                        `Actions for the session on ${describeDevice(row.device)}`
                    }
                    toolbar={
                        <div className="flex flex-wrap items-center gap-3">
                            <p className="font-medium">Sessions</p>
                            <Button
                                size="sm"
                                variant="danger"
                                className="ml-auto"
                                disabled={!canRevokeAll}
                                onClick={() => {
                                    setTarget({
                                        person,
                                        action: 'sessions',
                                    })
                                }}
                            >
                                {ACCESS_SECURITY_COPY.revokeAllSessions}
                            </Button>
                        </div>
                    }
                />
            ) : (
                <Panel title="Sessions" padded>
                    <p className="text-muted-foreground">
                        Listing sessions needs the session:list capability.
                    </p>
                </Panel>
            )}

            <Panel
                title="History"
                description="Recorded changes whose target is this account, newest first."
                actions={
                    caps.can('audit:read') ? (
                        <AppLink
                            href={AccessAudit(undefined, {
                                targetId: person.id,
                            })}
                            className="text-primary text-sm font-medium hover:underline"
                        >
                            Open in the audit log
                        </AppLink>
                    ) : undefined
                }
            >
                {!caps.can('audit:read') ? (
                    <EmptyState
                        title="History is hidden"
                        hint="Reading it needs the audit:read capability."
                    />
                ) : data.notChecked.includes('history') ? (
                    <NotChecked
                        sources={['history']}
                        onRetry={() => void query.refetch()}
                    />
                ) : data.history.length === 0 ? (
                    <EmptyState
                        title="Nothing recorded"
                        hint="No recorded change names this account yet."
                    />
                ) : (
                    <ul className="divide-border divide-y">
                        {data.history.map((entry) => (
                            <li
                                key={entry.id}
                                className="flex items-center justify-between gap-4 px-4 py-2"
                            >
                                <span className="font-mono text-xs">
                                    {entry.action}
                                </span>
                                <Time
                                    value={entry.createdAt}
                                    className="text-muted-foreground text-xs"
                                />
                            </li>
                        ))}
                    </ul>
                )}
            </Panel>

            <PersonActionDialogs
                target={target}
                onClose={() => {
                    setTarget(null)
                }}
                onRemoved={() => {
                    setTarget(null)
                    pushAccessUsers({})
                }}
            />
            <ConfirmDialog
                open={session !== null}
                onOpenChange={(open) => {
                    if (!open) setSession(null)
                }}
                title={`Revoke the session on ${describeDevice(session?.device ?? null)}?`}
                consequence="The device is signed out immediately. The person keeps their account and password."
                confirmLabel="Revoke session"
                pending={revoke.pending}
                onConfirm={() =>
                    session === null
                        ? undefined
                        : revoke.mutateAsync({
                              params: { id: person.id, sessionId: session.id },
                          })
                }
            />
        </PageFrame>
    )
}
