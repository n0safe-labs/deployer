'use client'

import { ArrowDown, CheckCircle2, ArrowRight } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'

import {
    errorMessage,
    Field,
    FormSheet,
    InlineAlert,
} from '@deployer/ui/dashboard'

import { useMoveServiceToGroup } from '@/domains/services/hooks'

import { keyDef } from '../core/catalog'
import { pathAfterMove, previewMove } from '../mutations/move'
import { groupById, pathOfNode, serviceById, servicesBelow } from '../core/path'
import { moveNode } from '../core/state'
import { useTree } from '../core/store'

import { GroupPicker } from './groups-projects/group-picker'
import { formatValue } from './provenance-chip'

import type { TreeState } from '../core/types'

/** The project a group belongs to, found at the first level above it that has one. */
function projectOfGroup(state: TreeState, groupId: string): string | null {
    let cursor = groupById(state, groupId)
    const seen = new Set<string>()
    while (cursor !== undefined && !seen.has(cursor.id)) {
        if (cursor.projectId !== null) return cursor.projectId
        seen.add(cursor.id)
        cursor =
            cursor.parentId === null
                ? undefined
                : groupById(state, cursor.parentId)
    }
    return null
}

/** Move a group or a service, after showing which effective settings would change. */
export function MoveSheet({
    open,
    onOpenChange,
    nodeId,
    onMoved,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    nodeId: string
    onMoved?: (newPath: string) => void
}) {
    const { state, apply } = useTree()
    const move = useMoveServiceToGroup()
    const [target, setTarget] = useState('')
    const service = serviceById(state, nodeId)
    const isGroup = groupById(state, nodeId) !== undefined
    /** A service the API stores: it moves through the group procedure. Browser-only drafts use the tree save. */
    const stored = service !== undefined && service.projectId !== null
    const name = groupById(state, nodeId)?.name ?? service?.name ?? ''

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the target resets when the sheet opens
        if (open) setTarget('')
    }, [open])

    const preview = useMemo(
        () => (target === '' ? null : previewMove(state, nodeId, target)),
        [state, nodeId, target]
    )
    const mismatch =
        stored &&
        target !== '' &&
        projectOfGroup(state, target) !== service.projectId
            ? 'A service cannot move to another project.'
            : null
    const problem = mismatch ?? preview?.problem ?? null
    const newPath =
        target !== '' && problem === null
            ? pathAfterMove(state, nodeId, target)
            : null
    const serviceCount = isGroup ? servicesBelow(state, nodeId).length : 1
    const changes = preview?.changes ?? []
    const groupsAffected = new Set(changes.map((change) => change.nodeId)).size

    return (
        <FormSheet
            open={open}
            onOpenChange={onOpenChange}
            title={`Move ${name}`}
            description="Settings come from the groups above, so moving changes what applies. Review the differences before you confirm."
            submitLabel={isGroup ? 'Move group' : 'Move service'}
            submitDisabled={newPath === null}
            pending={stored && move.pending}
            error={stored && move.error ? errorMessage(move.error) : undefined}
            size="xl"
            onSubmit={(event) => {
                event.preventDefault()
                if (newPath === null) return
                if (!stored) {
                    apply(
                        (current) => moveNode(current, nodeId, target),
                        'Moved'
                    )
                    onOpenChange(false)
                    onMoved?.(newPath)
                    return
                }
                move.mutate(
                    { serviceId: nodeId, groupId: target },
                    {
                        onSuccess: () => {
                            onOpenChange(false)
                            onMoved?.(newPath)
                        },
                    }
                )
            }}
        >
            <div className="space-y-1" aria-live="polite">
                <div className="border-border bg-card rounded-lg border px-3 py-2">
                    <p className="text-muted-foreground text-xs">From</p>
                    <p className="font-mono text-sm break-all">
                        {pathOfNode(state, nodeId)}
                    </p>
                </div>
                <div
                    className="text-muted-foreground flex justify-center"
                    aria-hidden
                >
                    <ArrowDown className="size-4" />
                </div>
                <div className="border-border bg-muted rounded-lg border px-3 py-2">
                    <p className="text-muted-foreground text-xs">To</p>
                    {newPath === null ? (
                        <p className="text-muted-foreground text-sm">
                            Choose a group below.
                        </p>
                    ) : (
                        <p className="font-mono text-sm break-all">{newPath}</p>
                    )}
                </div>
            </div>

            <Field label="Move to" hint="Pick the group it should live in.">
                <GroupPicker
                    value={target}
                    onChange={setTarget}
                    exclude={isGroup ? [nodeId] : []}
                    aria-label="Move to"
                />
            </Field>

            {problem ? <InlineAlert tone="warn">{problem}</InlineAlert> : null}

            {preview !== null && problem === null ? (
                <section aria-label="What changes" className="space-y-3">
                    <p className="text-sm">
                        {serviceCount === 0
                            ? 'No services are affected.'
                            : `${String(serviceCount)} ${serviceCount === 1 ? 'service' : 'services'} will be addressed under the new group.`}
                    </p>
                    {changes.length === 0 ? (
                        <div className="text-primary flex items-center gap-2 text-sm font-medium">
                            <CheckCircle2 aria-hidden className="size-4" />
                            No inherited setting changes
                        </div>
                    ) : (
                        <>
                            <p className="text-muted-foreground text-sm">
                                {String(changes.length)} inherited{' '}
                                {changes.length === 1
                                    ? 'setting changes'
                                    : 'settings change'}{' '}
                                across {String(groupsAffected)}{' '}
                                {groupsAffected === 1 ? 'place' : 'places'}.
                            </p>
                            <ul className="border-border divide-border max-h-[40dvh] divide-y overflow-y-auto rounded-lg border">
                                {changes.map((change) => (
                                    <li
                                        key={`${change.nodeId}:${change.key}`}
                                        className="space-y-1 px-3 py-2 text-sm"
                                    >
                                        <p className="flex flex-wrap items-baseline gap-x-2">
                                            <span className="font-medium">
                                                {keyDef(change.key)?.label ??
                                                    change.key}
                                            </span>
                                            <span className="text-muted-foreground font-mono text-xs break-all">
                                                {pathOfNode(
                                                    state,
                                                    change.nodeId
                                                )}
                                            </span>
                                        </p>
                                        <p className="flex flex-wrap items-center gap-2">
                                            <span className="text-muted-foreground">
                                                {formatValue(change.before)}
                                            </span>
                                            <ArrowRight
                                                aria-label="becomes"
                                                className="size-4 shrink-0"
                                            />
                                            <span className="font-medium">
                                                {formatValue(change.after)}
                                            </span>
                                        </p>
                                    </li>
                                ))}
                            </ul>
                        </>
                    )}
                </section>
            ) : null}
        </FormSheet>
    )
}
