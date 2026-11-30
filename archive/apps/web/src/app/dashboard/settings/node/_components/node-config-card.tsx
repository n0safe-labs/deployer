'use client'

import { Eye, EyeOff, Settings, Sliders } from 'lucide-react'
import { useState } from 'react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'

import { useMeshNodeConfig, useMeshSseState } from '@/domains/mesh/hooks'
import { useNodeStatus } from '@/domains/setup/hooks'
import { formatDateTime } from '@/lib/format/date'

import { QueryError } from '../../_components/query-error'

import { ValueTile } from './field'
import { NodeConfigForm } from './node-config-form'
import { useNodeConfigForm } from './use-node-config-form'

/**
 * The persisted configuration of THIS node — what the node reads from its config
 * file at startup. Saving writes the file; the running service keeps its current
 * values until it restarts.
 */
export function NodeConfigCard() {
    const {
        data: nodeConfig,
        isLoading,
        error: configError,
        refetch: refetchConfig,
    } = useMeshNodeConfig()
    const { data: nodeStatus, isLoading: statusLoading } = useNodeStatus()
    const { state: meshState } = useMeshSseState()
    const localNode = meshState?.nodes.find((node) => node.local)
    const form = useNodeConfigForm()
    const [revealDb, setRevealDb] = useState(false)

    const edit = () => {
        const cfg = nodeConfig ?? nodeStatus
        form.begin({
            nodeId: cfg?.nodeId ?? localNode?.nodeId ?? '',
            strategy: cfg?.strategy === 'remote' ? 'remote' : 'local',
            meshUrls: cfg?.meshUrlsSnapshot ?? [],
            databaseUrl: nodeConfig?.databaseUrl ?? '',
            region: nodeConfig?.region ?? '',
            zone: nodeConfig?.zone ?? '',
            version: nodeConfig?.version ?? '',
            roles: nodeConfig?.roles ?? [],
            routingMode: nodeConfig?.routingMode ?? '',
            consistencyMode: nodeConfig?.consistencyMode ?? '',
        })
    }

    const roles = nodeConfig?.roles
    const databaseUrl = nodeConfig?.databaseUrl

    return (
        <Card>
            <CardHeader>
                <div className="flex items-center justify-between gap-3">
                    <div>
                        <CardTitle className="flex items-center gap-2">
                            <Settings aria-hidden className="text-primary size-5" />{' '}
                            Configuration file
                        </CardTitle>
                        <CardDescription>
                            The settings this node loads on startup. Saving here
                            changes the file only — the running service keeps
                            its current values until it is restarted from the
                            host (docker restart &lt;container&gt;).
                        </CardDescription>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                        <Button
                            variant="outline"
                            size="sm"
                            className="gap-1"
                            onClick={form.open ? form.cancel : edit}
                        >
                            <Sliders aria-hidden className="size-4" />{' '}
                            {form.open ? 'Cancel' : 'Edit config'}
                        </Button>
                    </div>
                </div>
            </CardHeader>
            <CardContent>
                {form.open ? (
                    <NodeConfigForm form={form} />
                ) : isLoading ? (
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                        {[1, 2, 3, 4, 5, 6].map((i) => (
                            <Skeleton key={i} className="h-16 w-full" />
                        ))}
                    </div>
                ) : configError ? (
                    <QueryError
                        what="this node's configuration"
                        onRetry={() => {
                            void refetchConfig()
                        }}
                    />
                ) : (
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                        <ValueTile label="Node ID" hint="Identity in the mesh">
                            <span className="font-mono break-all">
                                {nodeConfig?.nodeId ??
                                    nodeStatus?.nodeId ??
                                    localNode?.nodeId ??
                                    '—'}
                            </span>
                        </ValueTile>
                        <ValueTile
                            label="Strategy"
                            hint="local owns its data; remote joins an existing mesh"
                        >
                            <Badge variant="outline">
                                {nodeConfig?.strategy ??
                                    nodeStatus?.strategy ??
                                    (nodeStatus?.meshUrlsSnapshot.length
                                        ? 'remote'
                                        : 'local')}
                            </Badge>
                        </ValueTile>
                        <ValueTile label="Configured at">
                            {formatDateTime(
                                nodeConfig?.configuredAt ??
                                    nodeStatus?.configuredAt?.toString()
                            )}
                        </ValueTile>
                        <ValueTile label="Region">
                            {nodeConfig?.region ?? '—'}
                        </ValueTile>
                        <ValueTile label="Zone">
                            {nodeConfig?.zone ?? '—'}
                        </ValueTile>
                        <ValueTile label="Version">
                            {nodeConfig?.version ?? '—'}
                        </ValueTile>
                        <ValueTile label="Routing mode">
                            <Badge variant="outline">
                                {nodeConfig?.routingMode ?? '—'}
                            </Badge>
                        </ValueTile>
                        <ValueTile label="Consistency mode">
                            <Badge variant="outline">
                                {nodeConfig?.consistencyMode ?? '—'}
                            </Badge>
                        </ValueTile>
                        <ValueTile label="Roles">
                            <div className="flex flex-wrap gap-1">
                                {roles?.length ? (
                                    roles.map((role) => (
                                        <Badge
                                            key={role}
                                            variant="secondary"
                                            className="text-[10px]"
                                        >
                                            {role}
                                        </Badge>
                                    ))
                                ) : (
                                    <span className="text-muted-foreground">
                                        —
                                    </span>
                                )}
                            </div>
                        </ValueTile>
                        <ValueTile label="Setup status">
                            {statusLoading ? (
                                <Skeleton className="h-5 w-20" />
                            ) : (
                                <Badge
                                    variant={
                                        nodeStatus?.isConfigured
                                            ? 'default'
                                            : 'destructive'
                                    }
                                >
                                    {nodeStatus?.isConfigured
                                        ? 'Configured'
                                        : 'Not configured'}
                                </Badge>
                            )}
                        </ValueTile>
                        <ValueTile
                            label="Database URL"
                            hint="Masked by default — it can contain the database password"
                        >
                            <div className="flex items-center gap-2">
                                <span className="min-w-0 flex-1 truncate font-mono">
                                    {databaseUrl
                                        ? revealDb
                                            ? databaseUrl
                                            : '••••••••••••'
                                        : '—'}
                                </span>
                                {databaseUrl ? (
                                    <Button
                                        variant="ghost"
                                        size="icon"
                                        className="size-6"
                                        aria-label={
                                            revealDb
                                                ? 'Hide database URL'
                                                : 'Reveal database URL'
                                        }
                                        onClick={() => {
                                            setRevealDb(!revealDb)
                                        }}
                                    >
                                        {revealDb ? (
                                            <EyeOff aria-hidden className="size-4" />
                                        ) : (
                                            <Eye aria-hidden className="size-4" />
                                        )}
                                    </Button>
                                ) : null}
                            </div>
                        </ValueTile>
                    </div>
                )}
                {!form.open &&
                nodeConfig?.meshUrlsSnapshot &&
                nodeConfig.meshUrlsSnapshot.length > 0 ? (
                    <div className="bg-card mt-4 space-y-1 rounded-lg border p-3">
                        <p className="text-muted-foreground text-sm">
                            Mesh URLs this node uses to rejoin after a restart
                        </p>
                        <div className="mt-1 space-y-1">
                            {nodeConfig.meshUrlsSnapshot.map((url) => (
                                <p
                                    key={url}
                                    className="truncate font-mono text-xs"
                                >
                                    {url}
                                </p>
                            ))}
                        </div>
                    </div>
                ) : null}
            </CardContent>
        </Card>
    )
}
