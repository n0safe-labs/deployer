'use client'

import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'
import { Textarea } from '@n0safe-labs/ui/components/shadcn/textarea'

import { Time } from '@/components/dashboard/relative-time'
import { FormField, FormSheet } from '@/components/forms'
import { attentionEndpoints } from '@/domains/attention/endpoints'
import { fleetEndpoints } from '@/domains/fleet/endpoints'
import {
    useFleetAdmissionRequests,
    useResolveFleetAdmissionRequest,
} from '@/domains/fleet/hooks'
import { formatNumber } from '@/lib/format'
import { notify } from '@/lib/notify'
import { getErrorMessage } from '@/lib/orpc/typed-errors'

/** The registry fields placement reads — a subset of the list row, not a restatement. */
interface NodeCapacityRow {
    nodeId: string
    displayName: string | null
    maxCpuMillicores: number | null
    maxMemoryMb: number | null
    allocationSummary: { cpuMillicores: number; memoryMb: number }
}

const NOTE_MAX = 1024

function freeCpu(node: NodeCapacityRow): number | null {
    return node.maxCpuMillicores === null
        ? null
        : node.maxCpuMillicores - node.allocationSummary.cpuMillicores
}

function freeMemory(node: NodeCapacityRow): number | null {
    return node.maxMemoryMb === null
        ? null
        : node.maxMemoryMb - node.allocationSummary.memoryMb
}

function label(node: NodeCapacityRow): string {
    return node.displayName ?? node.nodeId
}

/** `atlas-2 · 3.5 vCPU free` — one line per placement candidate. */
function placementLabel(node: NodeCapacityRow): string {
    const cpu = freeCpu(node)
    return `${label(node)} · ${
        cpu === null
            ? 'no ceiling'
            : `${formatNumber(cpu / 1000, { digits: 1 })} vCPU free`
    }`
}

/**
 * Place and decide one capacity request — addressed by `?admission=<id>`
 * (REWORK §4.2: the sheet is the only admission decision surface, and it is
 * the same queue, so `/nodes/admissions` does not exist).
 *
 * The placement list is the fleet register with its remaining budget computed
 * locally from the same fields the capacity tab reads; a node whose ceiling is
 * unknown admits anything, which is what the server does too.
 */
export function AdmissionSheet({
    admissionId,
    onClose,
}: {
    admissionId: string | null
    onClose: () => void
}) {
    const open = admissionId !== null
    const pending = useFleetAdmissionRequests(
        { status: 'pending' },
        { enabled: open }
    )
    const nodes = useQuery({
        ...fleetEndpoints.listServers.queryOptions({
            input: { limit: 100, status: 'active' },
        }),
        enabled: open,
        staleTime: 15_000,
    })
    const resolve = useResolveFleetAdmissionRequest()
    const queryClient = useQueryClient()
    const [chosen, setChosen] = useState<string | null>(null)
    const [note, setNote] = useState('')

    const request = useMemo(
        () =>
            admissionId === null
                ? undefined
                : pending.data?.items.find((row) => row.id === admissionId),
        [admissionId, pending.data]
    )

    const candidates = useMemo(() => {
        const servers = nodes.data?.items ?? []
        if (request === undefined) return servers
        return servers.filter((node) => {
            const cpu = freeCpu(node)
            const memory = freeMemory(node)
            return (
                (cpu === null || cpu >= request.requestedCpuMillicores) &&
                (memory === null || memory >= request.requestedMemoryMb)
            )
        })
    }, [nodes.data, request])

    const placement =
        chosen ??
        request?.requestedServerNodeId ??
        candidates[0]?.nodeId ??
        null

    const close = () => {
        if (resolve.isPending) return
        setChosen(null)
        setNote('')
        onClose()
    }

    const decide = (decision: 'approved' | 'rejected') => {
        if (request === undefined) return
        resolve.mutate(
            {
                requestId: request.id,
                decision,
                reviewerNote: note === '' ? undefined : note,
                decisionServerNodeId:
                    decision === 'approved' ? placement : undefined,
            },
            {
                onSuccess: () => {
                    notify.done(
                        decision === 'approved'
                            ? 'Capacity approved'
                            : 'Capacity request rejected'
                    )
                    void queryClient.invalidateQueries({
                        queryKey: attentionEndpoints.list.key(),
                    })
                    setChosen(null)
                    setNote('')
                    onClose()
                },
                onError: (error) => {
                    notify.failed(
                        'Could not record the decision',
                        getErrorMessage(error)
                    )
                },
            }
        )
    }

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) close()
            }}
            title="Decide capacity request"
            description="Approving places the requested budget on one node and writes its allocation; rejecting leaves the requester where they were."
            pending={resolve.isPending}
            footer={
                <div className="flex w-full flex-wrap items-center justify-end gap-2">
                    <Button
                        variant="outline"
                        autoFocus
                        disabled={resolve.isPending}
                        onClick={close}
                    >
                        Cancel
                    </Button>
                    <Button
                        variant="outline"
                        disabled={request === undefined || resolve.isPending}
                        onClick={() => {
                            decide('rejected')
                        }}
                    >
                        Reject
                    </Button>
                    <Button
                        disabled={
                            request === undefined ||
                            resolve.isPending ||
                            placement === null
                        }
                        onClick={() => {
                            decide('approved')
                        }}
                    >
                        Approve
                    </Button>
                </div>
            }
        >
            {pending.isLoading ? (
                <p className="text-muted-foreground text-sm">
                    Reading the request…
                </p>
            ) : request === undefined ? (
                <p className="text-muted-foreground text-sm">
                    This request is no longer pending. The queue refreshes on
                    its own.
                </p>
            ) : (
                <div className="space-y-4">
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                        <div>
                            <dt className="text-muted-foreground text-xs">
                                Requested CPU
                            </dt>
                            <dd className="tabular-nums">
                                {formatNumber(
                                    request.requestedCpuMillicores / 1000,
                                    { digits: 1 }
                                )}{' '}
                                vCPU
                            </dd>
                        </div>
                        <div>
                            <dt className="text-muted-foreground text-xs">
                                Requested memory
                            </dt>
                            <dd className="tabular-nums">
                                {formatNumber(request.requestedMemoryMb / 1024, {
                                    digits: 1,
                                })}{' '}
                                GiB
                            </dd>
                        </div>
                        <div>
                            <dt className="text-muted-foreground text-xs">
                                Services
                            </dt>
                            <dd className="tabular-nums">
                                {formatNumber(request.requestedServices)}
                            </dd>
                        </div>
                        <div>
                            <dt className="text-muted-foreground text-xs">
                                Asked
                            </dt>
                            <dd>
                                <Time iso={request.createdAt} />
                            </dd>
                        </div>
                    </dl>

                    {request.requesterNote === null ? null : (
                        <p className="text-sm">{request.requesterNote}</p>
                    )}

                    <FormField
                        label="Place on"
                        hint="Only nodes with room for the requested budget are listed."
                        error={
                            candidates.length === 0
                                ? 'No active node has room for this request.'
                                : undefined
                        }
                    >
                        <Select
                            value={placement ?? ''}
                            onValueChange={(value) => {
                                setChosen(value)
                            }}
                            disabled={resolve.isPending}
                        >
                            <SelectTrigger aria-label="Placement node">
                                <SelectValue placeholder="Choose a node" />
                            </SelectTrigger>
                            <SelectContent>
                                {candidates.map((node) => (
                                    <SelectItem
                                        key={node.nodeId}
                                        value={node.nodeId}
                                    >
                                        {placementLabel(node)}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </FormField>

                    <FormField
                        label="Reviewer note"
                        hint="Optional. Sent to the requester."
                        error={
                            note.length > NOTE_MAX
                                ? `Keep it under ${String(NOTE_MAX)} characters.`
                                : undefined
                        }
                    >
                        <Textarea
                            value={note}
                            disabled={resolve.isPending}
                            onChange={(event) => {
                                setNote(event.target.value)
                            }}
                        />
                    </FormField>
                </div>
            )}
        </FormSheet>
    )
}
