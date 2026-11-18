'use client'

import { ChevronDown } from 'lucide-react'
import { Fragment } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@n0safe-labs/ui/components/shadcn/dropdown-menu'

import { ContainersActionConfirm } from '../../_components/containers-action-confirm'
import { useContainerActions } from '../../_hooks/use-container-actions'
import {
    CONTAINER_ACTION_IDS,
    CONTAINER_ACTION_META,
} from '../../_models/container-list.model'
import { actionTargets } from '../../_utils/container-rows'

import type {
    ContainerAction,
    ContainerRow,
} from '../../_models/container-list.model'

const SEPARATOR_BEFORE = new Set<ContainerAction>(['kill', 'remove'])

/**
 * The one action surface of the detail header: the same seven actions and the
 * same enablement registry as the list row menu, with the same confirmation.
 */
export function ContainerDetailActions({
    row,
    onSettled,
    onRemoved,
}: {
    row: ContainerRow
    onSettled: () => Promise<void>
    onRemoved: (ids: string[]) => void
}) {
    const actions = useContainerActions({ onSettled, onRemoved })

    return (
        <>
            <DropdownMenu>
                <DropdownMenuTrigger asChild>
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={actions.isBusy}
                    >
                        Actions
                        <ChevronDown aria-hidden />
                    </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                    {CONTAINER_ACTION_IDS.map((action) => {
                        const meta = CONTAINER_ACTION_META[action]
                        const applies =
                            actionTargets(action, [row]).length > 0
                        return (
                            <Fragment key={action}>
                                {SEPARATOR_BEFORE.has(action) ? (
                                    <DropdownMenuSeparator />
                                ) : null}
                                <DropdownMenuItem
                                    disabled={!applies}
                                    variant={
                                        meta.destructive
                                            ? 'destructive'
                                            : undefined
                                    }
                                    onSelect={() => {
                                        actions.request(action, [row])
                                    }}
                                >
                                    {meta.label}
                                </DropdownMenuItem>
                            </Fragment>
                        )
                    })}
                </DropdownMenuContent>
            </DropdownMenu>
            <ContainersActionConfirm
                request={actions.confirmation}
                pending={actions.isBusy}
                onConfirm={actions.confirm}
                onCancel={actions.cancel}
            />
        </>
    )
}
