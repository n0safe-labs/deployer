'use client'

import { RefreshCw } from 'lucide-react'
import { useState } from 'react'

import type { FleetAdmissionRequest } from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    DataTable,
    EmptyState,
    errorMessage,
    Field,
    FormSheet,
    NotChecked,
    PageFrame,
    PageHeader,
    ReadError,
    SegmentedControl,
    Select,
    StatusMark,
    Textarea,
    Time,
    useFormState,
} from '@deployer/ui/dashboard'

import { useFleetAdmissions, useResolveAdmission } from '@/domains/fleet/hooks'
import { formatCpu, formatMemoryMb } from '@/domains/fleet/labels'
import { AppLink } from '@/lib/app-link'
import { param } from '@/lib/url-state'
import { useUrlState } from '@/lib/use-url-state'

import { FleetTabs } from '../_components/fleet-tabs'

const STATUSES = [
    'pending',
    'approved',
    'rejected',
    'cancelled',
    'all',
] as const
const STATUS_LABEL: Record<(typeof STATUSES)[number], string> = {
    pending: 'Waiting',
    approved: 'Approved',
    rejected: 'Rejected',
    cancelled: 'Cancelled',
    all: 'All',
}
const LIST = { status: param.oneOf(STATUSES, 'pending') }

const KEEP = '__keep__'

function DecisionSheet({
    request,
    decision,
    nodeOptions,
    onClose,
}: {
    request: FleetAdmissionRequest
    decision: 'approved' | 'rejected'
    nodeOptions: readonly { id: string; name: string }[]
    onClose: () => void
}) {
    const resolve = useResolveAdmission(decision)
    const form = useFormState({ initial: { note: '', node: KEEP } })
    const approve = decision === 'approved'
    const submit = form.submit((values) => {
        const note = values.note.trim()
        resolve.mutate(
            {
                requestId: request.id,
                ...(note === '' ? {} : { reviewerNote: note }),
                ...(approve && values.node !== KEEP
                    ? { nodeId: values.node }
                    : {}),
            },
            { onSuccess: onClose }
        )
    })
    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={
                approve
                    ? 'Approve this capacity request'
                    : 'Reject this capacity request'
            }
            description={`${formatCpu(request.cpuMillicores)}, ${formatMemoryMb(request.memoryMb)}, ${String(request.services)} ${request.services === 1 ? 'service' : 'services'}.`}
            submitLabel={approve ? 'Approve request' : 'Reject request'}
            pending={resolve.pending}
            onSubmit={submit}
            error={resolve.error ? errorMessage(resolve.error) : undefined}
        >
            {approve ? (
                <Field
                    label="Place it on"
                    hint={
                        request.requestedNodeName === null
                            ? 'The request names no node. Keep it open or choose one.'
                            : `The request asked for ${request.requestedNodeName}.`
                    }
                >
                    <Select
                        value={form.values.node}
                        onValueChange={(node) => {
                            form.set('node', node)
                        }}
                        options={[
                            {
                                value: KEEP,
                                label: 'The node the request asked for',
                            },
                            ...nodeOptions.map((node) => ({
                                value: node.id,
                                label: node.name,
                            })),
                        ]}
                    />
                </Field>
            ) : null}
            <Field label="Note to the requester" optional>
                <Textarea {...form.bind('note')} rows={3} />
            </Field>
        </FormSheet>
    )
}

export default function FleetAdmissionsPage() {
    const { state, set, reset } = useUrlState(LIST)
    const query = useFleetAdmissions(
        state.status === 'all' ? undefined : state.status
    )
    const data = query.data
    const retry = () => void query.refetch()
    const [target, setTarget] = useState<{
        request: FleetAdmissionRequest
        decision: 'approved' | 'rejected'
    } | null>(null)

    const admissionsUnread = data?.notChecked.includes('admissions') ?? false
    const partial = (data?.notChecked ?? []).filter(
        (source) => source !== 'admissions'
    )

    return (
        <PageFrame>
            <PageHeader
                title="Admissions"
                description="Capacity requests from people who want to deploy. A request is approved onto a node that has room."
                actions={
                    <Button
                        variant="secondary"
                        loading={query.isFetching}
                        onClick={retry}
                    >
                        <RefreshCw aria-hidden />
                        Refresh
                    </Button>
                }
            />
            <FleetTabs />
            {partial.length > 0 ? (
                <NotChecked
                    sources={['the list of nodes to approve onto']}
                    onRetry={retry}
                />
            ) : null}
            <DataTable
                caption="Capacity requests"
                rows={data?.items ?? []}
                getRowId={(request) => request.id}
                columns={[
                    {
                        id: 'created',
                        header: 'Asked',
                        primary: true,
                        cell: (request) => <Time value={request.createdAt} />,
                    },
                    {
                        id: 'status',
                        header: 'Status',
                        cell: (request) => (
                            <StatusMark
                                tone={
                                    request.status === 'pending'
                                        ? 'motion'
                                        : request.status === 'approved'
                                          ? 'live'
                                          : request.status === 'rejected'
                                            ? 'fault'
                                            : 'idle'
                                }
                                word={STATUS_LABEL[request.status]}
                            />
                        ),
                    },
                    {
                        id: 'ask',
                        header: 'Asked for',
                        cell: (request) =>
                            `${formatCpu(request.cpuMillicores)}, ${formatMemoryMb(request.memoryMb)}`,
                    },
                    {
                        id: 'services',
                        header: 'Services',
                        align: 'end',
                        hideBelow: 'sm',
                        cell: (request) => String(request.services),
                    },
                    {
                        id: 'node',
                        header: 'Node',
                        hideBelow: 'md',
                        cell: (request) =>
                            request.requestedNodeId === null ? (
                                <span className="text-muted-foreground">
                                    Any node
                                </span>
                            ) : (
                                <AppLink
                                    href={`/fleet/nodes/${request.requestedNodeId}`}
                                    className="hover:underline"
                                >
                                    {request.requestedNodeName}
                                </AppLink>
                            ),
                    },
                    {
                        id: 'note',
                        header: 'Notes',
                        hideBelow: 'lg',
                        cell: (request) => (
                            <span className="space-y-1">
                                {request.requesterNote ? (
                                    <span className="block">
                                        {request.requesterNote}
                                    </span>
                                ) : null}
                                {request.reviewerNote ? (
                                    <span className="text-muted-foreground block">
                                        <Badge>Reviewer</Badge>{' '}
                                        {request.reviewerNote}
                                    </span>
                                ) : null}
                            </span>
                        ),
                    },
                ]}
                toolbar={
                    <SegmentedControl
                        aria-label="Status"
                        value={state.status}
                        onValueChange={(status) => {
                            set({ status: status as (typeof STATUSES)[number] })
                        }}
                        options={STATUSES.map((status) => ({
                            value: status,
                            label: STATUS_LABEL[status],
                        }))}
                    />
                }
                loading={query.isPending}
                error={
                    query.isError && !data ? (
                        <ReadError what="capacity requests" onRetry={retry} />
                    ) : undefined
                }
                notChecked={
                    admissionsUnread ? (
                        <NotChecked
                            sources={['capacity requests']}
                            onRetry={retry}
                        />
                    ) : undefined
                }
                empty={
                    <EmptyState
                        title={
                            state.status === 'pending'
                                ? 'No request is waiting'
                                : 'No request matches'
                        }
                        hint="When someone asks for capacity to deploy, the request appears here for you to approve or reject."
                        action={
                            state.status === 'pending' ? undefined : (
                                <Button variant="secondary" onClick={reset}>
                                    Show waiting requests
                                </Button>
                            )
                        }
                    />
                }
                rowActions={(request) =>
                    request.status === 'pending'
                        ? [
                              {
                                  label: 'Approve request',
                                  onSelect: () => {
                                      setTarget({
                                          request,
                                          decision: 'approved',
                                      })
                                  },
                              },
                              {
                                  label: 'Reject request',
                                  tone: 'danger' as const,
                                  separatorBefore: true,
                                  onSelect: () => {
                                      setTarget({
                                          request,
                                          decision: 'rejected',
                                      })
                                  },
                              },
                          ]
                        : []
                }
                rowActionsLabel={() => 'Actions for this request'}
                link={AppLink}
            />
            {target ? (
                <DecisionSheet
                    key={`${target.request.id}:${target.decision}`}
                    request={target.request}
                    decision={target.decision}
                    nodeOptions={data?.nodeOptions ?? []}
                    onClose={() => {
                        setTarget(null)
                    }}
                />
            ) : null}
        </PageFrame>
    )
}
