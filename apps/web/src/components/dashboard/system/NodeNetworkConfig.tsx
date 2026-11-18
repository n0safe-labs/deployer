'use client'

import { Siren, Globe, Network, Save, Server } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import z from 'zod/v4'

import {
    Alert,
    AlertDescription,
    AlertTitle,
} from '@n0safe-labs/ui/components/shadcn/alert'
import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Label } from '@n0safe-labs/ui/components/shadcn/label'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'

import { useFleetServers } from '@/domains/fleet/hooks'
import { useMeshSseState } from '@/domains/mesh/hooks'
import { formatNumber } from '@/lib/format'
import {
    useNodeNetworkConfig,
    useListNodeNetworkConfigs,
    useUpdateNodeNetworkConfig,
    useCheckDomainGate,
    usePublicAccessPointLive,
} from '@/domains/reachability/hooks'
import { isDefinedORPCError, getErrorMessage } from '@/lib/orpc/typed-errors'

const addressSchema = z.object({ publicAddress: z.string().optional() })

/**
 * A node's OWN network config.
 *
 * No tunnel field: the tunnel belongs to the STACK (one tunnel serves every
 * node), configured in Network → Ingress & edge. This card answers only "what is this
 * node's address, and is it reachable?"
 */
interface NodeNetworkView {
    nodeId: string
    publicAddress: string | null
    addressKind: 'ip' | 'hostname' | null
    updatedAt: string
}

export function NodeNetworkConfig() {
    const {
        data: allConfigsData,
        error: listError,
        refetch: refetchList,
    } = useListNodeNetworkConfigs()
    const { data: fleetData } = useFleetServers()
    const { state: meshState } = useMeshSseState()
    const { data: gate } = useCheckDomainGate()

    const currentNodeId =
        meshState?.nodes.find((node) => node.local)?.nodeId ?? ''
    const allConfigs = useMemo<NodeNetworkView[]>(
        () => allConfigsData?.configs ?? [],
        [allConfigsData]
    )

    // Node options: every cluster node (from the fleet) ∪ configured nodes.
    const nodeOptions = useMemo(() => {
        const map = new Map<string, string>()
        for (const s of fleetData?.items ?? []) {
            if (s.nodeId) map.set(s.nodeId, s.displayName ?? s.nodeId)
        }
        for (const c of allConfigs) {
            if (!map.has(c.nodeId)) map.set(c.nodeId, c.nodeId)
        }
        return [...map.entries()].map(([nodeId, label]) => ({ nodeId, label }))
    }, [fleetData, allConfigs])

    // Follows this node until the operator picks another one.
    const [chosenNodeId, setSelectedNodeId] = useState<string | null>(null)
    const selectedNodeId = chosenNodeId ?? currentNodeId

    const {
        data: nodeConfigData,
        error: nodeError,
        refetch: refetchNode,
    } = useNodeNetworkConfig(selectedNodeId || undefined)
    const config: NodeNetworkView | undefined = nodeConfigData
    const updateConfig = useUpdateNodeNetworkConfig()

    // An edit is kept per node; with none, the input shows the saved address.
    const [edit, setEdit] = useState<{ nodeId: string; value: string } | null>(
        null
    )
    const addressInput =
        edit?.nodeId === selectedNodeId
            ? edit.value
            : (config?.publicAddress ?? '')
    const setAddressInput = (value: string) => {
        setEdit({ nodeId: selectedNodeId, value })
    }

    // LIVE public access point (SSE) — always the latest for the current node.
    const accessPoint = usePublicAccessPointLive()
    const live = accessPoint.state

    const saveAddress = async () => {
        const parsed = addressSchema.safeParse({ publicAddress: addressInput })
        if (!parsed.success) return
        const trimmed = parsed.data.publicAddress?.trim()
        const value = trimmed === undefined || trimmed === '' ? null : trimmed
        try {
            if (value)
                toast.info('Verifying reachability…', {
                    description: `Probing ${value} on this node's health and mesh endpoints.`,
                })
            await updateConfig.mutateAsync({
                nodeId: selectedNodeId,
                publicAddress: value,
            })
            toast.success(
                value ? 'Address verified and saved' : 'Address cleared'
            )
        } catch (err) {
            toast.error(value ? 'Address not accepted' : 'Failed to save', {
                description: isDefinedORPCError(err)
                    ? getErrorMessage(err, 'Unknown error')
                    : 'Unknown error',
            })
        }
    }

    const gateInfo = gate

    const selectedLabel =
        nodeOptions.find((n) => n.nodeId === selectedNodeId)?.label ??
        selectedNodeId

    return (
        <Card>
            <CardHeader>
                <div className="flex items-center gap-2">
                    <Globe aria-hidden className="text-primary size-5" />
                    <CardTitle>Node Network &amp; Reachability</CardTitle>
                </div>
                <CardDescription>
                    Per-node globally reachable address. Each node keeps its own
                    config in the global DB. It is what an inbound edge (Direct)
                    points the public domain at; a tunnel edge needs none. How
                    the internet reaches the stack is a STACK setting — see{' '}
                    <span className="font-medium">
                        Network → Ingress &amp; edge
                    </span>
                    .
                </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
                {listError || nodeError ? (
                    <Alert variant="destructive">
                        <Siren aria-hidden className="size-4" />
                        <AlertTitle>
                            Could not load this node&apos;s network config
                        </AlertTitle>
                        <AlertDescription className="space-y-3">
                            <p>
                                The saved address below may be missing or out of
                                date. The API did not return it.
                            </p>
                            <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                    void refetchList()
                                    void refetchNode()
                                }}
                            >
                                Retry
                            </Button>
                        </AlertDescription>
                    </Alert>
                ) : null}

                {/* Node selector */}
                <div className="space-y-1.5">
                    <Label className="text-sm font-medium">Node</Label>
                    <Select
                        value={selectedNodeId}
                        onValueChange={setSelectedNodeId}
                    >
                        <SelectTrigger className="w-full sm:max-w-sm">
                            <SelectValue placeholder="Select a node" />
                        </SelectTrigger>
                        <SelectContent>
                            {nodeOptions.length === 0 && (
                                <SelectItem value="__none__" disabled>
                                    No nodes found
                                </SelectItem>
                            )}
                            {nodeOptions.map((n) => (
                                <SelectItem key={n.nodeId} value={n.nodeId}>
                                    <span className="flex items-center gap-2">
                                        <Server aria-hidden className="size-4" />
                                        {n.label}
                                        {n.nodeId === currentNodeId && (
                                            <Badge
                                                variant="secondary"
                                                className="ml-1"
                                            >
                                                this node
                                            </Badge>
                                        )}
                                    </span>
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>

                {/* LIVE public access point status (SSE — always the latest) */}
                <div className="border-border bg-muted/20 flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4">
                    <div className="flex items-center gap-3">
                        <Network aria-hidden className="text-primary size-5" />
                        <div>
                            <p className="text-sm font-medium">
                                Public access point — {selectedLabel}
                            </p>
                            <p className="text-muted-foreground text-xs">
                                {live
                                    ? live.configured
                                        ? `${live.kind === 'tunnel' ? 'Tunnel' : live.kind === 'ip' ? 'IP' : 'Hostname'}: ${live.publicUrl ?? live.address ?? '—'}`
                                        : 'Not configured — set an address below or enable a tunnel'
                                    : 'Waiting for status…'}
                            </p>
                        </div>
                    </div>
                    <div className="flex items-center gap-2">
                        {live?.reachable === true && (
                            <Badge variant="default" className="gap-1.5">
                                <Globe aria-hidden className="size-4" /> Reachable
                                {live.latencyMs != null
                                    ? ` · ${formatNumber(live.latencyMs)} ms`
                                    : ''}
                            </Badge>
                        )}
                        {live?.reachable === false && (
                            <Badge variant="destructive" className="gap-1.5">
                                <Siren aria-hidden className="size-4" /> Unreachable
                            </Badge>
                        )}
                        {live?.reachable === null && (
                            <Badge variant="secondary">Checking…</Badge>
                        )}
                        {live?.error && (
                            <span
                                className="text-destructive max-w-56 truncate text-xs"
                                title={live.error}
                            >
                                {live.error}
                            </span>
                        )}
                    </div>
                </div>

                {/* Domain gate status */}
                {gateInfo && (
                    <div>
                        {gateInfo.allowed ? (
                            <Badge variant="default" className="gap-1.5">
                                <Globe aria-hidden className="size-4" /> Domain creation
                                allowed
                            </Badge>
                        ) : (
                            <Alert variant="destructive">
                                <Siren aria-hidden className="size-4" />
                                <AlertTitle>Domains blocked</AlertTitle>
                                <AlertDescription>
                                    {gateInfo.reason ??
                                        'Configure a public address or enable an active tunnel.'}
                                </AlertDescription>
                            </Alert>
                        )}
                    </div>
                )}

                {/* The node's reachable address. */}
                <div className="space-y-3">
                    <div className="flex items-center justify-between">
                        <div>
                            <Label className="text-base font-medium">
                                Public IP or Hostname
                            </Label>
                            <p className="text-muted-foreground mt-1 text-xs">
                                The globally reachable address DNS records
                                should point to for this node. Enter an IP (e.g.{' '}
                                <code className="font-mono">203.0.113.10</code>)
                                or a hostname (e.g.{' '}
                                <code className="font-mono">
                                    node.example.com
                                </code>
                                ). Hostnames are used to create CNAME records;
                                IPs create A/AAAA records.
                            </p>
                        </div>
                        {config?.publicAddress && (
                            <Badge variant="secondary">
                                {config.publicAddress}
                            </Badge>
                        )}
                    </div>
                    <div className="flex gap-2">
                        <Input
                            className="flex-1 font-mono"
                            placeholder="203.0.113.10 or node.example.com"
                            value={addressInput}
                            onChange={(e) => {
                                setAddressInput(e.target.value)
                            }}
                        />
                        <Button
                            size="sm"
                            onClick={() => void saveAddress()}
                            disabled={updateConfig.isPending}
                        >
                            <Save aria-hidden className="mr-1 size-4" />{' '}
                            {updateConfig.isPending ? 'Saving…' : 'Save'}
                        </Button>
                    </div>
                    <p className="text-muted-foreground text-xs">
                        Saved addresses are verified server-side against this
                        node&apos;s <code className="font-mono">/health</code>{' '}
                        and <code className="font-mono">/mesh/ping</code>{' '}
                        endpoints before being accepted — DNS must be pointing
                        at this node.
                    </p>
                </div>
            </CardContent>
        </Card>
    )
}
