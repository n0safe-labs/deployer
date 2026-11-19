'use client'

import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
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

import { FormField } from '@/components/forms/form-field'
import { useDirtyGuard } from '@/components/forms/use-dirty-guard'
import { useUpdateClusterNode } from '@/domains/cluster/hooks'
import { cn } from '@/lib/utils'

import { NodeActionsMenu } from '../../_components/node-actions-menu'
import {
    NodeLifecycleDialog,
    type PendingNodeAction,
} from '../../_components/node-lifecycle-dialog'

import type { NodeRow } from '../../_utils/node-row'
import type { LocalNodeConfigView, NodeDetail } from '../_models/node-facts'

/**
 * The two labels the engine owns through their own controls. They are shown
 * read-only beside those controls and rejected by the free-form editor, so a
 * text edit cannot fight the role/ingress write.
 */
const RESERVED_LABELS = new Set(['deployer.node.role', 'deployer.ingress'])

const PLATFORM_ROLES = ['both', 'control', 'worker'] as const
type PlatformRole = (typeof PLATFORM_ROLES)[number]

function isPlatformRole(value: string): value is PlatformRole {
    return PLATFORM_ROLES.some((role) => role === value)
}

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

/** Parse the editor's `key=value` lines; `null` labels when a line cannot be read. */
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
                error: `"${key}" is set by the role and ingress controls in this section`,
            }
        }
        labels[key] = value
    }

    return { labels, error: null }
}

/**
 * A PATCH, not a replacement: changed/added keys carry their value, removed keys
 * carry `null`, untouched keys are absent. Sending the whole map would erase the
 * labels the engine owns on every edit.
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

function Fact({ label, value }: { label: string; value: string }) {
    return (
        <div className="flex flex-wrap items-baseline justify-between gap-2">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="font-medium">{value}</dd>
        </div>
    )
}

/**
 * Node settings — the node's own identity as the engine sees it. Labels write
 * as a PATCH; the reserved keys sit next to the controls that own them; the
 * lifecycle actions (drain, pause, promote, remove) are last because they are
 * the only destructive writes on this route.
 */
export function NodeSettingsTab({
    node,
    rows,
    allocationsKnown,
    localConfig,
    isLocal,
    canOperate,
}: {
    node: NodeDetail
    /** Every registered node, for the drain destination and the quorum count. */
    rows: readonly NodeRow[]
    /** False when the fleet allocation read failed: no destination can be claimed. */
    allocationsKnown: boolean
    localConfig: LocalNodeConfigView | null | undefined
    isLocal: boolean
    canOperate: boolean
}) {
    const current = useMemo(() => editableLabels(node.labels), [node.labels])
    const initial = useMemo(
        () => ({
            text: formatLabelLines(current),
            role: node.platformRole,
            ingress: node.isIngress,
        }),
        [current, node.platformRole, node.isIngress]
    )
    const [draft, setDraft] = useState(initial)
    const [pendingAction, setPendingAction] = useState<PendingNodeAction | null>(
        null
    )
    const update = useUpdateClusterNode()
    useDirtyGuard(initial, draft)

    const lifecycleNode =
        rows.find((row) => row.swarmNodeId === node.swarmNodeId)?.lifecycle ??
        null
    const allLifecycleNodes = useMemo(
        () =>
            rows.flatMap((row) => (row.lifecycle === null ? [] : [row.lifecycle])),
        [rows]
    )

    // No effect resets the draft: a successful save becomes the new baseline on
    // refetch, so the dirty count falls back to zero by itself. A concurrent
    // engine rewrite stays visible as an unsaved change instead of silently
    // overwriting what the operator typed.
    const parsed = useMemo(() => parseLabelLines(draft.text), [draft.text])
    const patch = useMemo(
        () => (parsed.labels === null ? {} : labelPatch(current, parsed.labels)),
        [current, parsed.labels]
    )
    const labelChanges = Object.keys(patch).length
    const changed =
        labelChanges > 0 ||
        draft.role !== initial.role ||
        draft.ingress !== initial.ingress
    const editable = canOperate && node.swarmNodeId !== null

    const save = () => {
        if (node.swarmNodeId === null || parsed.labels === null || !changed) {
            return
        }
        update.mutate(
            {
                params: { nodeId: node.swarmNodeId },
                // Idempotent PATCH: the scalars are cheap to resend, and
                // `labels: {}` means "change nothing" by contract.
                body: {
                    platformRole: draft.role,
                    ingress: draft.ingress,
                    labels: patch,
                },
            },
            {
                onSuccess: () => {
                    toast.success('Node settings saved')
                },
                onError: (error) => {
                    toast.error('Could not save the node settings', {
                        description:
                            error instanceof Error ? error.message : undefined,
                    })
                },
            }
        )
    }

    return (
        <div className="space-y-8">
            <section className="space-y-4">
                <h2 className="text-sm font-medium">Labels and role</h2>
                {node.swarmNodeId === null ? (
                    <p className="text-muted-foreground text-sm">
                        This node has not registered with Swarm yet. Labels and
                        role become editable after its first inventory sweep.
                    </p>
                ) : (
                    <form
                        className="space-y-4"
                        onSubmit={(event) => {
                            event.preventDefault()
                            save()
                        }}
                    >
                        <div className="flex flex-wrap gap-2">
                            <Badge variant="outline" className="gap-1 font-normal">
                                <span className="text-muted-foreground">
                                    deployer.node.role
                                </span>
                                <span className="font-mono">
                                    {node.labels['deployer.node.role'] ??
                                        node.platformRole}
                                </span>
                            </Badge>
                            <Badge variant="outline" className="gap-1 font-normal">
                                <span className="text-muted-foreground">
                                    deployer.ingress
                                </span>
                                <span className="font-mono">
                                    {String(
                                        node.labels['deployer.ingress'] ??
                                            node.isIngress
                                    )}
                                </span>
                            </Badge>
                        </div>

                        <div className="grid gap-4 sm:grid-cols-2">
                            <FormField
                                label="Platform role"
                                hint="Control-plane nodes run the mesh API; workers only run workloads."
                                disabled={!editable}
                            >
                                <Select
                                    value={draft.role}
                                    disabled={!editable}
                                    onValueChange={(value) => {
                                        if (!isPlatformRole(value)) return
                                        setDraft((currentDraft) => ({
                                            ...currentDraft,
                                            role: value,
                                        }))
                                    }}
                                >
                                    <SelectTrigger>
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {PLATFORM_ROLES.map((role) => (
                                            <SelectItem key={role} value={role}>
                                                {role}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </FormField>
                            <FormField
                                label="Ingress"
                                hint="Ingress nodes accept published service ports."
                                disabled={!editable}
                            >
                                <Switch
                                    checked={draft.ingress}
                                    disabled={!editable}
                                    onCheckedChange={(checked) => {
                                        setDraft((currentDraft) => ({
                                            ...currentDraft,
                                            ingress: checked,
                                        }))
                                    }}
                                />
                            </FormField>
                        </div>

                        <FormField
                            label="Scheduling labels"
                            hint="Placement constraints, one key=value per line (zone=eu, gpu=true). Removing a line removes the label."
                            error={parsed.error}
                            disabled={!editable}
                        >
                            <Textarea
                                className="font-mono text-xs"
                                rows={4}
                                value={draft.text}
                                disabled={!editable || update.isPending}
                                placeholder={'zone=eu\ngpu=true'}
                                onChange={(event) => {
                                    setDraft((currentDraft) => ({
                                        ...currentDraft,
                                        text: event.target.value,
                                    }))
                                }}
                            />
                        </FormField>

                        <div className="flex flex-wrap items-center gap-3">
                            <Button
                                type="submit"
                                size="sm"
                                disabled={
                                    !editable ||
                                    parsed.error !== null ||
                                    !changed ||
                                    update.isPending
                                }
                            >
                                {update.isPending ? 'Saving…' : 'Save settings'}
                            </Button>
                            <span
                                className={cn(
                                    'text-muted-foreground text-xs',
                                    !canOperate && 'text-status-pending'
                                )}
                            >
                                {!canOperate
                                    ? 'Read-only: this needs the node:operate capability.'
                                    : changed
                                      ? 'Unsaved changes'
                                      : 'No changes'}
                            </span>
                        </div>
                    </form>
                )}
            </section>

            <section className="space-y-3">
                <h2 className="text-sm font-medium">Local configuration</h2>
                {isLocal && localConfig ? (
                    <dl className="space-y-2 text-sm">
                        <Fact label="Strategy" value={localConfig.strategy} />
                        <Fact
                            label="Region"
                            value={localConfig.region ?? '—'}
                        />
                        <Fact label="Zone" value={localConfig.zone ?? '—'} />
                        <Fact
                            label="Roles"
                            value={localConfig.roles?.length ? localConfig.roles.join(', ') : '—'}
                        />
                        <Fact
                            label="Routing mode"
                            value={localConfig.routingMode ?? '—'}
                        />
                        <Fact
                            label="Consistency mode"
                            value={localConfig.consistencyMode ?? '—'}
                        />
                    </dl>
                ) : (
                    <p className="text-muted-foreground text-sm">
                        {isLocal
                            ? 'The node configuration could not be read. Reload the page to retry.'
                            : 'A remote node keeps its own configuration; read it from that node’s dashboard.'}
                    </p>
                )}
            </section>

            <section className="space-y-3">
                <h2 className="text-sm font-medium">Lifecycle</h2>
                {lifecycleNode === null ? (
                    <p className="text-muted-foreground text-sm">
                        Drain, pause, promote and removal need a Swarm inventory
                        entry, which this node does not have yet.
                    </p>
                ) : canOperate ? (
                    <div className="flex flex-wrap items-center gap-3">
                        <NodeActionsMenu
                            node={lifecycleNode}
                            disabled={update.isPending}
                            onAction={(target, action) => {
                                setPendingAction({ node: target, action })
                            }}
                        />
                        <span className="text-muted-foreground text-xs">
                            Drain moves running tasks off; pause stops new ones;
                            removal takes the node out of the cluster.
                        </span>
                    </div>
                ) : (
                    <p className="text-muted-foreground text-sm">
                        Draining, pausing, promoting or removing a node needs the
                        node:operate capability.
                    </p>
                )}
                <NodeLifecycleDialog
                    pending={pendingAction}
                    allNodes={allLifecycleNodes}
                    rows={rows}
                    allocationsKnown={allocationsKnown}
                    onClose={() => {
                        setPendingAction(null)
                    }}
                />
            </section>
        </div>
    )
}
