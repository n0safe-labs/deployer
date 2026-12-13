'use client'

import { Plus } from 'lucide-react'
import { useState } from 'react'

import {
    Button,
    ConfirmDialog,
    EmptyState,
    InlineAlert,
    ReadError,
    SkeletonRows,
} from '@deployer/ui/dashboard'

import {
    useGroupAccessGrants,
    useGroupEffectiveAccess,
    useRemoveGroupAccess,
    useUpdateGroupAccess,
    type GroupRole,
} from '../../hooks/access-store'
import { groupById } from '../../core/path'
import { useTree } from '../../core/store'

import { GiveAccessSheet } from './give-access-sheet'
import { GrantTable } from './grant-table'
import { PersonView } from './person-view'
import {
    directGrantRows,
    inheritedGrantRows,
    subjectLabel,
    type GrantRow,
} from './types'
import { useAccessData } from './use-access-data'

/**
 * Who can do what in this group, read from the server. Direct grants are editable; grants held on
 * a group above reach this group through inheritance and stay read-only here.
 */
export function AccessPanel({
    groupId,
    readOnly = false,
}: {
    groupId: string
    readOnly?: boolean
}) {
    const { state, ready } = useTree()
    const data = useAccessData()
    const grantsQuery = useGroupAccessGrants(groupId)
    const effectiveQuery = useGroupEffectiveAccess(groupId)
    const update = useUpdateGroupAccess()
    const remove = useRemoveGroupAccess()
    const [giving, setGiving] = useState(false)
    const [removing, setRemoving] = useState<GrantRow | null>(null)

    const group = groupById(state, groupId)
    if (ready && group === undefined) return null
    const groupName = group?.name ?? 'this group'

    const directRows = directGrantRows(grantsQuery.data?.grants ?? [])
    const inheritedRows = inheritedGrantRows(effectiveQuery.data?.entries ?? [])
    const grantsFailed = grantsQuery.isError && grantsQuery.data === undefined
    const effectiveFailed =
        effectiveQuery.isError && effectiveQuery.data === undefined
    const failed = grantsFailed || effectiveFailed
    const loading = !ready || grantsQuery.isPending || effectiveQuery.isPending
    const canGive = !readOnly

    const change = (grantId: string, role: GroupRole) => {
        update.mutate({ params: { grantId }, body: { role } })
    }

    const confirmRemove = async () => {
        if (removing === null) return
        await remove.mutateAsync({ params: { grantId: removing.id } })
        setRemoving(null)
    }

    const retry = () => {
        void grantsQuery.refetch()
        void effectiveQuery.refetch()
    }

    return (
        <div className="space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0 space-y-1">
                    <h2 className="font-display text-xl font-semibold">
                        Access
                    </h2>
                    <p className="text-muted-foreground max-w-prose text-sm">
                        Who can do what in {groupName}. Access given on a group
                        applies to everything below it.
                    </p>
                </div>
                {canGive ? (
                    <Button
                        variant="primary"
                        iconStart={<Plus aria-hidden />}
                        onClick={() => {
                            setGiving(true)
                        }}
                    >
                        Give access
                    </Button>
                ) : null}
            </div>

            {readOnly ? (
                <InlineAlert tone="info">
                    This group is reserved for the platform. You can read who
                    has access, but not change it.
                </InlineAlert>
            ) : null}

            {failed ? (
                <ReadError what="who has access" onRetry={retry} />
            ) : loading ? (
                <div aria-busy="true">
                    <SkeletonRows rows={4} />
                </div>
            ) : directRows.length === 0 && inheritedRows.length === 0 ? (
                <div className="border-border bg-card rounded-lg border border-dashed">
                    <EmptyState
                        title="Nobody has access here yet"
                        hint={`Give a person or a role a group role in ${groupName}. Access given on a group above shows here too.`}
                        action={
                            canGive ? (
                                <Button
                                    variant="primary"
                                    onClick={() => {
                                        setGiving(true)
                                    }}
                                >
                                    Give access
                                </Button>
                            ) : undefined
                        }
                    />
                </div>
            ) : (
                <div className="space-y-6">
                    {directRows.length === 0 ? (
                        <InlineAlert tone="info" title="No direct access">
                            Nobody is given access on {groupName} itself. The
                            rows below are inherited from a group above.
                        </InlineAlert>
                    ) : (
                        <GrantTable
                            caption="Who has access here"
                            rows={directRows}
                            api={{
                                state,
                                people: data.peopleById,
                                roles: data.rolesByName,
                                readOnly,
                                onChange: change,
                                onRemove: setRemoving,
                            }}
                        />
                    )}

                    {inheritedRows.length === 0 ? null : (
                        <section
                            aria-labelledby="access-inherited-title"
                            className="space-y-2"
                        >
                            <div>
                                <h3
                                    id="access-inherited-title"
                                    className="font-display text-lg font-semibold"
                                >
                                    Inherited access
                                </h3>
                                <p className="text-muted-foreground text-sm">
                                    Given on a group above. Change it on the
                                    group where it is set.
                                </p>
                            </div>
                            <GrantTable
                                caption="Access inherited from the groups above"
                                rows={inheritedRows}
                                api={{
                                    state,
                                    people: data.peopleById,
                                    roles: data.rolesByName,
                                    readOnly: true,
                                    onChange: () => undefined,
                                    onRemove: () => undefined,
                                }}
                            />
                        </section>
                    )}
                </div>
            )}

            {loading || failed ? null : (
                <PersonView
                    state={state}
                    groupId={groupId}
                    data={data}
                    readOnly={readOnly}
                    onGive={() => {
                        setGiving(true)
                    }}
                />
            )}

            {canGive ? (
                <GiveAccessSheet
                    open={giving}
                    onOpenChange={setGiving}
                    groupId={groupId}
                    groupName={groupName}
                    data={data}
                />
            ) : null}

            <ConfirmDialog
                open={removing !== null}
                onOpenChange={(open) => {
                    if (!open) setRemoving(null)
                }}
                title={`Remove access for ${
                    removing === null
                        ? ''
                        : subjectLabel(
                              removing,
                              data.peopleById,
                              data.rolesByName
                          )
                }?`}
                consequence={`They lose what this role gives them in ${groupName} and below, unless another grant still gives it.`}
                confirmLabel="Remove access"
                destructive
                onConfirm={confirmRemove}
            />
        </div>
    )
}
