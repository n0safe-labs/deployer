'use client'

import { useState } from 'react'

import type { FleetNode } from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    Cluster,
    ConfirmDialog,
    DataTable,
    Duration,
    EmptyState,
    Field,
    InlineAlert,
    KeyValueList,
    Num,
    Panel,
    ReadError,
    Select,
    SkeletonRows,
    StatusMark,
    Switch,
    Time,
    type KeyValueItem,
} from '@deployer/ui/dashboard'

import {
    EVACUATION_ACTION_STATUS,
    EVACUATION_NODE_HEALTH,
    EVACUATION_SUMMARY_ITEMS,
    evacuationNodeOptions,
    evacuationReason,
} from '@/domains/fleet/models/evacuation-model'
import {
    useNodeEvacuation,
    useTriggerNodeEvacuation,
} from '@/domains/fleet/hooks'

/**
 * FEAT-036 — what the fleet reconciler does when a node stays unhealthy or unreachable.
 *
 * The panel is a read of the reconciler's own configuration and its last recorded sweep, plus one
 * manual trigger. Automatic sweeps and manual sweeps use the same policy: the manual action only
 * bypasses the schedule, never the grace period or the per-service safety decisions.
 */
export function NodeEvacuationPanel({
    nodes,
}: {
    nodes: readonly FleetNode[]
}) {
    const query = useNodeEvacuation()
    const trigger = useTriggerNodeEvacuation()
    const [confirming, setConfirming] = useState(false)
    const [dryRun, setDryRun] = useState(false)
    const [nodeId, setNodeId] = useState('all')

    const data = query.data
    const config = data?.config
    const sweep = data?.lastSweep ?? null
    const options = evacuationNodeOptions(nodes)
    const selectedNode =
        nodeId === 'all'
            ? null
            : (options.find((option) => option.value === nodeId) ?? null)
    const effectiveDryRun = (config?.dryRun ?? false) || dryRun

    const configItems: KeyValueItem[] =
        config === undefined
            ? []
            : [
                  {
                      label: 'Automatic sweeps',
                      value: (
                          <StatusMark
                              tone={config.enabled ? 'live' : 'idle'}
                              word={config.enabled ? 'Enabled' : 'Disabled'}
                          />
                      ),
                  },
                  {
                      label: 'Mode',
                      value: (
                          <StatusMark
                              tone="idle"
                              word={config.dryRun ? 'Dry run' : 'Live'}
                          />
                      ),
                  },
                  {
                      label: 'Grace period',
                      value: <Duration ms={config.gracePeriodMs} />,
                  },
                  {
                      label: 'Cooldown per service',
                      value: <Duration ms={config.cooldownMs} />,
                  },
                  {
                      label: 'Max services per sweep',
                      value: <Num value={config.maxServicesPerSweep} />,
                  },
                  {
                      label: 'Verification timeout',
                      value: <Duration ms={config.verificationTimeoutMs} />,
                  },
                  {
                      label: 'Sweep interval',
                      value: <Duration ms={config.sweepIntervalMs} />,
                  },
              ]

    const nodeNames = new Map(
        (sweep?.nodes ?? []).map((node) => [
            node.nodeId,
            node.hostname === '' ? node.nodeId : node.hostname,
        ])
    )

    return (
        <Panel
            title="Node evacuation"
            description="When a node stays unhealthy past its grace period, stateless workloads can be force-updated onto healthy nodes."
            meta={
                config === undefined ? undefined : (
                    <StatusMark
                        tone={config.enabled ? 'live' : 'idle'}
                        word={config.enabled ? 'Automatic' : 'Off'}
                    />
                )
            }
            actions={
                <Button
                    variant="secondary"
                    disabled={query.isPending}
                    onClick={() => {
                        setConfirming(true)
                    }}
                >
                    Run sweep
                </Button>
            }
            padded
        >
            {query.isError && data === undefined ? (
                <ReadError
                    what="the evacuation reconciler"
                    onRetry={() => void query.refetch()}
                />
            ) : query.isPending && data === undefined ? (
                <SkeletonRows rows={5} />
            ) : data === undefined ? null : (
                <div className="space-y-4">
                    {query.isError ? (
                        <InlineAlert
                            tone="warn"
                            title="The evacuation status could not be refreshed"
                            action={
                                <Button
                                    variant="secondary"
                                    size="sm"
                                    onClick={() => void query.refetch()}
                                >
                                    Try again
                                </Button>
                            }
                        >
                            Showing the last successful read.
                        </InlineAlert>
                    ) : null}

                    {config?.enabled === false ? (
                        <InlineAlert
                            tone="info"
                            title="Automatic sweeps are off"
                        >
                            A manual sweep still runs the same checks and
                            applies the same grace period and safety decisions.
                        </InlineAlert>
                    ) : null}

                    {config?.dryRun === true ? (
                        <InlineAlert tone="info" title="Dry runs are on">
                            Every sweep records what it would move and changes
                            nothing until the reconciler's dry-run mode is
                            turned off.
                        </InlineAlert>
                    ) : null}

                    <KeyValueList items={configItems} />

                    <div className="border-border border-t pt-4">
                        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                            <h3 className="font-display text-xl leading-[26px] font-semibold">
                                Last sweep
                            </h3>
                            {sweep === null ? null : (
                                <span className="text-muted-foreground flex flex-wrap items-center gap-2 text-sm">
                                    {sweep.trigger === 'manual' ? (
                                        <Badge>Manual</Badge>
                                    ) : (
                                        <Badge>Automatic</Badge>
                                    )}
                                    {sweep.dryRun ? (
                                        <Badge>Dry run</Badge>
                                    ) : null}
                                    <Time value={sweep.startedAt} />
                                </span>
                            )}
                        </div>

                        {sweep === null ? (
                            <p className="text-muted-foreground">
                                No sweep has been recorded yet. The reconciler
                                records its first pass after it starts, or when
                                you run one.
                            </p>
                        ) : (
                            <div className="space-y-4">
                                <Cluster gap={3}>
                                    {EVACUATION_SUMMARY_ITEMS.map((item) => (
                                        <span
                                            key={item.key}
                                            className="flex items-center gap-1.5"
                                        >
                                            <StatusMark
                                                tone={item.tone}
                                                word={item.label}
                                            />
                                            <Num
                                                value={sweep.summary[item.key]}
                                            />
                                        </span>
                                    ))}
                                </Cluster>

                                {sweep.skippedReason === null ? null : (
                                    <InlineAlert
                                        tone="warn"
                                        title="The last sweep did not act"
                                    >
                                        {evacuationReason(
                                            sweep.skippedReason
                                        ) ?? sweep.skippedReason}
                                    </InlineAlert>
                                )}

                                <DataTable
                                    caption="Nodes examined by the last evacuation sweep"
                                    rows={sweep.nodes}
                                    getRowId={(node) => node.nodeId}
                                    minWidth={760}
                                    columns={[
                                        {
                                            id: 'node',
                                            header: 'Node',
                                            primary: true,
                                            cell: (node) => (
                                                <span className="flex flex-col">
                                                    <span>
                                                        {node.hostname === ''
                                                            ? node.nodeId
                                                            : node.hostname}
                                                    </span>
                                                    <span className="text-muted-foreground font-mono text-xs">
                                                        {node.nodeId}
                                                    </span>
                                                </span>
                                            ),
                                        },
                                        {
                                            id: 'health',
                                            header: 'Health',
                                            cell: (node) => (
                                                <StatusMark
                                                    {...EVACUATION_NODE_HEALTH[
                                                        node.health
                                                    ]}
                                                />
                                            ),
                                        },
                                        {
                                            id: 'unhealthyFor',
                                            header: 'Unhealthy for',
                                            align: 'end',
                                            hideBelow: 'sm',
                                            cell: (node) =>
                                                node.unhealthyForMs === null ? (
                                                    <span className="text-muted-foreground">
                                                        —
                                                    </span>
                                                ) : (
                                                    <Duration
                                                        ms={node.unhealthyForMs}
                                                    />
                                                ),
                                        },
                                        {
                                            id: 'eligible',
                                            header: 'Eligible',
                                            cell: (node) => (
                                                <StatusMark
                                                    tone={
                                                        node.eligible
                                                            ? 'live'
                                                            : 'idle'
                                                    }
                                                    word={
                                                        node.eligible
                                                            ? 'Eligible'
                                                            : 'Not eligible'
                                                    }
                                                />
                                            ),
                                        },
                                        {
                                            id: 'reason',
                                            header: 'Reason',
                                            hideBelow: 'md',
                                            cell: (node) => (
                                                <span className="text-sm">
                                                    {node.reason === null ||
                                                    node.reason ===
                                                        node.health ? (
                                                        <span className="text-muted-foreground">
                                                            —
                                                        </span>
                                                    ) : (
                                                        (evacuationReason(
                                                            node.reason
                                                        ) ?? '—')
                                                    )}
                                                </span>
                                            ),
                                        },
                                    ]}
                                    empty={
                                        <EmptyState
                                            title="No node was examined"
                                            hint="A sweep on a swarm manager records every node it saw."
                                        />
                                    }
                                />

                                <DataTable
                                    caption="Services considered by the last evacuation sweep"
                                    rows={sweep.actions}
                                    getRowId={(action) =>
                                        `${action.serviceId}:${action.nodeId}`
                                    }
                                    minWidth={980}
                                    columns={[
                                        {
                                            id: 'service',
                                            header: 'Service',
                                            primary: true,
                                            cell: (action) => (
                                                <span className="flex flex-col">
                                                    <span>
                                                        {action.serviceName ===
                                                        ''
                                                            ? action.serviceId
                                                            : action.serviceName}
                                                    </span>
                                                    {action.serviceName ===
                                                    '' ? null : (
                                                        <span className="text-muted-foreground font-mono text-xs">
                                                            {action.serviceId}
                                                        </span>
                                                    )}
                                                </span>
                                            ),
                                        },
                                        {
                                            id: 'node',
                                            header: 'Node',
                                            cell: (action) =>
                                                nodeNames.get(action.nodeId) ??
                                                action.nodeId,
                                        },
                                        {
                                            id: 'status',
                                            header: 'Status',
                                            cell: (action) => (
                                                <StatusMark
                                                    {...EVACUATION_ACTION_STATUS[
                                                        action.status
                                                    ]}
                                                />
                                            ),
                                        },
                                        {
                                            id: 'reason',
                                            header: 'Reason',
                                            cell: (action) => (
                                                <span className="flex flex-col">
                                                    <span>
                                                        {evacuationReason(
                                                            action.reason
                                                        ) ?? '—'}
                                                    </span>
                                                    {action.detail ===
                                                    null ? null : (
                                                        <span className="text-muted-foreground text-xs">
                                                            {action.detail}
                                                        </span>
                                                    )}
                                                </span>
                                            ),
                                        },
                                        {
                                            id: 'tasks',
                                            header: 'Tasks on node',
                                            align: 'end',
                                            hideBelow: 'md',
                                            cell: (action) => (
                                                <Num
                                                    value={action.tasksOnNode}
                                                />
                                            ),
                                        },
                                        {
                                            id: 'replacement',
                                            header: 'Replacements',
                                            align: 'end',
                                            hideBelow: 'md',
                                            cell: (action) => (
                                                <span
                                                    title={`${String(action.runningElsewhere)} running elsewhere; ${String(action.replacementTarget)} needed`}
                                                >
                                                    <Num
                                                        value={
                                                            action.runningElsewhere
                                                        }
                                                    />
                                                    {' / '}
                                                    <Num
                                                        value={
                                                            action.replacementTarget
                                                        }
                                                    />
                                                </span>
                                            ),
                                        },
                                        {
                                            id: 'action',
                                            header: 'Action',
                                            hideBelow: 'lg',
                                            cell: (action) =>
                                                action.action ===
                                                'force-update' ? (
                                                    <span>
                                                        Force update
                                                        {action.forceUpdate ===
                                                        null
                                                            ? ''
                                                            : ` #${String(action.forceUpdate)}`}
                                                    </span>
                                                ) : (
                                                    <span className="text-muted-foreground">
                                                        None
                                                    </span>
                                                ),
                                        },
                                        {
                                            id: 'started',
                                            header: 'Started',
                                            hideBelow: 'lg',
                                            cell: (action) => (
                                                <Time
                                                    value={action.startedAt}
                                                />
                                            ),
                                        },
                                    ]}
                                    empty={
                                        <EmptyState
                                            title="No service needed action"
                                            hint="Only services the reconciler had to move or block appear here."
                                        />
                                    }
                                />
                            </div>
                        )}
                    </div>
                </div>
            )}

            <ConfirmDialog
                open={confirming}
                onOpenChange={(open) => {
                    setConfirming(open)
                    if (!open) setDryRun(false)
                }}
                title={
                    selectedNode === null
                        ? 'Run an evacuation sweep now?'
                        : `Run an evacuation sweep for ${selectedNode.label}?`
                }
                consequence={
                    effectiveDryRun
                        ? 'This pass records what it would move and changes nothing. Stateful, pinned and platform services are reported, never moved.'
                        : 'This pass may force-update stateless services off an unhealthy node after its grace period. Stateful, pinned and platform services are reported, never moved.'
                }
                confirmLabel={effectiveDryRun ? 'Run dry run' : 'Run sweep'}
                destructive={!effectiveDryRun}
                pending={trigger.pending}
                onConfirm={() =>
                    trigger.mutateAsync({
                        ...(nodeId === 'all' ? {} : { nodeId }),
                        ...(dryRun ? { dryRun: true } : {}),
                    })
                }
            >
                <Field
                    label="Limit to node"
                    hint="Only swarm members can be a manual target. Every unhealthy node is the default."
                >
                    <Select
                        value={nodeId}
                        onValueChange={setNodeId}
                        options={[
                            {
                                value: 'all',
                                label: 'Every unhealthy node',
                            },
                            ...options,
                        ]}
                    />
                </Field>
                <Switch
                    checked={effectiveDryRun}
                    disabled={config?.dryRun === true}
                    onCheckedChange={setDryRun}
                    label="Dry run"
                    description={
                        config?.dryRun === true
                            ? 'The reconciler is set to dry run, so this pass changes nothing.'
                            : 'Plan the moves and record them without changing a service.'
                    }
                />
            </ConfirmDialog>
        </Panel>
    )
}
