'use client'

import { useState } from 'react'

import {
    Button,
    EmptyState,
    Field,
    InlineAlert,
    ReadError,
    Select,
    SkeletonRows,
} from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'

import { useGroupEffectiveAccess } from '../../hooks/access-store'
import { groupById } from '../../core/path'
import type { TreeState } from '../../core/types'

import { PermissionList } from './permission-list'
import { grantSource, groupRoleLabel, type GrantEntry } from './types'

import type { useAccessData } from './use-access-data'

type AccessData = ReturnType<typeof useAccessData>

/** "What can this person do here?": the authoritative effective role, its grants and permissions. */
export function PersonView({
    state,
    groupId,
    data,
    readOnly,
    onGive,
}: {
    state: TreeState
    groupId: string
    data: AccessData
    readOnly: boolean
    onGive: () => void
}) {
    const [personId, setPersonId] = useState('')
    const group = groupById(state, groupId)
    const groupName = group?.name ?? 'this group'
    const person = data.peopleById.get(personId)
    const effective = useGroupEffectiveAccess(
        groupId,
        personId === '' ? undefined : personId
    )

    const peopleFailed =
        data.peopleQuery.isError && data.peopleQuery.data === undefined
    const access = person === undefined ? undefined : effective.data
    const failed = effective.isError && effective.data === undefined

    return (
        <section
            aria-labelledby="access-person-title"
            className="border-border bg-card space-y-4 rounded-lg border p-4"
        >
            <div>
                <h3
                    id="access-person-title"
                    className="font-display text-xl font-semibold"
                >
                    What can this person do here?
                </h3>
                <p className="text-muted-foreground text-sm">
                    Pick a person to see their effective role in {groupName},
                    the grants behind it and what they allow.
                </p>
            </div>
            <div className="max-w-sm">
                <Field label="Person" hideLabel>
                    <Select
                        value={personId}
                        onValueChange={setPersonId}
                        placeholder={
                            data.peopleQuery.isPending
                                ? 'Loading people'
                                : 'Choose a person'
                        }
                        disabled={data.people.length === 0}
                        options={data.people.map((entry) => ({
                            value: entry.id,
                            label: entry.label,
                            description: entry.detail,
                        }))}
                    />
                </Field>
            </div>
            {peopleFailed ? (
                <InlineAlert
                    tone="warn"
                    title="People not checked"
                    action={
                        <Button
                            size="sm"
                            onClick={() => void data.peopleQuery.refetch()}
                        >
                            Try again
                        </Button>
                    }
                >
                    Couldn’t read the people list, so no one can be picked.
                    Listing people needs permission to see users.
                </InlineAlert>
            ) : null}
            <div aria-live="polite">
                {person === undefined ? null : failed ? (
                    <ReadError
                        what="what this person can do"
                        onRetry={() => void effective.refetch()}
                    />
                ) : effective.isPending ? (
                    <div aria-busy="true">
                        <SkeletonRows rows={2} />
                    </div>
                ) : access === undefined ? null : access.effectiveRole ===
                  null ? (
                    <EmptyState
                        title="No access"
                        hint={`${person.label} has no grant that reaches ${groupName}, on this group or on a group above it.`}
                        action={
                            readOnly ? undefined : (
                                <Button variant="primary" onClick={onGive}>
                                    Give access
                                </Button>
                            )
                        }
                    />
                ) : (
                    <div className="space-y-5">
                        <div className="border-border bg-muted/40 flex flex-wrap items-baseline justify-between gap-2 rounded-lg border p-3">
                            <div>
                                <p className="text-muted-foreground text-xs">
                                    Effective role
                                </p>
                                <p className="font-display text-lg font-semibold">
                                    {groupRoleLabel(access.effectiveRole)}
                                </p>
                            </div>
                            <p className="text-muted-foreground text-sm">
                                in {groupName}
                            </p>
                        </div>

                        <section aria-labelledby="access-person-sources">
                            <h4
                                id="access-person-sources"
                                className="text-sm font-semibold"
                            >
                                Where it comes from
                            </h4>
                            <ul className="divide-border border-border mt-1 divide-y rounded-lg border">
                                {access.entries.map((entry) => (
                                    <EntryRow
                                        key={entry.grantId}
                                        entry={entry}
                                        state={state}
                                    />
                                ))}
                            </ul>
                        </section>

                        <section aria-labelledby="access-person-permissions">
                            <h4
                                id="access-person-permissions"
                                className="text-sm font-semibold"
                            >
                                What they can do
                            </h4>
                            <div className="mt-1">
                                <PermissionList
                                    permissions={access.permissions}
                                    info={data.info}
                                    empty="This role holds no permissions."
                                />
                            </div>
                        </section>
                    </div>
                )}
            </div>
        </section>
    )
}

function EntryRow({ entry, state }: { entry: GrantEntry; state: TreeState }) {
    const source = grantSource(state, entry)
    return (
        <li className="space-y-1 px-3 py-2 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="font-medium">
                    {groupRoleLabel(entry.role)}
                </span>
                <span className="text-muted-foreground text-xs">
                    {entry.subjectType === 'role'
                        ? `Through the ${entry.subjectId} role`
                        : 'Given to this person'}
                    {' · '}
                    {entry.inherited
                        ? `Inherited from ${source.name}`
                        : 'Set here'}
                </span>
            </div>
            {entry.inherited && entry.sourcePath !== '' ? (
                <p className="text-muted-foreground text-xs">
                    {entry.sourcePath}
                </p>
            ) : null}
            {entry.inherited && source.href !== null ? (
                <AppLink
                    href={source.href}
                    className="text-live text-xs underline underline-offset-2"
                >
                    Open {source.name}
                </AppLink>
            ) : null}
        </li>
    )
}
