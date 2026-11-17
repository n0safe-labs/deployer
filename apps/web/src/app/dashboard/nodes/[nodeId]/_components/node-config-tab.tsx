'use client'

import { Network, Tag, TerminalSquare } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import { Textarea } from '@n0safe-labs/ui/components/shadcn/textarea'

import { EmptyState } from '@/components/dashboard'
import { useUpdateClusterNode } from '@/domains/cluster/hooks'

export interface LocalNodeConfigView {
    strategy: string
    region?: string | null
    zone?: string | null
    roles?: readonly string[] | null
    routingMode?: string | null
    consistencyMode?: string | null
}

/**
 * The reserved labels have their own controls (platform role, ingress). They are
 * hidden from the free-form editor so a label edit cannot fight them.
 */
const RESERVED_LABELS = new Set(['deployer.node.role', 'deployer.ingress'])

function editableLabels(labels: Record<string, string>): Record<string, string> {
    return Object.fromEntries(
        Object.entries(labels).filter(([key]) => !RESERVED_LABELS.has(key))
    )
}

function formatLabelLines(labels: Record<string, string>): string {
    return Object.entries(labels)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, value]) => `${key}=${value}`)
        .join('\n')
}

/** Parse the editor's `key=value` lines; `null` when a line cannot be read. */
function parseLabelLines(text: string): {
    labels: Record<string, string> | null
    error: string | null
} {
    const labels: Record<string, string> = {}
    const lines = text
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line !== '' && !line.startsWith('#'))

    for (const line of lines) {
        const at = line.indexOf('=')
        const key = at > 0 ? line.slice(0, at).trim() : ''
        const value = at > 0 ? line.slice(at + 1).trim() : ''
        if (key === '' || value === '') {
            return { labels: null, error: `"${line}" is not key=value` }
        }
        if (RESERVED_LABELS.has(key)) {
            return {
                labels: null,
                error: `"${key}" is reserved: use the role and ingress controls`,
            }
        }
        labels[key] = value
    }

    return { labels, error: null }
}

/**
 * A PATCH, not a replacement: changed/added keys carry their value, removed keys
 * carry `null`, untouched keys are absent. Sending the whole map would erase the
 * labels the engine owns (`deployer.node-id`, placement facts) on every edit.
 */
function labelPatch(
    current: Record<string, string>,
    next: Record<string, string>
): Record<string, string | null> {
    const patch: Record<string, string | null> = {}
    for (const [key, value] of Object.entries(next)) {
        if (current[key] !== value) patch[key] = value
    }
    for (const key of Object.keys(current)) {
        if (!(key in next)) patch[key] = null
    }
    return patch
}

function Row({
    label,
    hint,
    value,
}: {
    label: string
    hint?: string
    value: string
}) {
    return (
        <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-muted-foreground" title={hint}>
                {label}
            </span>
            <span className="font-medium">{value}</span>
        </div>
    )
}

function NodeLabelsCard({
    swarmNodeId,
    labels,
    canManage,
}: {
    swarmNodeId: string | null
    labels: Record<string, string>
    canManage: boolean
}) {
    const current = useMemo(() => editableLabels(labels), [labels])
    const initial = useMemo(() => formatLabelLines(current), [current])
    const [draft, setDraft] = useState(initial)
    const update = useUpdateClusterNode()

    // A sweep rewrites the labels: follow the engine unless the operator is mid-edit.
    useEffect(() => {
        setDraft(initial)
    }, [initial])

    const parsed = useMemo(() => parseLabelLines(draft), [draft])
    const patch = useMemo(
        () => (parsed.labels === null ? {} : labelPatch(current, parsed.labels)),
        [current, parsed.labels]
    )
    const changes = Object.keys(patch).length

    const save = () => {
        if (swarmNodeId === null || parsed.labels === null || changes === 0) {
            return
        }
        update.mutate(
            {
                params: { nodeId: swarmNodeId },
                body: { labels: patch },
            },
            {
                onSuccess: () => {
                    toast.success('Labels saved')
                },
                onError: (error) => {
                    toast.error('Could not save labels', {
                        description:
                            error instanceof Error ? error.message : undefined,
                    })
                },
            }
        )
    }

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2">
                    <Tag className="text-muted-foreground size-4" /> Labels
                </CardTitle>
                <CardDescription>
                    Placement constraints the scheduler reads, one{' '}
                    <code>key=value</code> per line (<code>zone=eu</code>,{' '}
                    <code>gpu=true</code>). Removing a line removes the label.
                </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
                {swarmNodeId === null ? (
                    <p className="text-muted-foreground text-sm">
                        This node has not registered with the Swarm yet. Labels
                        become editable after its first inventory sweep.
                    </p>
                ) : (
                    <>
                        <Textarea
                            aria-label="Node labels"
                            className="font-mono text-xs"
                            rows={4}
                            value={draft}
                            disabled={!canManage || update.isPending}
                            placeholder={'zone=eu\ngpu=true'}
                            onChange={(event) => {
                                setDraft(event.target.value)
                            }}
                        />
                        {parsed.error === null ? null : (
                            <p role="alert" className="text-destructive text-xs">
                                {parsed.error}
                            </p>
                        )}
                        {!canManage ? (
                            <p className="text-muted-foreground text-xs">
                                Read-only: editing node labels is a platform
                                administrator action.
                            </p>
                        ) : null}
                        <div className="flex flex-wrap items-center gap-3">
                            <Button
                                type="button"
                                size="sm"
                                disabled={
                                    !canManage ||
                                    parsed.error !== null ||
                                    changes === 0 ||
                                    update.isPending
                                }
                                onClick={save}
                            >
                                {update.isPending ? 'Saving…' : 'Save labels'}
                            </Button>
                            <span className="text-muted-foreground text-xs">
                                {!canManage
                                    ? 'Disabled: requires a platform administrator.'
                                    : changes === 0
                                      ? 'No changes'
                                      : `${String(changes)} label${changes === 1 ? '' : 's'} to change`}
                            </span>
                        </div>
                    </>
                )}
            </CardContent>
        </Card>
    )
}

export function NodeConfigTab({
    isLocal,
    config,
    swarmNodeId,
    labels,
    canManage,
}: {
    isLocal: boolean
    config: LocalNodeConfigView | null | undefined
    /** The Swarm node id label writes take; null until the first inventory sweep. */
    swarmNodeId: string | null
    labels: Record<string, string>
    /** Labels are a platform-admin write; the API enforces it too. */
    canManage: boolean
}) {
    return (
        <div className="space-y-5">
            <NodeLabelsCard
                swarmNodeId={swarmNodeId}
                labels={labels}
                canManage={canManage}
            />

            {isLocal && config ? (
                <Card>
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2">
                            <Network className="text-muted-foreground size-4" />{' '}
                            Local node configuration
                        </CardTitle>
                        <CardDescription>
                            Stored on this node. Every node keeps its own copy —
                            change it from the dashboard of the node that hosts
                            it.
                        </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-3 text-sm">
                        <Row label="Strategy" value={config.strategy} />
                        <Row label="Region" value={config.region ?? '—'} />
                        <Row label="Zone" value={config.zone ?? '—'} />
                        <Row
                            label="Roles"
                            value={
                                config.roles?.length
                                    ? config.roles.join(', ')
                                    : '—'
                            }
                        />
                        <Row
                            label="Routing mode"
                            hint="How the mesh picks a path between nodes."
                            value={config.routingMode ?? '—'}
                        />
                        <Row
                            label="Consistency mode"
                            hint="What this node does when the mesh is partitioned."
                            value={config.consistencyMode ?? '—'}
                        />
                    </CardContent>
                </Card>
            ) : (
                <EmptyState
                    icon={Network}
                    title={
                        isLocal
                            ? 'Configuration not loaded'
                            : 'Configuration lives on the node itself'
                    }
                    description={
                        isLocal
                            ? 'The node configuration could not be read. Reload the page to retry.'
                            : 'A remote node keeps its own configuration. Open that node’s dashboard to read or change it.'
                    }
                />
            )}

            <Card className="border-dashed">
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        <TerminalSquare className="text-muted-foreground size-4" />{' '}
                        Working with a node
                    </CardTitle>
                </CardHeader>
                <CardContent className="text-muted-foreground space-y-2 text-sm">
                    <p>
                        Deployments run on the node that owns the service
                        allocation; the Deployments tab filters by this node.
                    </p>
                    <p>
                        The Docker section always operates the node serving this
                        dashboard. To manage another node’s containers, open
                        that node’s dashboard.
                    </p>
                    <p>
                        Allocations and capacity are set on this node&apos;s
                        Capacity tab.
                    </p>
                </CardContent>
            </Card>
        </div>
    )
}
