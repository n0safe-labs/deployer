'use client'

import { useState } from 'react'

import type { InboxAttentionItem } from '@deployer/bff-contracts'
import {
    Button,
    errorMessage,
    InlineAlert,
    SearchInput,
    Sheet,
    SheetClose,
    SheetContent,
    SkeletonCard,
} from '@deployer/ui/dashboard'

import { useAssignAttention } from '@/domains/inbox/hooks'
import { orpc } from '@/lib/orpc'
import { useQuery } from '@/lib/query/tanstack'

/**
 * Assign one queue row to an operator, or unassign it.
 *
 * The directory is read only while the sheet is open. If it cannot be read,
 * the sheet says so and offers no invented user — unassigning stays
 * available because it needs no directory read. Selecting a person sends
 * only their id; the server verifies the id and answers the display name.
 */
export function AssignSheet({
    row,
    onClose,
}: {
    row: InboxAttentionItem | null
    onClose: () => void
}) {
    const assign = useAssignAttention()
    const [search, setSearch] = useState('')
    const open = row !== null

    const users = useQuery({
        ...orpc.access.users.list.queryOptions({
            input: {
                query: {
                    limit: 100,
                    offset: 0,
                    ...(search.trim() === '' ? {} : { q: search.trim() }),
                },
            },
        }),
        enabled: open,
    })

    const close = () => {
        if (assign.pending) return
        setSearch('')
        assign.reset()
        onClose()
    }

    const choose = (userId: string | null) => {
        if (row === null) return
        assign.mutate(
            { fingerprint: row.fingerprint, userId },
            {
                onSuccess: () => {
                    setSearch('')
                    onClose()
                },
            }
        )
    }

    return (
        <Sheet
            open={open}
            onOpenChange={(next) => {
                if (!next) close()
            }}
        >
            <SheetContent
                title="Assign row"
                description={
                    row === null
                        ? undefined
                        : `“${row.title}” — anyone with the queue can see the assignment.`
                }
                footer={
                    <>
                        <SheetClose asChild>
                            <Button
                                variant="secondary"
                                disabled={assign.pending}
                            >
                                Cancel
                            </Button>
                        </SheetClose>
                        <Button
                            variant="secondary"
                            loading={assign.pending}
                            disabled={assign.pending || row === null}
                            onClick={() => {
                                choose(null)
                            }}
                        >
                            Unassign
                        </Button>
                    </>
                }
            >
                <div className="space-y-4">
                    <SearchInput
                        aria-label="Search operators"
                        placeholder="Search operators by name or email"
                        value={search}
                        onValueChange={(next) => {
                            setSearch(next)
                        }}
                        debounceMs={250}
                    />

                    {assign.error ? (
                        <InlineAlert
                            tone="danger"
                            title="Assignment was not recorded"
                        >
                            {errorMessage(assign.error)}
                        </InlineAlert>
                    ) : null}

                    {users.isPending && open ? (
                        <SkeletonCard lines={3} />
                    ) : users.isError && !users.data ? (
                        <div className="space-y-2">
                            <InlineAlert
                                tone="danger"
                                title="Operator directory not checked"
                            >
                                The directory could not be read, so nobody can
                                be assigned from here right now. Unassign below
                                still works.
                            </InlineAlert>
                            <Button
                                variant="secondary"
                                onClick={() => void users.refetch()}
                            >
                                Retry
                            </Button>
                        </div>
                    ) : (users.data?.items ?? []).length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            No operator matches this search.
                        </p>
                    ) : (
                        <ul className="space-y-1">
                            {(users.data?.items ?? []).map((person) => (
                                <li key={person.id}>
                                    <Button
                                        variant="secondary"
                                        className="w-full justify-start"
                                        disabled={assign.pending}
                                        onClick={() => {
                                            choose(person.id)
                                        }}
                                    >
                                        <span className="font-medium">
                                            {person.name}
                                        </span>
                                        <span className="text-muted-foreground">
                                            {person.email}
                                        </span>
                                        {person.isYou ? (
                                            <span className="text-muted-foreground">
                                                (you)
                                            </span>
                                        ) : null}
                                    </Button>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            </SheetContent>
        </Sheet>
    )
}
