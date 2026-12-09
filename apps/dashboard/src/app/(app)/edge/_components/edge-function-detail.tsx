'use client'

import { ArrowDownToLine, RotateCcw } from 'lucide-react'
import { useState } from 'react'

import type {
    EdgeFunction,
    EdgeFunctionDeployment,
    EdgeFunctionDeploymentResult,
    EdgeFunctionVersion,
} from '@deployer/bff-contracts/modules/edge'
import {
    Button,
    DataTable,
    EmptyState,
    Field,
    InlineAlert,
    Panel,
    Select,
    StatusMark,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import {
    useDeployEdgeFunction,
    useEdgeFunctionDeployments,
    useEdgeFunctionVersions,
    useRollbackEdgeFunction,
} from '@/domains/edge/hooks'
import {
    deployedVersionsOf,
    deploymentOutcomeText,
    deployResultText,
    deployResultTone,
    edgeFunctionState,
    rollbackCandidates,
    rollbackSelectionLabel,
    runtimeLabel,
    sourceKindLabel,
} from '@/domains/edge/model'

/**
 * One function's deploy/rollback surface: the typed result panel, the rollback
 * picker built from the version list, the version history and the ledger.
 *
 * A refusal is rendered from `outcome`, never from "the request finished": the
 * alert is idle/fault, and its sentence starts with "not sent" or "failed".
 */
export function EdgeFunctionDetail({
    functions,
    selectedId,
    onSelect,
}: {
    functions: readonly EdgeFunction[]
    selectedId: string | null
    onSelect: (id: string) => void
}) {
    const selected =
        functions.find((fn) => fn.id === selectedId) ?? functions[0] ?? null
    const versions = useEdgeFunctionVersions(selected?.id ?? null)
    const deployments = useEdgeFunctionDeployments(selected?.id ?? null)
    const deploy = useDeployEdgeFunction()
    const rollback = useRollbackEdgeFunction()
    const [rollbackVersion, setRollbackVersion] = useState('')

    if (selected === null) return null

    const state = edgeFunctionState(selected)
    const versionRows = versions.data?.data ?? []
    const deploymentRows = deployments.data?.data ?? []
    const candidates = rollbackCandidates(
        versionRows,
        deployedVersionsOf(deploymentRows),
        selected.version,
        selected.deployedVersion
    )
    const latest = latestResult(
        selected.id,
        deploy.variables ?? null,
        deploy.data,
        deploy.submittedAt,
        rollback.variables ?? null,
        rollback.data,
        rollback.submittedAt
    )

    const deploymentColumns: DataTableColumn<EdgeFunctionDeployment>[] = [
        {
            id: 'version',
            header: 'Version',
            primary: true,
            cell: (row) => <span className="font-mono">v{row.version}</span>,
        },
        {
            id: 'action',
            header: 'Action',
            cell: (row) => (row.action === 'rollback' ? 'Rollback' : 'Deploy'),
        },
        {
            id: 'outcome',
            header: 'Outcome',
            cell: (row) => (
                <span className="flex flex-col gap-0.5">
                    <StatusMark
                        tone={
                            row.outcome === 'deployed'
                                ? 'live'
                                : row.outcome === 'refused'
                                  ? 'idle'
                                  : 'fault'
                        }
                        word={
                            row.outcome === 'deployed'
                                ? 'Deployed'
                                : row.outcome === 'refused'
                                  ? 'Not sent'
                                  : 'Failed'
                        }
                    />
                    <span className="text-muted-foreground text-xs">
                        {deploymentOutcomeText(row)}
                    </span>
                </span>
            ),
        },
        {
            id: 'when',
            header: 'When',
            align: 'end',
            cell: (row) => (
                <span className="text-muted-foreground text-sm">
                    <Time value={row.createdAt} />
                </span>
            ),
        },
    ]

    const versionColumns: DataTableColumn<EdgeFunctionVersion>[] = [
        {
            id: 'version',
            header: 'Version',
            primary: true,
            cell: (version) => (
                <span className="flex flex-col gap-0.5">
                    <span className="font-mono">v{version.version}</span>
                    <span className="text-muted-foreground text-xs">
                        {runtimeLabel(version.runtime)} ·{' '}
                        {sourceKindLabel(version.sourceKind)}
                    </span>
                </span>
            ),
        },
        {
            id: 'route',
            header: 'Route',
            cell: (version) => (
                <span className="font-mono text-sm">
                    {version.domain}
                    {version.route}
                </span>
            ),
        },
        {
            id: 'created',
            header: 'Created',
            align: 'end',
            cell: (version) => (
                <span className="text-muted-foreground text-sm">
                    <Time value={version.createdAt} />
                </span>
            ),
        },
    ]

    return (
        <Panel
            title="Deploy and rollback"
            description="Every attempt is recorded. A missing provider is refused, not retried; the previously deployed version stays live."
        >
            <div className="flex flex-col gap-4">
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Function">
                        <Select
                            value={selected.id}
                            onValueChange={onSelect}
                            options={functions.map((fn) => ({
                                value: fn.id,
                                label: `${fn.name} · v${String(fn.version)}`,
                                description: `${runtimeLabel(fn.runtime)} · ${fn.domain}${fn.route}`,
                            }))}
                        />
                    </Field>
                    <div className="flex flex-col justify-end gap-1 pb-1">
                        <StatusMark tone={state.tone} word={state.word} />
                        <span className="text-muted-foreground text-sm">
                            {state.detail}
                        </span>
                    </div>
                </div>

                {latest === null ? null : (
                    <InlineAlert
                        tone={
                            deployResultTone(latest) === 'live'
                                ? 'info'
                                : deployResultTone(latest) === 'fault'
                                  ? 'danger'
                                  : 'warn'
                        }
                        title={
                            latest.outcome === 'deployed'
                                ? 'Deployed'
                                : latest.outcome === 'refused'
                                  ? 'Not sent'
                                  : 'Failed'
                        }
                    >
                        {deployResultText(latest)}
                    </InlineAlert>
                )}

                <div className="flex flex-wrap items-end gap-3">
                    <Button
                        variant="primary"
                        loading={deploy.pending}
                        disabled={deploy.pending || rollback.pending}
                        onClick={() => {
                            deploy.mutate({ id: selected.id })
                        }}
                    >
                        <ArrowDownToLine aria-hidden />
                        Deploy v{selected.version}
                    </Button>
                    <Field
                        label="Roll back to"
                        hint={
                            candidates.length === 0
                                ? 'No previously deployed version is older than the current definition.'
                                : undefined
                        }
                        className="min-w-64"
                    >
                        <Select
                            value={rollbackVersion || undefined}
                            onValueChange={setRollbackVersion}
                            options={candidates.map((version) => ({
                                value: String(version.version),
                                label: rollbackSelectionLabel(version),
                            }))}
                            placeholder="Choose a deployed version"
                        />
                    </Field>
                    <Button
                        variant="secondary"
                        loading={rollback.pending}
                        disabled={
                            rollback.pending ||
                            deploy.pending ||
                            rollbackVersion === ''
                        }
                        onClick={() => {
                            const version = Number(rollbackVersion)
                            if (!Number.isInteger(version) || version < 1)
                                return
                            rollback.mutate({ id: selected.id, version })
                        }}
                    >
                        <RotateCcw aria-hidden />
                        Roll back
                    </Button>
                </div>

                <div>
                    <p className="mb-2 text-sm font-medium">Versions</p>
                    <DataTable<EdgeFunctionVersion>
                        caption={`Versions of ${selected.name}`}
                        rows={versionRows}
                        getRowId={(version) => version.id}
                        columns={versionColumns}
                        pending={versions.isPending}
                        error={
                            versions.isError ? (
                                <InlineAlert tone="danger" title="Read failed">
                                    The version history could not be read.
                                </InlineAlert>
                            ) : undefined
                        }
                        empty={
                            <EmptyState
                                title="No versions"
                                hint="A version is written when the function is created."
                            />
                        }
                        maxHeight="none"
                    />
                </div>

                <div>
                    <p className="mb-2 text-sm font-medium">
                        Deployment ledger
                    </p>
                    <DataTable<EdgeFunctionDeployment>
                        caption={`Deployments of ${selected.name}`}
                        rows={deploymentRows}
                        getRowId={(row) => row.id}
                        columns={deploymentColumns}
                        pending={deployments.isPending}
                        error={
                            deployments.isError ? (
                                <InlineAlert tone="danger" title="Read failed">
                                    The deployment ledger could not be read.
                                </InlineAlert>
                            ) : undefined
                        }
                        empty={
                            <EmptyState
                                title="No deploy attempt yet"
                                hint="Deploy once; the provider's typed outcome appears here, including a refusal."
                            />
                        }
                        maxHeight="none"
                    />
                </div>
            </div>
        </Panel>
    )
}

type Result = EdgeFunctionDeploymentResult

/**
 * The most recent attempt for THIS function. A result from another function
 * (or from before a selection change) is not shown.
 */
function latestResult(
    id: string,
    deployVariables: { id: string } | null,
    deployData: Result | undefined,
    deployAt: number,
    rollbackVariables: { id: string; version: number } | null,
    rollbackData: Result | undefined,
    rollbackAt: number
): Result | null {
    const deployResult =
        deployData !== undefined && deployVariables?.id === id
            ? { data: deployData, at: deployAt }
            : null
    const rollbackResult =
        rollbackData !== undefined && rollbackVariables?.id === id
            ? { data: rollbackData, at: rollbackAt }
            : null
    if (deployResult === null) return rollbackResult?.data ?? null
    if (rollbackResult === null) return deployResult.data
    return rollbackResult.at > deployResult.at
        ? rollbackResult.data
        : deployResult.data
}
