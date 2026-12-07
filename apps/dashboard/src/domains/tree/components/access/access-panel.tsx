'use client'

import { Plus } from 'lucide-react'
import { useEffect, useState } from 'react'

import {
    Button,
    ConfirmDialog,
    EmptyState,
    InlineAlert,
    ReadError,
    SkeletonRows,
    toast,
} from '@deployer/ui/dashboard'

import {
    addGrant,
    changeGrant,
    changeGrantProblem,
    grantsFor,
    pruneGrants,
    removeGrant,
    removeGrantProblem,
    roleById,
    type GrantDraft,
    type GrantPatch,
    type GroupGrant,
} from '../../access'
import { useGroupAccess } from '../../access-store'
import { groupById } from '../../path'
import { useTree } from '../../store'

import { GiveAccessSheet } from './give-access-sheet'
import { GrantTable } from './grant-table'
import { PersonView } from './person-view'
import { useAccessData } from './use-access-data'

/**
 * Who can do what in this group. Grants set on a group reach everything below it unless limited,
 * so the table lists what is set here and what is inherited from the groups above, each with where
 * it comes from. PREVIEW: the platform does not store group grants yet; they live in this browser.
 */
export function AccessPanel({
    groupId,
    readOnly = false,
}: {
    groupId: string
    readOnly?: boolean
}) {
    const { state, ready } = useTree()
    const { grants, saved, replace } = useGroupAccess()
    const data = useAccessData()
    const [giving, setGiving] = useState(false)
    const [removing, setRemoving] = useState<GroupGrant | null>(null)

    // A grant on a group that no longer exists can never reach anything: drop it once the tree is known.
    useEffect(() => {
        if (!ready) return
        const kept = pruneGrants(grants, state)
        if (kept.length !== grants.length) replace(kept)
    }, [ready, state, grants, replace])

    const group = groupById(state, groupId)
    if (ready && group === undefined) return null
    const groupName = group?.name ?? 'this group'
    const rows = grantsFor(grants, state, groupId)
    const rolesFailed =
        data.rolesQuery.isError && data.rolesQuery.data === undefined
    const loading = !ready || data.rolesQuery.isPending

    const labelOf = (grant: GroupGrant) =>
        `${grant.subject.label}, ${roleById(data.roles, grant.roleId)?.label ?? 'role'}`

    const change = (grant: GroupGrant, patch: GrantPatch) => {
        const problem = changeGrantProblem(
            grants,
            state,
            data.roles,
            grant.id,
            patch
        )
        if (problem !== null) {
            toast.error(problem)
            return
        }
        replace((current) =>
            changeGrant(current, state, data.roles, grant.id, patch)
        )
        toast.success(`Changed access for ${grant.subject.label}`, {
            action: {
                label: 'Undo',
                onClick: () => {
                    replace((current) =>
                        current.map((entry) =>
                            entry.id === grant.id ? grant : entry
                        )
                    )
                },
            },
        })
    }

    const give = (draft: GrantDraft) => {
        const next = addGrant(grants, state, data.roles, draft)
        const added = next.find(
            (entry) => !grants.some((old) => old.id === entry.id)
        )
        if (added === undefined) return
        replace(next)
        setGiving(false)
        toast.success(`Gave ${draft.subject.label} access to ${groupName}`, {
            action: {
                label: 'Undo',
                onClick: () => {
                    replace((current) =>
                        current.filter((entry) => entry.id !== added.id)
                    )
                },
            },
        })
    }

    const askRemove = (grant: GroupGrant) => {
        const problem = removeGrantProblem(grants, state, data.roles, grant.id)
        if (problem !== null) {
            toast.error(problem)
            return
        }
        setRemoving(grant)
    }

    const confirmRemove = () => {
        const grant = removing
        if (grant === null) return
        replace((current) => removeGrant(current, state, data.roles, grant.id))
        setRemoving(null)
        toast.success(`Removed access for ${grant.subject.label}`, {
            action: {
                label: 'Undo',
                onClick: () => {
                    replace((current) =>
                        current.some((entry) => entry.id === grant.id)
                            ? current
                            : [...current, grant]
                    )
                },
            },
        })
    }

    const canGive = !readOnly && !rolesFailed

    return (
        <div className="space-y-6">
            <InlineAlert tone="info">
                Preview: group access is saved in this browser until the
                platform stores it.
            </InlineAlert>
            {saved ? null : (
                <InlineAlert tone="warn">
                    This browser could not save the change. It lasts until you
                    reload the page.
                </InlineAlert>
            )}

            <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0 space-y-1">
                    <h2 className="font-display text-xl font-semibold">
                        Access
                    </h2>
                    <p className="text-muted-foreground max-w-prose text-sm">
                        Who can do what in {groupName}. Access given on a group
                        applies to everything below it unless limited.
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

            {rolesFailed ? (
                <ReadError
                    what="the roles"
                    onRetry={() => void data.rolesQuery.refetch()}
                />
            ) : loading ? (
                <div aria-busy="true">
                    <SkeletonRows rows={4} />
                </div>
            ) : rows.length === 0 ? (
                <div className="border-border bg-card rounded-lg border border-dashed">
                    <EmptyState
                        title="Nobody has access here yet"
                        hint={`Give a person or a team a role in ${groupName}. Nothing is inherited from the groups above.`}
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
                <GrantTable
                    rows={rows}
                    api={{
                        state,
                        roles: data.roles,
                        readOnly,
                        onChange: change,
                        onRemove: askRemove,
                    }}
                />
            )}

            {loading || rolesFailed ? null : (
                <PersonView
                    state={state}
                    groupId={groupId}
                    grants={grants}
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
                    state={state}
                    groupId={groupId}
                    grants={grants}
                    data={data}
                    onGive={give}
                />
            ) : null}

            <ConfirmDialog
                open={removing !== null}
                onOpenChange={(open) => {
                    if (!open) setRemoving(null)
                }}
                title={`Remove access for ${removing === null ? '' : labelOf(removing)}?`}
                consequence={`They lose what this role gives them in ${groupName} and below, unless another grant still gives it. This is saved in this browser only.`}
                confirmLabel="Remove access"
                destructive
                onConfirm={confirmRemove}
            />
        </div>
    )
}
