import { ChevronDown, ChevronRight } from 'lucide-react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'

import type { LayerRisk } from '../../image-detail-modal/scan-model'

interface LayerItem {
    id: string
    instruction: string
    size: string
    createdAt: string
}

type LayerStatus = 'clean' | 'unconfirmed' | 'findings' | 'pending'

const STATUS_LABEL: Record<LayerStatus, string> = {
    clean: 'no findings',
    unconfirmed: 'unconfirmed',
    findings: 'has findings',
    pending: 'not scanned yet',
}

const STATUS_VARIANT: Record<
    LayerStatus,
    'default' | 'secondary' | 'destructive' | 'outline'
> = {
    clean: 'default',
    unconfirmed: 'secondary',
    findings: 'destructive',
    pending: 'outline',
}

interface DockerContainerLayersTabProps {
    containerLayers: LayerItem[]
    expandedLayerId: string | null
    onToggleLayer: (layerId: string) => void
    /** Scan findings mapped onto layers by the digest the scanners reported. */
    layerRiskById: ReadonlyMap<string, LayerRisk>
    hasCompletedScan: boolean
    unmappedVulnerabilityCount: number
}

export function DockerContainerLayersTab({
    containerLayers,
    expandedLayerId,
    onToggleLayer,
    layerRiskById,
    hasCompletedScan,
    unmappedVulnerabilityCount,
}: DockerContainerLayersTabProps) {
    const statusOf = (layerId: string): LayerStatus => {
        if (!hasCompletedScan) return 'pending'
        if ((layerRiskById.get(layerId)?.findings.length ?? 0) > 0)
            return 'findings'
        return unmappedVulnerabilityCount > 0 ? 'unconfirmed' : 'clean'
    }

    return (
        <div className="flex min-h-0 flex-col gap-3 text-sm">
            <p className="text-muted-foreground text-xs">
                Image layer history for this container image. Status comes from
                the image scan findings; a layer with no finished scan reads
                &quot;not scanned yet&quot;.
            </p>
            <div className="min-h-0 flex-1 divide-y overflow-auto rounded border">
                {containerLayers.length === 0 ? (
                    <div className="text-muted-foreground p-3 text-xs">
                        No image layer metadata is available for this container.
                    </div>
                ) : (
                    containerLayers.map((layer) => {
                        const status = statusOf(layer.id)
                        const findings =
                            layerRiskById.get(layer.id)?.findings.length ?? 0
                        return (
                            <div key={layer.id} className="p-2">
                                <button
                                    type="button"
                                    className="hover:bg-muted/60 w-full rounded-sm px-2 py-1.5 transition-colors"
                                    onClick={() => {
                                        onToggleLayer(layer.id)
                                    }}
                                >
                                    <div className="flex items-center justify-between gap-2">
                                        <div className="flex min-w-0 items-center gap-2">
                                            {expandedLayerId === layer.id ? (
                                                <ChevronDown className="text-muted-foreground h-4 w-4" />
                                            ) : (
                                                <ChevronRight className="text-muted-foreground h-4 w-4" />
                                            )}
                                            <p className="text-left font-mono text-xs break-all">
                                                {layer.instruction}
                                            </p>
                                        </div>
                                        <div className="flex items-center gap-1.5">
                                            <Badge
                                                variant={
                                                    STATUS_VARIANT[status]
                                                }
                                            >
                                                {STATUS_LABEL[status]}
                                            </Badge>
                                            <Badge variant="outline">
                                                {layer.size}
                                            </Badge>
                                        </div>
                                    </div>
                                </button>
                                {expandedLayerId === layer.id ? (
                                    <div className="bg-muted/20 mt-2 rounded border p-2 text-xs">
                                        <div className="grid gap-2 md:grid-cols-2">
                                            <div>
                                                <p className="text-muted-foreground">
                                                    Layer ID
                                                </p>
                                                <code className="break-all">
                                                    {layer.id}
                                                </code>
                                            </div>
                                            <div>
                                                <p className="text-muted-foreground">
                                                    Created
                                                </p>
                                                <p>{layer.createdAt}</p>
                                            </div>
                                            <div>
                                                <p className="text-muted-foreground">
                                                    Status
                                                </p>
                                                <Badge
                                                    variant={
                                                        STATUS_VARIANT[status]
                                                    }
                                                >
                                                    {STATUS_LABEL[status]}
                                                </Badge>
                                            </div>
                                            <div>
                                                <p className="text-muted-foreground">
                                                    Risk context
                                                </p>
                                                {findings > 0 ? (
                                                    <p>
                                                        {findings} finding
                                                        {findings === 1
                                                            ? ''
                                                            : 's'}{' '}
                                                        mapped to this layer
                                                    </p>
                                                ) : hasCompletedScan ? (
                                                    <p>
                                                        No finding was mapped
                                                        to this layer.
                                                    </p>
                                                ) : (
                                                    <p>
                                                        Waiting for a scan to
                                                        finish.
                                                    </p>
                                                )}
                                            </div>
                                            <div className="md:col-span-2">
                                                <p className="text-muted-foreground">
                                                    Instruction
                                                </p>
                                                <p className="font-mono break-all">
                                                    {layer.instruction}
                                                </p>
                                            </div>
                                        </div>
                                    </div>
                                ) : null}
                            </div>
                        )
                    })
                )}
            </div>
        </div>
    )
}
