'use client'

import { Plus, RefreshCw } from 'lucide-react'
import { useState } from 'react'

import type { CdnConfiguration } from '@deployer/bff-contracts/modules/cdn'
import type { EdgeFunction } from '@deployer/bff-contracts/modules/edge'
import {
    Banner,
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    PageFrame,
    PageHeader,
    Panel,
    StatusMark,
    Switch,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { isForbiddenError } from '@/lib/errors/http-errors'
import {
    useCdnConfigurations,
    useCdnStatus,
    useDeleteCdnConfiguration,
} from '@/domains/cdn/hooks'
import {
    cacheRuleSummary,
    cdnConfigurationState,
    providerLabel,
    publishedHostSummary,
    ttlLabel,
} from '@/domains/cdn/model'
import {
    useDeleteEdgeFunction,
    useEdgeFunctionChoices,
    useEdgeFunctions,
} from '@/domains/edge/hooks'
import {
    edgeFunctionState,
    functionTarget,
    runtimeLabel,
} from '@/domains/edge/model'

import { SourceGate } from '../settings/_components/source-gate'

import { CdnConfigurationSheet } from './_components/cdn-configuration-sheet'
import { CdnPurgeLedger } from './_components/cdn-purge-ledger'
import { EdgeFunctionDetail } from './_components/edge-function-detail'
import { EdgeFunctionSheet } from './_components/edge-function-sheet'
import { PurgeDialog } from './_components/purge-dialog'

/**
 * `/edge`: edge-function definitions with a real deploy/rollback path, and CDN
 * policy for hosts the existing ingress publishes.
 *
 * Both sections are honest about absence: with no edge provider a deploy is
 * refused (never green), and a CDN configuration with `provider: none` is
 * declarative, not active.
 */
export default function EdgePage() {
    const functions = useEdgeFunctions()
    const configurations = useCdnConfigurations()
    const status = useCdnStatus()
    const removeFunction = useDeleteEdgeFunction()
    const removeConfiguration = useDeleteCdnConfiguration()
    const choices = useEdgeFunctionChoices()

    const [functionSheet, setFunctionSheet] = useState<
        EdgeFunction | null | undefined
    >(undefined)
    const [cdnSheet, setCdnSheet] = useState<
        CdnConfiguration | null | undefined
    >(undefined)
    const [selectedFunctionId, setSelectedFunctionId] = useState<string | null>(
        null
    )
    const [selectedConfigurationId, setSelectedConfigurationId] = useState<
        string | null
    >(null)
    const [doomedFunction, setDoomedFunction] = useState<EdgeFunction | null>(
        null
    )
    const [doomedConfiguration, setDoomedConfiguration] =
        useState<CdnConfiguration | null>(null)
    const [purging, setPurging] = useState<CdnConfiguration | null>(null)

    const functionRows = functions.data?.data ?? []
    const configurationRows = configurations.data?.data ?? []
    const projectNames = new Map(
        choices.projectOptions.map((option) => [option.value, option.label])
    )
    const providerConfigured = status.data?.providerConfigured ?? false
    const functionsDenied =
        functions.isError &&
        functions.data === undefined &&
        isForbiddenError(functions.error)
    const cdnDenied =
        configurations.isError &&
        configurations.data === undefined &&
        isForbiddenError(configurations.error)

    const functionColumns: DataTableColumn<EdgeFunction>[] = [
        {
            id: 'name',
            header: 'Function',
            primary: true,
            cell: (fn) => (
                <span className="flex flex-col gap-0.5">
                    <span className="font-medium">{fn.name}</span>
                    <span className="text-muted-foreground text-xs">
                        {runtimeLabel(fn.runtime)} ·{' '}
                        <span className="font-mono">{fn.slug}</span>
                    </span>
                </span>
            ),
        },
        {
            id: 'project',
            header: 'Project',
            hideBelow: 'lg',
            cell: (fn) => (
                <span className="text-muted-foreground text-sm">
                    {projectNames.get(fn.projectId) ?? fn.projectId.slice(0, 8)}
                </span>
            ),
        },
        {
            id: 'target',
            header: 'Route',
            hideBelow: 'md',
            cell: (fn) => (
                <span className="font-mono text-sm">{functionTarget(fn)}</span>
            ),
        },
        {
            id: 'version',
            header: 'Version',
            cell: (fn) => (
                <span className="flex flex-col gap-0.5">
                    <span className="font-mono text-sm">v{fn.version}</span>
                    <StatusMark
                        tone={edgeFunctionState(fn).tone}
                        word={edgeFunctionState(fn).word}
                    />
                </span>
            ),
        },
        {
            id: 'deployed',
            header: 'Deployed',
            align: 'end',
            hideBelow: 'sm',
            cell: (fn) => (
                <span className="font-mono text-sm">
                    {fn.deployedVersion === null
                        ? '—'
                        : `v${String(fn.deployedVersion)}`}
                </span>
            ),
        },
    ]

    const cdnColumns: DataTableColumn<CdnConfiguration>[] = [
        {
            id: 'host',
            header: 'Host',
            primary: true,
            cell: (config) => (
                <span className="flex flex-col gap-0.5">
                    <span className="font-mono font-medium">{config.host}</span>
                    <span className="text-muted-foreground text-xs">
                        {config.hostPublished
                            ? 'Published by ingress'
                            : 'Not published'}
                        {config.projectId === null
                            ? ''
                            : ` · ${projectNames.get(config.projectId) ?? config.projectId.slice(0, 8)}`}
                    </span>
                </span>
            ),
        },
        {
            id: 'provider',
            header: 'Provider',
            cell: (config) => (
                <span className="text-sm">
                    {providerLabel(config.provider)}
                </span>
            ),
        },
        {
            id: 'ttl',
            header: 'Default TTL',
            align: 'end',
            hideBelow: 'md',
            cell: (config) => (
                <span className="text-muted-foreground text-sm">
                    {ttlLabel(config.defaultTtlSeconds)}
                </span>
            ),
        },
        {
            id: 'rules',
            header: 'Rules',
            hideBelow: 'lg',
            cell: (config) => (
                <span className="text-muted-foreground text-sm">
                    {cacheRuleSummary(config)}
                </span>
            ),
        },
        {
            id: 'state',
            header: 'State',
            cell: (config) => {
                const state = cdnConfigurationState(config, providerConfigured)
                return <StatusMark tone={state.tone} word={state.word} />
            },
        },
        {
            id: 'enabled',
            header: 'Enabled',
            align: 'end',
            hideBelow: 'sm',
            cell: (config) => (
                <Switch
                    checked={config.enabled}
                    disabled
                    onCheckedChange={() => undefined}
                    aria-label={`${config.host} is ${config.enabled ? 'enabled' : 'disabled'}`}
                />
            ),
        },
    ]

    return (
        <PageFrame>
            <PageHeader
                title="Edge"
                description="Edge-function definitions with a deploy/rollback ledger, and CDN policy for hosts the existing ingress already publishes. This screen never creates a second ingress."
                actions={
                    <>
                        <Button
                            variant="secondary"
                            loading={
                                functions.isFetching ||
                                configurations.isFetching
                            }
                            onClick={() => {
                                void functions.refetch()
                                void configurations.refetch()
                                void status.refetch()
                            }}
                        >
                            <RefreshCw aria-hidden />
                            Refresh
                        </Button>
                        {functionsDenied ? null : (
                            <Button
                                variant="secondary"
                                onClick={() => {
                                    setFunctionSheet(null)
                                }}
                            >
                                <Plus aria-hidden />
                                Add function
                            </Button>
                        )}
                        {cdnDenied ? null : (
                            <Button
                                variant="primary"
                                onClick={() => {
                                    setCdnSheet(null)
                                }}
                            >
                                <Plus aria-hidden />
                                Add CDN configuration
                            </Button>
                        )}
                    </>
                }
            />

            <Banner tone="info">
                A deploy or a purge is confirmed only by the provider. When no
                edge provider or purge credentials exist, the attempt is
                recorded as refused and nothing is marked deployed or purged.
            </Banner>

            <Panel
                title="Edge functions"
                description="Runtime, route/domain, source and environment REFERENCES. Editing any deployable field bumps the version; every deploy sends that snapshot."
            >
                <SourceGate
                    what="the edge functions"
                    pending={functions.isPending}
                    failed={
                        functions.isError &&
                        functions.data === undefined &&
                        !functionsDenied
                    }
                    denied={functionsDenied}
                    onRetry={() => {
                        void functions.refetch()
                    }}
                >
                    <DataTable<EdgeFunction>
                        caption="Edge functions"
                        rows={functionRows}
                        getRowId={(fn) => fn.id}
                        columns={functionColumns}
                        onRowClick={(fn) => {
                            setSelectedFunctionId(fn.id)
                        }}
                        rowActions={(fn) => [
                            {
                                label: 'Open deploy panel',
                                onSelect: () => {
                                    setSelectedFunctionId(fn.id)
                                },
                            },
                            {
                                label: 'Edit',
                                onSelect: () => {
                                    setFunctionSheet(fn)
                                },
                            },
                            {
                                label: 'Delete',
                                tone: 'danger',
                                separatorBefore: true,
                                onSelect: () => {
                                    setDoomedFunction(fn)
                                },
                            },
                        ]}
                        rowActionsLabel={(fn) => `Actions for ${fn.name}`}
                        empty={
                            <EmptyState
                                title="No edge function"
                                hint="Define a runtime, a route on a published host and the source the provider should deploy."
                                action={
                                    <Button
                                        variant="primary"
                                        onClick={() => {
                                            setFunctionSheet(null)
                                        }}
                                    >
                                        Add function
                                    </Button>
                                }
                            />
                        }
                    />
                </SourceGate>
            </Panel>

            {functionRows.length === 0 ? null : (
                <EdgeFunctionDetail
                    functions={functionRows}
                    selectedId={selectedFunctionId}
                    onSelect={setSelectedFunctionId}
                />
            )}

            <Panel
                title="CDN"
                description="Cache rules, default TTL and purges for published ingress hosts. A configuration with no provider is declarative: stored for review, never shown as active."
            >
                <div className="flex flex-col gap-4">
                    <div className="text-muted-foreground flex flex-wrap gap-x-6 gap-y-1 px-1 text-sm">
                        <span>
                            Purge provider:{' '}
                            <span className="text-foreground font-medium">
                                {providerConfigured
                                    ? 'HTTP provider configured'
                                    : 'Not configured'}
                            </span>
                        </span>
                        <span>
                            {status.data === undefined
                                ? 'Reading active ingress publications…'
                                : publishedHostSummary(status.data)}
                        </span>
                    </div>
                    {status.data?.publishedHostsKnown === false ? (
                        <Banner tone="warn">
                            The active ingress publications could not be read.
                            Hosts are not reported as published or unpublished,
                            and purges refuse rather than guess.
                        </Banner>
                    ) : null}
                    <SourceGate
                        what="the CDN configurations"
                        pending={configurations.isPending}
                        failed={
                            configurations.isError &&
                            configurations.data === undefined &&
                            !cdnDenied
                        }
                        denied={cdnDenied}
                        onRetry={() => {
                            void configurations.refetch()
                        }}
                    >
                        <DataTable<CdnConfiguration>
                            caption="CDN configurations"
                            rows={configurationRows}
                            getRowId={(config) => config.id}
                            columns={cdnColumns}
                            onRowClick={(config) => {
                                setSelectedConfigurationId(config.id)
                            }}
                            rowActions={(config) => [
                                {
                                    label: 'Purge',
                                    onSelect: () => {
                                        setSelectedConfigurationId(config.id)
                                        setPurging(config)
                                    },
                                },
                                {
                                    label: 'Edit',
                                    onSelect: () => {
                                        setCdnSheet(config)
                                    },
                                },
                                {
                                    label: 'Delete',
                                    tone: 'danger',
                                    separatorBefore: true,
                                    onSelect: () => {
                                        setDoomedConfiguration(config)
                                    },
                                },
                            ]}
                            rowActionsLabel={(config) =>
                                `Actions for ${config.host}`
                            }
                            empty={
                                <EmptyState
                                    title="No CDN configuration"
                                    hint="Pick a host the ingress already publishes and store its cache policy."
                                    action={
                                        <Button
                                            variant="primary"
                                            onClick={() => {
                                                setCdnSheet(null)
                                            }}
                                        >
                                            Add CDN configuration
                                        </Button>
                                    }
                                />
                            }
                        />
                    </SourceGate>
                </div>
            </Panel>

            {configurationRows.length === 0 ? null : (
                <CdnPurgeLedger
                    configurations={configurationRows}
                    selectedId={selectedConfigurationId}
                    onSelect={setSelectedConfigurationId}
                />
            )}

            {functionSheet !== undefined ? (
                <EdgeFunctionSheet
                    key={functionSheet?.id ?? 'new-function'}
                    fn={functionSheet}
                    onClose={() => {
                        setFunctionSheet(undefined)
                    }}
                />
            ) : null}

            {cdnSheet !== undefined ? (
                <CdnConfigurationSheet
                    key={cdnSheet?.id ?? 'new-cdn'}
                    config={cdnSheet}
                    onClose={() => {
                        setCdnSheet(undefined)
                    }}
                />
            ) : null}

            {purging === null ? null : (
                <PurgeDialog
                    key={purging.id}
                    config={purging}
                    providerConfigured={providerConfigured}
                    onClose={() => {
                        setPurging(null)
                    }}
                />
            )}

            <ConfirmDialog
                open={doomedFunction !== null}
                onOpenChange={(open) => {
                    if (!open) setDoomedFunction(null)
                }}
                title={`Delete ${doomedFunction?.name ?? 'edge function'}?`}
                consequence="The definition, its version snapshots and its deploy ledger are removed. Nothing is undeployed at the provider; the last deployed version may keep serving."
                confirmLabel="Delete function"
                destructive
                pending={removeFunction.pending}
                onConfirm={async () => {
                    if (doomedFunction === null) return
                    await removeFunction.mutateAsync(doomedFunction.id)
                    setDoomedFunction(null)
                }}
            />

            <ConfirmDialog
                open={doomedConfiguration !== null}
                onOpenChange={(open) => {
                    if (!open) setDoomedConfiguration(null)
                }}
                title={`Delete ${doomedConfiguration?.host ?? 'CDN configuration'}?`}
                consequence="The policy and its purge history are removed. No purge is sent and no ingress is changed."
                confirmLabel="Delete configuration"
                destructive
                pending={removeConfiguration.pending}
                onConfirm={async () => {
                    if (doomedConfiguration === null) return
                    await removeConfiguration.mutateAsync(
                        doomedConfiguration.id
                    )
                    setDoomedConfiguration(null)
                }}
            />
        </PageFrame>
    )
}
