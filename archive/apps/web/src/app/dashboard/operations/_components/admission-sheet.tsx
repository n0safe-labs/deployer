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
import { Switch } from '@n0safe-labs/ui/components/shadcn/switch'
import { Textarea } from '@n0safe-labs/ui/components/shadcn/textarea'

import { Time } from '@/components/dashboard/relative-time'
import { FormField, FormSheet } from '@/components/forms'
import { attentionEndpoints } from '@/domains/attention/endpoints'
import { fleetEndpoints } from '@/domains/fleet/endpoints'
import {
    useFleetAdmissionRequests,
    useFleetAllocations,
    useResolveFleetAdmissionRequest,
    useUpsertFleetAllocation,
} from '@/domains/fleet/hooks'
import { formatBytes, formatNumber } from '@/lib/format'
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

/** The same units the node Capacity tab prints: vCPU and bytes, not raw ints. */
function cpuLabel(millicores: number): string {
    return `${formatNumber(millicores / 1000, { digits: 1 })} vCPU`
}

function memoryLabel(mb: number): string {
    return formatBytes(mb * 1024 * 1024)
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
 * Two writes, kept apart so neither pretends to be the other: the decision is
 * recorded on the request, and the budget is added to the node's allocation
 * only when the operator ticks it. The placement list is the fleet register
 * minus the nodes whose ceiling cannot cover the ask — a node with no recorded
 * ceiling is not offered, because `ceiling − committed` cannot be computed.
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
        // The fleet contract lists every server; the sheet only places on an
        // active one, so the refusal happens here instead of in the request.
        ...fleetEndpoints.listServers.queryOptions({ input: {} }),
        enabled: open,
        staleTime: 15_000,
    })
    const resolve = useResolveFleetAdmissionRequest()
    const upsert = useUpsertFleetAllocation()
    const queryClient = useQueryClient()
    const [chosen, setChosen] = useState<string | null>(null)
    const [note, setNote] = useState('')
    // The allocation a node already carries: the grant adds to it, never
    // silently replaces it, which is why its figures are named below.
    const [grantChoice, setGrantChoice] = useState<boolean | null>(null)

    const request = useMemo(
        () =>
            admissionId === null
                ? undefined
                : pending.data?.items.find((row) => row.id === admissionId),
        [admissionId, pending.data]
    )

    // A node with no recorded ceiling cannot be verified by the admission
    // check (the server computes `ceiling − committed`), so it is not offered
    // as a placement — printing it as "room" would be a fabricated answer.
    const candidates = useMemo(() => {
        const servers = (nodes.data?.items ?? []).filter(
            (node) => node.status === 'active'
        )
        if (request === undefined) return servers
        return servers.filter((node) => {
            const cpu = freeCpu(node)
            const memory = freeMemory(node)
            return (
                cpu !== null &&
                memory !== null &&
                cpu >= request.requestedCpuMillicores &&
                memory >= request.requestedMemoryMb
            )
        })
    }, [nodes.data, request])

    const placement =
        chosen ??
        request?.requestedServerNodeId ??
        candidates[0]?.nodeId ??
        null

    // Only the chosen node's own allocation matters, and only once the read has
    // answered: an unread allocation leaves the grant unchecked.
    const allocations = useFleetAllocations(
        { serverNodeId: placement ?? undefined },
        { enabled: open && placement !== null }
    )
    const existing = allocations.data?.items[0] ?? null
    const grant =
        grantChoice ??
        allocations.data?.items.length === 0
    const grantCpu =
        (existing?.cpuMillicores ?? 0) + (request?.requestedCpuMillicores ?? 0)
    const grantMemory =
        (existing?.memoryMb ?? 0) + (request?.requestedMemoryMb ?? 0)
    // A disabled allocation is not committed, so raising it would grant
    // nothing; the decision is still recordable, the budget is not.
    const grantBlocked =
        existing !== null && !existing.isEnabled
            ? 'This node’s allocation is disabled, so the fleet counts nothing as committed here. Enable it on the node’s Capacity tab before granting a budget.'
            : null
    const busy = resolve.isPending || upsert.isPending

    const close = () => {
        if (busy) return
        setChosen(null)
        setNote('')
        setGrantChoice(null)
        onClose()
    }

    // Approval records the decision; writing the budget is a second, explicit
    // write, so "approved" never implies capacity that nothing granted.
    const decide = async (decision: 'approved' | 'rejected') => {
        if (request === undefined) return
        try {
            await resolve.mutateAsync({
                requestId: request.id,
                decision,
                reviewerNote: note === '' ? undefined : note,
                decisionServerNodeId:
                    decision === 'approved' ? placement : undefined,
            })
        } catch (error) {
            notify.failed(
                'Could not record the decision',
                getErrorMessage(error)
            )
            return
        }
        void queryClient.invalidateQueries({
            queryKey: attentionEndpoints.list.key(),
        })

        const settle = () => {
            setChosen(null)
            setNote('')
            setGrantChoice(null)
            onClose()
        }

        if (decision === 'rejected') {
            settle()
            notify.done('Capacity request rejected')
            return
        }
        if (!grant || placement === null || grantBlocked !== null) {
            settle()
            notify.done(
                'Capacity approved, no budget written',
                'The decision is recorded; grant the budget on the node’s Capacity tab.'
            )
            return
        }
        try {
            await upsert.mutateAsync({
                serverNodeId: placement,
                allocationMode: existing?.allocationMode ?? 'dedicated_slice',
                cpuMillicores: grantCpu,
                memoryMb: grantMemory,
                maxServices: existing?.maxServices ?? null,
                // A disabled allocation stays disabled: the toggle belongs to
                // the node's Capacity tab, never to this sheet.
                isEnabled: existing?.isEnabled ?? true,
            })
            settle()
            notify.done('Capacity approved and budget written')
        } catch (error) {
            notify.failed(
                'Decision recorded, budget not written',
                getErrorMessage(error)
            )
        }
    }

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) close()
            }}
            title="Decide capacity request"
            description="Approving records the decision and, when checked below, adds the requested budget to the chosen node’s allocation. Rejecting leaves the requester where they were."
            pending={busy}
            footer={
                <div className="flex w-full flex-wrap items-center justify-end gap-2">
                    <Button
                        variant="outline"
                        autoFocus
                        disabled={busy}
                        onClick={close}
                    >
                        Cancel
                    </Button>
                    <Button
                        variant="outline"
                        disabled={request === undefined || busy}
                        onClick={() => {
                            void decide('rejected')
                        }}
                    >
                        Reject
                    </Button>
                    <Button
                        disabled={
                            request === undefined ||
                            busy ||
                            placement === null
                        }
                        onClick={() => {
                            void decide('approved')
                        }}
                    >
                        {busy ? 'Recording…' : 'Approve'}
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
                                {formatBytes(
                                    request.requestedMemoryMb * 1024 * 1024
                                )}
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
                        hint="Only active nodes with a recorded ceiling and room for the requested budget are listed."
                        error={
                            candidates.length === 0
                                ? 'No active node has a ceiling with enough headroom for this request. Set a ceiling on the node’s Capacity tab, or reject the request.'
                                : undefined
                        }
                    >
                        <Select
                            value={placement ?? ''}
                            onValueChange={(value) => {
                                setChosen(value)
                                setGrantChoice(null)
                            }}
                            disabled={busy}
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
                        label="Node budget"
                        hint={
                            grantBlocked ??
                            (allocations.isLoading
                                ? 'Reading the node’s current allocation…'
                                : allocations.isError
                                  ? 'The allocation read failed, so writing a budget is not offered; approve records the decision alone.'
                                  : existing === null
                                    ? `This node has no allocation yet, so granting writes ${cpuLabel(grantCpu)} · ${memoryLabel(grantMemory)} as its first budget.`
                                    : `This node is committed at ${cpuLabel(existing.cpuMillicores)} · ${memoryLabel(existing.memoryMb)}; granting raises it to ${cpuLabel(grantCpu)} · ${memoryLabel(grantMemory)}.`)
                        }
                    >
                        <label className="flex items-start gap-2 text-sm">
                            <Switch
                                checked={grant && grantBlocked === null}
                                disabled={
                                    busy ||
                                    grantBlocked !== null ||
                                    allocations.isLoading ||
                                    allocations.isError
                                }
                                onCheckedChange={(checked) => {
                                    setGrantChoice(checked)
                                }}
                            />
                            <span>
                                Add this request to the node’s allocation
                                {grantBlocked !== null
                                    ? ' — unavailable while the allocation is disabled'
                                    : grant
                                      ? ` — ${cpuLabel(grantCpu)} · ${memoryLabel(grantMemory)}`
                                      : ' — unchecked, the approval writes nothing'}
                            </span>
                        </label>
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
                            disabled={busy}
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
