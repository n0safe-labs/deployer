'use client'

import { useState } from 'react'

import {
    Button,
    EmptyState,
    Field,
    InlineAlert,
    Select,
} from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/app-link'

import {
    describeEnvKinds,
    effectiveAccess,
    grantsFor,
    type GroupGrant,
    type PermissionSource,
} from '../../access'
import { groupById, pathOfGroup } from '../../path'
import { groupHref } from '../path-crumbs'

import type { useAccessData } from './use-access-data'
import type { TreeState } from '../../types'

type AccessData = ReturnType<typeof useAccessData>

function sourceLine(state: TreeState, source: PermissionSource) {
    const from = source.grant.inherited
        ? `inherited from ${groupById(state, source.grant.fromGroupId)?.name ?? 'a group above'}`
        : 'set here'
    return {
        from,
        limit:
            source.envKinds === null
                ? null
                : `only in ${describeEnvKinds(source.envKinds).toLowerCase()}`,
    }
}

/** "What can this person do here?": pick someone, see each permission, the grant it comes from and any environment limit. */
export function PersonView({
    state,
    groupId,
    grants,
    data,
    readOnly,
    onGive,
}: {
    state: TreeState
    groupId: string
    grants: readonly GroupGrant[]
    data: AccessData
    readOnly: boolean
    onGive: () => void
}) {
    const [personId, setPersonId] = useState('')
    const group = groupById(state, groupId)
    const groupName = group?.name ?? 'this group'
    const person = data.people.find((entry) => entry.id === personId)
    const access =
        person === undefined
            ? null
            : effectiveAccess(grants, data.roles, state, groupId, person.id)
    const teamGrantsReach = grantsFor(grants, state, groupId).some(
        (entry) => entry.grant.subject.kind === 'team'
    )

    const byResource = new Map<
        string,
        NonNullable<typeof access>['permissions']
    >()
    for (const entry of access?.permissions ?? [])
        byResource.set(entry.resource, [
            ...(byResource.get(entry.resource) ?? []),
            entry,
        ])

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
                    Pick a person to see what they can do in {groupName}, and
                    which grant gives each permission.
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
            {teamGrantsReach && person !== undefined ? (
                <InlineAlert tone="info">
                    Access given to a team is not counted yet: team membership
                    is not available. Only what was given to {person.label}{' '}
                    directly is shown.
                </InlineAlert>
            ) : null}
            <div aria-live="polite">
                {person === undefined || access === null ? null : access
                      .permissions.length === 0 ? (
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
                        <p className="text-sm">
                            {person.label} has{' '}
                            {String(access.permissions.length)}{' '}
                            {access.permissions.length === 1
                                ? 'permission'
                                : 'permissions'}{' '}
                            in {groupName}.
                        </p>
                        {[...byResource.entries()].map(([resource, list]) => (
                            <section
                                key={resource}
                                aria-label={data.info.resourceLabel(resource)}
                            >
                                <h4 className="text-sm font-semibold">
                                    {data.info.resourceLabel(resource)}
                                </h4>
                                <ul className="divide-border border-border mt-1 divide-y rounded-lg border">
                                    {list.map((entry) => (
                                        <li
                                            key={entry.permission}
                                            className="space-y-1 px-3 py-2 text-sm"
                                        >
                                            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                                                <span className="font-medium">
                                                    {data.info.label(
                                                        entry.permission
                                                    )}
                                                </span>
                                                <span className="text-muted-foreground text-xs">
                                                    {entry.envKinds === null
                                                        ? 'All environments'
                                                        : `Only in ${describeEnvKinds(entry.envKinds).toLowerCase()}`}
                                                </span>
                                            </div>
                                            <ul className="text-muted-foreground text-xs">
                                                {entry.sources.map((source) => {
                                                    const line = sourceLine(
                                                        state,
                                                        source
                                                    )
                                                    return (
                                                        <li
                                                            key={
                                                                source.grant
                                                                    .grant.id
                                                            }
                                                        >
                                                            {source.roleLabel},{' '}
                                                            {line.from}
                                                            {line.limit === null
                                                                ? ''
                                                                : `, ${line.limit}`}
                                                            {source.grant
                                                                .inherited ? (
                                                                <>
                                                                    {' '}
                                                                    <AppLink
                                                                        href={groupHref(
                                                                            pathOfGroup(
                                                                                state,
                                                                                source
                                                                                    .grant
                                                                                    .fromGroupId
                                                                            )
                                                                        )}
                                                                        className="text-live underline underline-offset-2"
                                                                    >
                                                                        Open{' '}
                                                                        {groupById(
                                                                            state,
                                                                            source
                                                                                .grant
                                                                                .fromGroupId
                                                                        )
                                                                            ?.name ??
                                                                            'group'}
                                                                    </AppLink>
                                                                </>
                                                            ) : null}
                                                        </li>
                                                    )
                                                })}
                                            </ul>
                                        </li>
                                    ))}
                                </ul>
                            </section>
                        ))}
                    </div>
                )}
            </div>
        </section>
    )
}
