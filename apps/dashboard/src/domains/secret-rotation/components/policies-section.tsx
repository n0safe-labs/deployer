'use client'

import { useState } from 'react'

import type { SecretRotationPolicy } from '@deployer/bff-contracts/modules/secret-rotation/secret-rotation'
import {
    Button,
    DataTable,
    EmptyState,
    InlineAlert,
    Pagination,
    Panel,
    ReadError,
    Select,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { isForbiddenError } from '@/lib/errors/http-errors'

import { copy } from '../copy'
import {
    useSecretRotationPolicies,
    type SecretRotationPolicyFilters,
    type SecretRotationStatusFilter,
    type SecretRotationTargetKindFilter,
} from '../hooks'
import {
    POLICY_STATUS,
    TARGET_KIND_LABELS,
    TARGET_KINDS,
    targetRefSummary,
} from '../model'

/**
 * The offset/limit policy list with target-kind and status filters. The server
 * owns filtering and paging; the total it returns drives Pagination, and there
 * is no polling loop — refresh is an explicit button or a mutation invalidation.
 */
export function SecretRotationPoliciesSection({
    canManage,
    onCreatePolicy,
    onEditPolicy,
    onSelectPolicy,
}: {
    readonly canManage: boolean
    readonly onCreatePolicy: () => void
    readonly onEditPolicy: (policy: SecretRotationPolicy) => void
    readonly onSelectPolicy: (policyId: string) => void
}) {
    const [filters, setFilters] = useState<SecretRotationPolicyFilters>({
        targetKind: 'all',
        status: 'all',
        limit: 20,
        offset: 0,
    })
    const policies = useSecretRotationPolicies(filters)
    const rows = policies.data?.data ?? []
    const denied =
        policies.data === undefined && isForbiddenError(policies.error)
    const failed = policies.data === undefined && policies.isError && !denied
    const stale = policies.isError && policies.data !== undefined

    const targetKindOptions = [
        {
            value: 'all',
            label: copy.policies.filters.allTargetKinds,
        },
        ...TARGET_KINDS.map((kind) => ({
            value: kind,
            label: TARGET_KIND_LABELS[kind],
        })),
    ]
    const statusOptions = [
        { value: 'all', label: copy.policies.filters.allStatuses },
        { value: 'active', label: copy.status.policy.active },
        { value: 'paused', label: copy.status.policy.paused },
        { value: 'unsupported', label: copy.status.policy.unsupported },
    ]

    return (
        <Panel
            title={copy.policies.title}
            meta={
                policies.data === undefined
                    ? undefined
                    : copy.policies.count(policies.data.total)
            }
            description={copy.policies.description}
            actions={
                <>
                    <Button
                        size="sm"
                        variant="secondary"
                        loading={policies.isFetching}
                        onClick={() => {
                            void policies.refetch()
                        }}
                    >
                        {copy.page.refreshPolicies}
                    </Button>
                    {canManage ? (
                        <Button
                            size="sm"
                            variant="primary"
                            onClick={onCreatePolicy}
                        >
                            {copy.policies.createButton}
                        </Button>
                    ) : null}
                </>
            }
        >
            <div className="border-border flex flex-wrap items-center gap-2 border-b p-3">
                <Select
                    value={filters.targetKind}
                    onValueChange={(value) => {
                        setFilters((current) => ({
                            ...current,
                            targetKind: value as SecretRotationTargetKindFilter,
                            offset: 0,
                        }))
                    }}
                    options={targetKindOptions}
                    aria-label={copy.policies.filters.targetKindLabel}
                    className="h-8 w-auto"
                />
                <Select
                    value={filters.status}
                    onValueChange={(value) => {
                        setFilters((current) => ({
                            ...current,
                            status: value as SecretRotationStatusFilter,
                            offset: 0,
                        }))
                    }}
                    options={statusOptions}
                    aria-label={copy.policies.filters.statusLabel}
                    className="h-8 w-auto"
                />
            </div>
            {stale ? (
                <div className="p-4">
                    <InlineAlert tone="warn" title={copy.reads.staleTitle}>
                        {copy.reads.staleMessage}
                    </InlineAlert>
                </div>
            ) : null}
            <DataTable
                caption={copy.policies.caption}
                rows={rows}
                getRowId={(policy) => policy.id}
                maxHeight="none"
                minWidth={1120}
                pending={policies.isFetching}
                skeletonRows={6}
                error={
                    denied ? (
                        <InlineAlert title={copy.reads.deniedTitle}>
                            {copy.reads.deniedMessage(copy.reads.policiesWhat)}
                        </InlineAlert>
                    ) : failed ? (
                        <ReadError
                            what={copy.reads.policiesWhat}
                            onRetry={() => {
                                void policies.refetch()
                            }}
                        />
                    ) : undefined
                }
                empty={
                    <EmptyState
                        title={copy.policies.emptyTitle}
                        hint={copy.policies.emptyHint}
                        action={
                            canManage ? (
                                <Button onClick={onCreatePolicy}>
                                    {copy.policies.createButton}
                                </Button>
                            ) : undefined
                        }
                    />
                }
                rowActions={(policy) => [
                    {
                        label: copy.policies.actions.view,
                        onSelect: () => {
                            onSelectPolicy(policy.id)
                        },
                    },
                    ...(canManage
                        ? [
                              {
                                  label: copy.policies.actions.edit,
                                  onSelect: () => {
                                      onEditPolicy(policy)
                                  },
                              },
                          ]
                        : []),
                ]}
                rowActionsLabel={(policy) =>
                    copy.policies.rowActionsLabel(policy.name)
                }
                footer={
                    <Pagination
                        offset={filters.offset}
                        limit={filters.limit}
                        total={policies.data?.total}
                        onOffsetChange={(offset) => {
                            setFilters((current) => ({
                                ...current,
                                offset,
                            }))
                        }}
                        onLimitChange={(limit) => {
                            setFilters((current) => ({
                                ...current,
                                limit,
                                offset: 0,
                            }))
                        }}
                        disabled={policies.isFetching}
                    />
                }
                columns={[
                    {
                        id: 'name',
                        header: copy.policies.columns.name,
                        primary: true,
                        cell: (policy) => (
                            <Button
                                variant="quiet"
                                size="sm"
                                onClick={() => {
                                    onSelectPolicy(policy.id)
                                }}
                            >
                                {policy.name}
                            </Button>
                        ),
                    },
                    {
                        id: 'kind',
                        header: copy.policies.columns.kind,
                        cell: (policy) => TARGET_KIND_LABELS[policy.targetKind],
                    },
                    {
                        id: 'target',
                        header: copy.policies.columns.target,
                        hideBelow: 'lg',
                        cell: (policy) => (
                            <span className="block max-w-56 truncate font-mono text-xs">
                                {targetRefSummary(
                                    policy.targetKind,
                                    policy.targetRef
                                ) ?? copy.common.placeholder}
                            </span>
                        ),
                    },
                    {
                        id: 'interval',
                        header: copy.policies.columns.interval,
                        align: 'end',
                        cell: (policy) => String(policy.intervalSeconds),
                    },
                    {
                        id: 'leaseTtl',
                        header: copy.policies.columns.leaseTtl,
                        align: 'end',
                        hideBelow: 'sm',
                        cell: (policy) => String(policy.leaseTtlSeconds),
                    },
                    {
                        id: 'status',
                        header: copy.policies.columns.status,
                        cell: (policy) => (
                            <StatusMark
                                tone={POLICY_STATUS[policy.status].tone}
                                word={POLICY_STATUS[policy.status].word}
                            />
                        ),
                    },
                    {
                        id: 'enabled',
                        header: copy.policies.columns.enabled,
                        hideBelow: 'sm',
                        cell: (policy) =>
                            policy.enabled
                                ? copy.policies.enabledOn
                                : copy.policies.enabledOff,
                    },
                    {
                        id: 'lastRotated',
                        header: copy.policies.columns.lastRotated,
                        hideBelow: 'lg',
                        cell: (policy) =>
                            policy.lastRotatedAt === null ? (
                                <span className="text-muted-foreground">
                                    {copy.policies.never}
                                </span>
                            ) : (
                                <Time value={policy.lastRotatedAt} />
                            ),
                    },
                    {
                        id: 'nextRotation',
                        header: copy.policies.columns.nextRotation,
                        hideBelow: 'lg',
                        cell: (policy) =>
                            policy.nextRotationAt === null ? (
                                <span className="text-muted-foreground">
                                    {copy.common.placeholder}
                                </span>
                            ) : (
                                <Time value={policy.nextRotationAt} />
                            ),
                    },
                    {
                        id: 'lastOutcome',
                        header: copy.policies.columns.lastOutcome,
                        hideBelow: 'md',
                        cell: (policy) =>
                            policy.lastOutcome ?? copy.policies.noOutcome,
                    },
                ]}
            />
        </Panel>
    )
}
