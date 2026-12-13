'use client'

import { useEffect } from 'react'

import { Button, ProgressBar } from '@deployer/ui/dashboard'

import { ancestorChain, groupById } from '../../core/path'
import { ANY_SERVICE, isUnmet, progressOf } from '../../overview/readiness'

import {
    dismiss,
    dismissalKey,
    pruneDismissals,
    useDismissed,
} from './dismissals'
import { RequirementRow } from './requirement-row'
import { useReadiness } from './use-readiness'

const MAX_ROWS = 3

/**
 * What a group still needs before it is set up, at the top of its Contents. At most three unmet
 * rows, blockers first, each with one inline control; a progress bar; and Hide for the recommended
 * ones (saved in this browser only, so it says Preview). It is gone when nothing blocks and nothing
 * recommended is left, and it comes back only if something breaks again.
 */
export function SetupCard({ groupId }: { groupId: string }) {
    const { state, apply, context, schema, isPending, requirements } =
        useReadiness(groupId, ANY_SERVICE)
    const dismissed = useDismissed()

    const group = groupById(state, groupId)
    const reserved = ancestorChain(state, groupId).some(
        (entry) => entry.reserved
    )
    const unmet = requirements.filter(isUnmet)
    const unmetIds = unmet.map((entry) => entry.id).join(',')

    // A row that is met again forgets its dismissal, so it returns if it breaks later.
    useEffect(() => {
        if (!isPending && !reserved)
            pruneDismissals(groupId, unmetIds === '' ? [] : unmetIds.split(','))
    }, [groupId, isPending, reserved, unmetIds])

    if (group === undefined || reserved || isPending) return null

    const open = unmet.filter(
        (entry) =>
            entry.blocking ||
            dismissed[dismissalKey(groupId, entry.id)] !== true
    )
    if (open.length === 0) return null

    const ordered = [
        ...open.filter((entry) => entry.blocking),
        ...open.filter((entry) => !entry.blocking),
    ]
    const shown = ordered.slice(0, MAX_ROWS)
    const later = ordered.length - shown.length
    const recommended = open.filter((entry) => !entry.blocking)
    const { met, total } = progressOf(requirements)
    const env = { state, apply, context, schema, groupId }
    const titleId = `setup-${groupId}`
    const blocked = open.some((entry) => entry.blocking)

    return (
        <section
            aria-labelledby={titleId}
            className="border-border bg-card rounded-lg border"
        >
            <div className="border-border flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-b px-4 py-3">
                <div className="min-w-0 space-y-1">
                    <h2
                        id={titleId}
                        className="font-display text-xl font-semibold"
                    >
                        Set up {group.name}
                    </h2>
                    <p className="text-muted-foreground text-sm">
                        {blocked
                            ? 'Something here stops services from running.'
                            : 'Everything here can wait. A database needs none of it.'}
                    </p>
                </div>
                <div className="flex w-full items-center gap-3 sm:w-auto">
                    <div className="min-w-0 flex-1 sm:w-48 sm:flex-none">
                        <ProgressBar
                            value={total === 0 ? 100 : (met / total) * 100}
                            label={`${String(met)} of ${String(total)} set up`}
                            tone="live"
                        />
                    </div>
                    <span className="text-muted-foreground shrink-0 text-sm tabular-nums">
                        {String(met)} of {String(total)} done
                    </span>
                </div>
            </div>
            <ul className="divide-border divide-y px-4">
                {shown.map((entry) => (
                    <RequirementRow
                        key={entry.id}
                        requirement={entry}
                        env={env}
                    />
                ))}
            </ul>
            {later > 0 || recommended.length > 0 ? (
                <div className="border-border flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t px-4 py-3">
                    <p className="text-muted-foreground text-sm">
                        {later > 0
                            ? `${String(later)} more once these are done. `
                            : ''}
                        {recommended.length > 0
                            ? 'Hide is saved in this browser only (Preview).'
                            : ''}
                    </p>
                    {recommended.length > 0 ? (
                        <Button
                            size="sm"
                            variant="quiet"
                            onClick={() => {
                                dismiss(
                                    groupId,
                                    recommended.map((entry) => entry.id)
                                )
                            }}
                        >
                            Hide
                            <span className="sr-only">
                                {' '}
                                the recommended setup steps for {group.name}
                            </span>
                        </Button>
                    ) : null}
                </div>
            ) : null}
        </section>
    )
}
