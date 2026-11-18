'use client'

import { ExternalLink, Eye, Timer, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@n0safe-labs/ui/components/shadcn/table'

import { EmptyState, StatusBadge } from '@/components/dashboard'
import { PageSkeleton } from '@/components/dashboard/Skeletons'
import { useNow } from '@/components/dashboard/use-now'
import {
    useDestroyPreview,
    useExtendPreview,
    useProjectPreviews,
} from '@/domains/previews/hooks'
import {
    getErrorMessage,
    isDefinedORPCError,
    UNKNOWN_ORPC_ERROR_MESSAGE,
} from '@/lib/orpc/typed-errors'
import { AuthDashboardProjectsProjectIdPreviews } from '@/routes'
import { useParams } from '@/routes/hooks'

import { ConfirmDialog } from '../../_components/ConfirmDialog'
import { IdChip } from '../../_components/workload/CopyButton'
import { InlineError } from '../../_components/workload/WorkloadStates'

interface ProjectPreview {
    id: string
    subdomain: string
    fullDomain: string
    serviceName: string
    deploymentId: string
    deploymentStatus: string
    provisioningStatus: 'provisioning' | 'ready' | 'failed'
    provisioningError: string | null
    containerName: string | null
    containerImage: string | null
    pullRequestUrl: string | null
    branchName: string | null
    isActive: boolean
    expiresAt: string | null
    createdAt: string
}

const errDescription = (err: unknown): string =>
    isDefinedORPCError(err) ? getErrorMessage(err) : UNKNOWN_ORPC_ERROR_MESSAGE

function daysLeft(expiresAt: string | null, now: number): number | null {
    if (!expiresAt) return null
    return Math.ceil(
        (new Date(expiresAt).getTime() - now) / (24 * 60 * 60 * 1000)
    )
}

/** The image's last path segment: `ghcr.io/acme/api:pr-42` → `api:pr-42`. */
function imageLabel(image: string | null): string {
    if (!image) return 'no image'
    const [path] = image.split('@')
    const parts = (path ?? '').split('/')
    return parts[parts.length - 1] ?? image
}

export function DashboardProjectPreviewsView() {
    const params = useParams(AuthDashboardProjectsProjectIdPreviews)
    const projectId = params.projectId

    const now = useNow(60_000)
    const { data, error, isLoading, refetch } = useProjectPreviews(projectId)
    const extend = useExtendPreview(projectId)
    const destroy = useDestroyPreview(projectId)
    const [pendingDestroy, setPendingDestroy] = useState<ProjectPreview | null>(
        null
    )

    if (isLoading) {
        return (
            <PageSkeleton
                label="Loading previews"
                blocks={1}
                withStrip={false}
            />
        )
    }
    if (error) {
        return (
            <InlineError
                title="Could not load previews"
                error={error}
                onRetry={() => void refetch()}
            />
        )
    }

    const previews = (data?.previews ?? []) as ProjectPreview[]

    const handleExtend = async (preview: ProjectPreview) => {
        try {
            const result = await extend.mutateAsync({
                params: { previewId: preview.id },
                body: { hours: 24 },
            })
            if (result.alreadyGone) {
                toast.success('Preview was already gone')
                return
            }
            const until = result.expiresAt
                ? new Date(result.expiresAt).toLocaleString()
                : 'unknown'
            toast.success(
                `Preview extended: ${preview.fullDomain} until ${until}`
            )
        } catch (err) {
            toast.error('Failed to extend preview', {
                description: errDescription(err),
            })
        }
    }

    const handleDestroy = async (preview: ProjectPreview) => {
        try {
            const result = await destroy.mutateAsync({
                params: { previewId: preview.id },
                body: { confirm: true },
            })
            toast.success(
                result.alreadyGone
                    ? 'Preview was already gone'
                    : result.destroyed
                      ? result.resourceRemoved
                          ? 'Preview destroyed, resource removed'
                          : 'Preview destroyed (no running resource)'
                      : 'Preview was not destroyed'
            )
        } catch (err) {
            toast.error('Failed to destroy preview', {
                description: errDescription(err),
            })
        } finally {
            setPendingDestroy(null)
        }
    }

    return (
        <div className="space-y-6">
            <Card>
                <CardHeader>
                    <CardTitle>Preview environments</CardTitle>
                    <CardDescription>
                        Every PR/branch preview of this project, with its TTL,
                        pull request, backing deployment and container. Previews
                        are created by the provider webhook; creating one on
                        demand is not exposed by the API yet.
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    {previews.length === 0 ? (
                        <EmptyState
                            icon={Eye}
                            title="No previews"
                            description="Open a pull request on a connected repository to create one."
                        />
                    ) : (
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>Preview</TableHead>
                                    <TableHead>Service</TableHead>
                                    <TableHead>Deployment</TableHead>
                                    <TableHead>Status</TableHead>
                                    <TableHead>Resource</TableHead>
                                    <TableHead>TTL</TableHead>
                                    <TableHead>Source</TableHead>
                                    <TableHead />
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {previews.map((preview) => {
                                    const expired = preview.expiresAt
                                        ? new Date(
                                              preview.expiresAt
                                          ).getTime() < now
                                        : false
                                    const remaining = daysLeft(
                                        preview.expiresAt,
                                        now
                                    )
                                    const live = preview.isActive && !expired
                                    return (
                                        <TableRow key={preview.id}>
                                            <TableCell>
                                                <a
                                                    href={`https://${preview.fullDomain}`}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    className="text-primary inline-flex max-w-64 items-center gap-1 truncate font-mono text-xs hover:underline"
                                                >
                                                    {preview.fullDomain}
                                                    <ExternalLink className="size-3 shrink-0" />
                                                </a>
                                            </TableCell>
                                            <TableCell className="text-sm">
                                                {preview.serviceName}
                                            </TableCell>
                                            <TableCell>
                                                <IdChip
                                                    id={preview.deploymentId}
                                                    label="Copy backing deployment id"
                                                />
                                            </TableCell>
                                            <TableCell>
                                                {preview.provisioningStatus ===
                                                'failed' ? (
                                                    <Badge
                                                        variant="destructive"
                                                        title={
                                                            preview.provisioningError ??
                                                            undefined
                                                        }
                                                    >
                                                        Provisioning failed
                                                    </Badge>
                                                ) : preview.provisioningStatus ===
                                                  'provisioning' ? (
                                                    <Badge variant="secondary">
                                                        Provisioning…
                                                    </Badge>
                                                ) : live ? (
                                                    <StatusBadge
                                                        status={
                                                            preview.deploymentStatus
                                                        }
                                                    />
                                                ) : (
                                                    <Badge variant="secondary">
                                                        {expired
                                                            ? 'Expired'
                                                            : 'Inactive'}
                                                    </Badge>
                                                )}
                                            </TableCell>
                                            <TableCell>
                                                <Badge
                                                    variant="outline"
                                                    className="font-mono text-xs"
                                                    title={
                                                        preview.containerName ??
                                                        undefined
                                                    }
                                                >
                                                    {imageLabel(
                                                        preview.containerImage
                                                    )}
                                                </Badge>
                                            </TableCell>
                                            <TableCell className="text-muted-foreground text-sm">
                                                <span className="inline-flex items-center gap-1">
                                                    <Timer className="size-3" />
                                                    {remaining === null
                                                        ? '—'
                                                        : expired
                                                          ? 'expired'
                                                          : `${String(remaining)}d left`}
                                                </span>
                                            </TableCell>
                                            <TableCell className="text-muted-foreground text-sm">
                                                {preview.pullRequestUrl ? (
                                                    <a
                                                        href={
                                                            preview.pullRequestUrl
                                                        }
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        className="text-primary inline-flex items-center gap-1 hover:underline"
                                                    >
                                                        Pull request
                                                        <ExternalLink className="size-3" />
                                                    </a>
                                                ) : (
                                                    (preview.branchName ?? '—')
                                                )}
                                            </TableCell>
                                            <TableCell>
                                                <div className="flex justify-end gap-2">
                                                    <Button
                                                        variant="outline"
                                                        size="sm"
                                                        disabled={
                                                            extend.isPending
                                                        }
                                                        onClick={() => {
                                                            void handleExtend(
                                                                preview
                                                            )
                                                        }}
                                                    >
                                                        +1 day
                                                    </Button>
                                                    <Button
                                                        variant="outline"
                                                        size="sm"
                                                        className="gap-1"
                                                        disabled={
                                                            destroy.isPending
                                                        }
                                                        onClick={() => {
                                                            setPendingDestroy(
                                                                preview
                                                            )
                                                        }}
                                                    >
                                                        <Trash2 className="size-3.5" />
                                                        Destroy
                                                    </Button>
                                                </div>
                                            </TableCell>
                                        </TableRow>
                                    )
                                })}
                            </TableBody>
                        </Table>
                    )}
                </CardContent>
            </Card>

            {pendingDestroy ? (
                <ConfirmDialog
                    title="Destroy this preview?"
                    objectName={pendingDestroy.fullDomain}
                    consequence="Its container will be removed, together with the DNS record and the Traefik route."
                    confirmLabel="Destroy preview"
                    pending={destroy.isPending}
                    onConfirm={() => void handleDestroy(pendingDestroy)}
                    onClose={() => {
                        setPendingDestroy(null)
                    }}
                />
            ) : null}
        </div>
    )
}
