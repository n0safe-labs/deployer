'use client'

import { useRouter } from 'next/navigation'
import { useMemo, useState } from 'react'

import { dockerImageInspectDetailSchema } from '@deployer/contracts-entities'

import { EmptyState, PageFrame } from '@/components/dashboard'
import { PageError } from '@/components/dashboard/PageStates'
import { Time } from '@/components/dashboard/relative-time'
import { useDockerImageInspect } from '@/domains/docker/hooks'
import { formatBytes } from '@/lib/format'
import { cn } from '@/lib/utils'
import { AuthDashboardDockerImagesImageId } from '@/routes'
import { useSearchParams } from '@/routes/hooks'

import { DockerCopyableId } from '../../_components/docker-copy-button'
import { ImageDetailActions } from '../../_components/image-detail-modal/image-detail-actions'
import { ImageLabelsTab } from '../../_components/image-detail-modal/labels-tab'
import { ImageLayersTab } from '../../_components/image-detail-modal/layers-tab'
import { ImageOverviewTab } from '../../_components/image-detail-modal/overview-tab'
import { buildLayerRiskById } from '../../_components/image-detail-modal/scan-model'
import { SecurityTab } from '../../_components/image-detail-modal/security-tab'
import { useImageScanSession } from '../../_components/image-detail-modal/use-image-scan-session'
import { imageShortId } from '../models'

export type ImageTab = 'overview' | 'layers' | 'security' | 'labels'

const TAB_LABELS: Record<ImageTab, string> = {
    overview: 'Overview',
    layers: 'Layers',
    security: 'Security',
    labels: 'Labels',
}

const TABS: readonly ImageTab[] = [
    'overview',
    'layers',
    'security',
    'labels',
]

export function ImageDetailSkeleton() {
    return (
        <PageFrame
            template="detail"
            eyebrow="Docker"
            title="Image"
            shape="detail"
            rows={2}
        />
    )
}

/**
 * One image (wave-4/12 §3). Tabs are URL state, so every section survives a
 * reload and Back, and the security-scan stream only runs while its tab is
 * open — the two things the `85dvh` modal lost on close (AUDIT F4).
 */
export function ImageDetailView({
    imageId,
    tab,
}: {
    imageId: string
    tab: ImageTab
}) {
    const inspectQuery = useDockerImageInspect({ query: { imageId } })
    const parsed = useMemo(
        () => dockerImageInspectDetailSchema.safeParse(inspectQuery.data),
        [inspectQuery.data]
    )
    const inspect = parsed.success ? parsed.data : null

    const [notice, setNotice] = useState<string | null>(null)
    const refetchInspect = inspectQuery.refetch
    const session = useImageScanSession({
        id: imageId,
        open: true,
        securityTabActive: tab === 'security',
        inspectDetail: inspect,
        refetchInspect,
        onNotice: setNotice,
    })

    const layers = useMemo(() => inspect?.layers ?? [], [inspect?.layers])
    const layerRiskById = useMemo(
        () => buildLayerRiskById(layers, session.vulnerabilities),
        [layers, session.vulnerabilities]
    )
    const unmappedVulnerabilityCount = useMemo(() => {
        const mapped = Array.from(layerRiskById.values()).reduce(
            (sum, risk) => sum + risk.findings.length,
            0
        )
        return Math.max(0, session.vulnerabilities.length - mapped)
    }, [layerRiskById, session.vulnerabilities.length])

    const router = useRouter()
    const currentSearch = useSearchParams(AuthDashboardDockerImagesImageId)

    const imageRef = inspect
        ? `${inspect.registry}/${inspect.repository}${
              inspect.tag === null ? '' : `:${inspect.tag}`
          }`
        : imageId

    const rescan = () => {
        setNotice('Manual image rescan requested.')
        session.startScan()
        // Preserve the security filters already in the URL: rescanning is a
        // navigation to the security tab, not a reset of the view.
        router.replace(
            AuthDashboardDockerImagesImageId(
                { imageId },
                { ...currentSearch, tab: 'security' }
            )
        )
    }

    if (inspectQuery.error) {
        return (
            <PageFrame template="detail" eyebrow="Docker" title="Image">
                <PageError
                    title="Could not read this image"
                    message="The engine did not return this image. It may have been removed or replaced by a newer build."
                    details={imageId}
                    onRetry={() => {
                        void refetchInspect()
                    }}
                />
            </PageFrame>
        )
    }

    if (!inspect) {
        return inspectQuery.isPending ? (
            <ImageDetailSkeleton />
        ) : (
            <PageFrame template="detail" eyebrow="Docker" title="Image">
                <EmptyState
                    title="This image is not readable"
                    reason="The engine answered with a payload this page cannot read."
                    action={{
                        label: 'Refresh',
                        onClick: () => {
                            void refetchInspect()
                        },
                    }}
                />
            </PageFrame>
        )
    }

    const evidence = [
        formatBytes(inspect.sizeBytes),
        [inspect.architecture, inspect.os].filter(Boolean).join('/') || null,
        inspect.digest === null
            ? null
            : `digest ${imageShortId(inspect.digest)}`,
    ]
        .filter((part): part is string => Boolean(part))
        .join(' · ')

    return (
        <PageFrame
            template="detail"
            eyebrow="Docker"
            title={<span className="font-mono break-all">{imageRef}</span>}
            description={
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span>{evidence}</span>
                    <span aria-hidden>·</span>
                    <span>
                        pushed <Time iso={inspect.createdAt} />
                    </span>
                    <DockerCopyableId
                        value={inspect.imageId}
                        short={imageShortId(inspect.imageId)}
                        label="image ID"
                    />
                </span>
            }
            actions={
                <ImageDetailActions
                    canRescan={session.hasCompletedScan}
                    onRescan={rescan}
                />
            }
        >
            <div className="space-y-4">
                <nav
                    aria-label="Image sections"
                    className="flex gap-1 overflow-x-auto border-b"
                >
                    {TABS.map((value) => {
                        const active = value === tab
                        return (
                            <AuthDashboardDockerImagesImageId.Link
                                key={value}
                                imageId={imageId}
                                search={{ ...currentSearch, tab: value }}
                                scroll={false}
                                aria-current={active ? 'page' : undefined}
                                className={cn(
                                    '-mb-px inline-flex border-b-2 px-3 py-2 text-sm whitespace-nowrap transition-colors',
                                    active
                                        ? 'border-primary text-foreground font-medium'
                                        : 'text-muted-foreground hover:text-foreground border-transparent'
                                )}
                            >
                                {TAB_LABELS[value]}
                            </AuthDashboardDockerImagesImageId.Link>
                        )
                    })}
                </nav>

                {notice === null ? null : (
                    <p className="text-muted-foreground text-xs">{notice}</p>
                )}

                {tab === 'overview' ? (
                    <ImageOverviewTab
                        imageId={imageId}
                        inspect={inspect}
                        snapshot={{
                            registry: inspect.registry,
                            repository: inspect.repository,
                            tag: inspect.tag,
                            digest: inspect.digest,
                            sizeBytes: inspect.sizeBytes,
                            lastSeenAt: inspect.lastSeenAt,
                        }}
                    />
                ) : null}

                {tab === 'layers' ? (
                    <ImageLayersTab
                        layers={layers}
                        layerRiskById={layerRiskById}
                        hasCompletedScan={session.hasCompletedScan}
                        unmappedVulnerabilityCount={unmappedVulnerabilityCount}
                    />
                ) : null}

                {tab === 'security' ? (
                    <SecurityTab
                        key={imageId}
                        session={session}
                        inspectError={inspectQuery.error}
                        onRescan={rescan}
                    />
                ) : null}

                {tab === 'labels' ? (
                    <ImageLabelsTab labels={inspect.labels} />
                ) : null}
            </div>
        </PageFrame>
    )
}
