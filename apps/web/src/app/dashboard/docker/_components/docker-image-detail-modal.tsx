'use client'

import { type ReactNode, useCallback, useMemo, useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@n0safe-labs/ui/components/shadcn/dialog'
import {
    Tabs,
    TabsContent,
    TabsList,
    TabsTrigger,
} from '@n0safe-labs/ui/components/shadcn/tabs'

import { dockerImageInspectDetailSchema } from '@deployer/contracts-entities'

import {
    useDockerImageInspect,
    useDockerRuntimeEntityDetail,
} from '@/domains/docker/hooks'
import { useDockerLiveRefetch } from '@/domains/docker/use-docker-live'

import { useOnDepsChange } from '../_hooks/use-on-deps-change'

import { DockerCopyableId } from './docker-copy-button'
import { DockerEngineError } from './docker-engine-error'
import { DockerDetailLoadingState } from './docker-loading-states'
import { ImageDetailActions } from './image-detail-modal/image-detail-actions'
import { ImageLabelsTab } from './image-detail-modal/labels-tab'
import { ImageLayersTab } from './image-detail-modal/layers-tab'
import { ImageOverviewTab } from './image-detail-modal/overview-tab'
import { buildLayerRiskById } from './image-detail-modal/scan-model'
import { SecurityTab } from './image-detail-modal/security-tab'
import { useImageScanSession } from './image-detail-modal/use-image-scan-session'

type DockerImageModalTab = 'overview' | 'layers' | 'security' | 'labels'

interface DockerImageDetailModalTriggerProps {
    id: string
    children: ReactNode
    className?: string
    initialTab?: DockerImageModalTab
}

interface DockerImageDetailModalProps {
    id: string
    open: boolean
    onOpenChange: (open: boolean) => void
    initialTab?: DockerImageModalTab
}

const TAB_PANEL_CLASS = 'flex min-h-0 flex-col gap-3 text-sm'

function DockerImageDetailContent({
    id,
    open,
    onOpenChange,
    initialTab = 'overview',
}: DockerImageDetailModalProps) {
    const [activeTab, setActiveTab] = useState<DockerImageModalTab>(initialTab)
    const [opsNotice, setOpsNotice] = useState<string | null>(null)

    const snapshotQuery = useDockerRuntimeEntityDetail('images', id, {
        enabled: open,
    })
    const detail = snapshotQuery.data
    const inspectQuery = useDockerImageInspect(
        { query: { imageId: id } },
        { enabled: open }
    )

    const inspectDetail = useMemo(() => {
        const parsed = dockerImageInspectDetailSchema.safeParse(
            inspectQuery.data
        )
        return parsed.success ? parsed.data : null
    }, [inspectQuery.data])

    // The catalog snapshot and the inspect read are separate calls: an image
    // can be missing from a stale catalog while inspect answers. Prefer the
    // snapshot, fall back to the inspected fields rather than claiming it is gone.
    const snapshot = useMemo(
        () =>
            detail ??
            (inspectDetail
                ? {
                      registry: inspectDetail.registry,
                      repository: inspectDetail.repository,
                      tag: inspectDetail.tag,
                      digest: inspectDetail.digest,
                      sizeBytes: inspectDetail.sizeBytes,
                      lastSeenAt: inspectDetail.lastSeenAt,
                  }
                : null),
        [detail, inspectDetail]
    )

    const refetchInspect = inspectQuery.refetch
    const session = useImageScanSession({
        id,
        open,
        securityTabActive: activeTab === 'security',
        inspectDetail,
        refetchInspect,
        onNotice: setOpsNotice,
    })
    const { hasCompletedScan, vulnerabilities } = session

    const inspectLayers = inspectDetail?.layers
    const layers = useMemo(() => inspectLayers ?? [], [inspectLayers])
    const layerRiskById = useMemo(
        () => buildLayerRiskById(layers, vulnerabilities),
        [layers, vulnerabilities]
    )
    const unmappedVulnerabilityCount = useMemo(() => {
        const mapped = Array.from(layerRiskById.values()).reduce(
            (sum, risk) => sum + risk.findings.length,
            0
        )
        return Math.max(0, vulnerabilities.length - mapped)
    }, [layerRiskById, vulnerabilities.length])

    const imageRef = useMemo(() => {
        const source = inspectDetail ?? detail
        if (!source) return id
        const base = `${source.registry}/${source.repository}`
        return source.tag ? `${base}:${source.tag}` : base
    }, [detail, id, inspectDetail])

    useOnDepsChange([initialTab, open], () => {
        if (open) setActiveTab(initialTab)
    })

    useOnDepsChange([id, open], () => {
        setOpsNotice(null)
    })

    useDockerLiveRefetch({
        on: {
            image: [
                'pull',
                'create',
                'import',
                'load',
                'tag',
                'untag',
                'push',
                'delete',
                'prune',
            ],
        },
        onData: () => {
            void refetchInspect()
        },
        enabled: open,
        debounceMs: 650,
    })

    const rescan = useCallback((): void => {
        setActiveTab('security')
        setOpsNotice('Manual image rescan requested.')
        session.startScan()
    }, [session])

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="flex h-[85dvh] max-h-[85dvh] w-[96dvw]! max-w-350! flex-col overflow-hidden">
                <DialogHeader className="gap-2">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                            <DialogTitle className="font-mono text-base break-all">
                                {imageRef === id ? 'Image' : imageRef}
                            </DialogTitle>
                            <DialogDescription asChild>
                                <div className="flex items-center gap-1 text-xs">
                                    <span>Image ID</span>
                                    <DockerCopyableId
                                        value={id}
                                        short={id
                                            .replace(/^sha256:/u, '')
                                            .slice(0, 12)}
                                        label="image ID"
                                    />
                                </div>
                            </DialogDescription>
                        </div>
                        <ImageDetailActions
                            canRescan={hasCompletedScan}
                            onRescan={rescan}
                        />
                    </div>
                    {opsNotice ? (
                        <p
                            role="status"
                            className="text-muted-foreground text-xs"
                        >
                            {opsNotice}
                        </p>
                    ) : null}
                </DialogHeader>

                {snapshot ? (
                    <Tabs
                        value={activeTab}
                        onValueChange={(value: string) => {
                            setActiveTab(value as DockerImageModalTab)
                        }}
                        className="flex min-h-0 w-full flex-1 flex-col **:[[role=tabpanel]]:min-h-0 **:[[role=tabpanel]]:flex-1 **:[[role=tabpanel]]:overflow-auto"
                    >
                        <TabsList
                            aria-label="Image detail sections"
                            className="flex h-auto w-full shrink-0 flex-nowrap items-center justify-start gap-1 overflow-x-auto"
                        >
                            <TabsTrigger className="shrink-0" value="overview">
                                Overview
                            </TabsTrigger>
                            <TabsTrigger className="shrink-0" value="layers">
                                Layers
                            </TabsTrigger>
                            <TabsTrigger className="shrink-0" value="security">
                                Security
                            </TabsTrigger>
                            <TabsTrigger className="shrink-0" value="labels">
                                Labels
                            </TabsTrigger>
                        </TabsList>

                        <TabsContent
                            value="overview"
                            className={TAB_PANEL_CLASS}
                        >
                            <ImageOverviewTab
                                imageId={id}
                                inspect={inspectDetail}
                                snapshot={snapshot}
                            />
                        </TabsContent>
                        <TabsContent value="layers" className={TAB_PANEL_CLASS}>
                            <ImageLayersTab
                                layers={layers}
                                layerRiskById={layerRiskById}
                                hasCompletedScan={hasCompletedScan}
                                unmappedVulnerabilityCount={
                                    unmappedVulnerabilityCount
                                }
                            />
                        </TabsContent>
                        <TabsContent
                            value="security"
                            className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden! text-sm"
                        >
                            <SecurityTab
                                key={id}
                                imageRef={imageRef}
                                session={session}
                                inspectError={inspectQuery.error}
                                onRescan={rescan}
                            />
                        </TabsContent>
                        <TabsContent value="labels" className={TAB_PANEL_CLASS}>
                            <ImageLabelsTab
                                labels={
                                    detail?.labels ??
                                    inspectDetail?.labels ??
                                    {}
                                }
                            />
                        </TabsContent>
                    </Tabs>
                ) : snapshotQuery.error ? (
                    <DockerEngineError
                        what="this image"
                        error={snapshotQuery.error}
                        onRetry={() => {
                            void snapshotQuery.refetch()
                        }}
                        isRetrying={snapshotQuery.isFetching}
                    />
                ) : snapshotQuery.isLoading ? (
                    <DockerDetailLoadingState label="Loading image details…" />
                ) : (
                    <p className="text-muted-foreground text-sm">
                        This image no longer exists on the node. It may have
                        been removed or replaced by a newer build.
                    </p>
                )}

                <DialogFooter className="pt-2">
                    <Button
                        className="h-8"
                        type="button"
                        variant="outline"
                        onClick={() => {
                            onOpenChange(false)
                        }}
                    >
                        Close
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}

export function DockerImageDetailModal({
    id,
    open,
    onOpenChange,
    initialTab = 'overview',
}: DockerImageDetailModalProps) {
    return (
        <DockerImageDetailContent
            id={id}
            open={open}
            onOpenChange={onOpenChange}
            initialTab={initialTab}
        />
    )
}

export function DockerImageDetailModalTrigger({
    id,
    children,
    className,
    initialTab = 'overview',
}: DockerImageDetailModalTriggerProps) {
    const [open, setOpen] = useState(false)

    return (
        <>
            <button
                type="button"
                className={
                    className ?? 'text-left underline-offset-4 hover:underline'
                }
                onClick={() => {
                    setOpen(true)
                }}
            >
                {children}
            </button>
            {open ? (
                <DockerImageDetailContent
                    id={id}
                    open={open}
                    onOpenChange={setOpen}
                    initialTab={initialTab}
                />
            ) : null}
        </>
    )
}
