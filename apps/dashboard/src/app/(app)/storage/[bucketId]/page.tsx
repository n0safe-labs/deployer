'use client'

import { RefreshCw } from 'lucide-react'
import { useParams } from 'next/navigation'
import { useState } from 'react'

import {
    ActionMenu,
    Breadcrumbs,
    Button,
    ConfirmDialog,
    Missing,
    PageFrame,
    PageHeader,
    ReadError,
    SegmentedControl,
    SkeletonCard,
    StatusMark,
} from '@deployer/ui/dashboard'

import { BucketCredentialsPanel } from '@/domains/storage/components/bucket-credentials-panel'
import { BucketLifecyclePanel } from '@/domains/storage/components/bucket-lifecycle-panel'
import { BucketOverviewPanel } from '@/domains/storage/components/bucket-overview-panel'
import { BucketPolicyPanel } from '@/domains/storage/components/bucket-policy-panel'
import { BucketUsagePanel } from '@/domains/storage/components/bucket-usage-panel'
import { BucketPresignPanel } from '@/domains/storage/components/presign-panel'
import { MeasureRunsPanel } from '@/domains/storage/components/measure-runs-panel'
import { ObjectBrowserPanel } from '@/domains/storage/components/object-browser-panel'
import { storageCopy } from '@/domains/storage/copy'
import {
    useDeleteStorageBucket,
    useRefreshStorage,
    useStorageBucket,
} from '@/domains/storage/hooks'
import { bucketStatus } from '@/domains/storage/model'
import { AppLink } from '@/lib/nav/app-link'
import { isNotFound } from '@/lib/errors/http-errors'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { Storage } from '@/routes'
import { usePush } from '@/routes/hooks'

const TABS = [
    'overview',
    'objects',
    'policy',
    'credentials',
    'lifecycle',
    'usage',
    'access',
    'sweeps',
] as const
const VIEW = { tab: param.oneOf(TABS, 'overview') }

const TAB_LABELS: Record<(typeof TABS)[number], string> = {
    overview: 'Overview',
    objects: storageCopy.tabs.objects,
    policy: 'Access policy',
    credentials: 'Credentials',
    lifecycle: 'Lifecycle',
    usage: 'Usage',
    access: 'Presigned URLs',
    sweeps: storageCopy.tabs.sweeps,
}

/**
 * One object-storage bucket.
 *
 * Every panel reads the runtime's recorded facts and every write is a real
 * backend operation. Deleting the bucket is refused unless the bucket is empty,
 * or explicitly forced so the runtime empties it first.
 */
export default function StorageBucketPage() {
    const params = useParams<{ bucketId: string }>()
    const bucketId = params.bucketId
    const pushStorage = usePush(Storage)
    const { state, set } = useUrlState(VIEW)
    const query = useStorageBucket(bucketId)
    const refreshScope = useRefreshStorage()
    const remove = useDeleteStorageBucket(() => {
        pushStorage({})
    })
    const [deleteForce, setDeleteForce] = useState<boolean | null>(null)
    const [refreshing, setRefreshing] = useState(false)

    const refresh = async (): Promise<void> => {
        setRefreshing(true)
        try {
            await refreshScope()
        } finally {
            setRefreshing(false)
        }
    }

    if (query.isPending) {
        return (
            <PageFrame>
                <PageHeader
                    title="Bucket"
                    breadcrumbs={
                        <Breadcrumbs
                            link={AppLink}
                            items={[
                                { label: 'Object storage', href: Storage() },
                                { label: 'Bucket' },
                            ]}
                        />
                    }
                />
                <SkeletonCard lines={4} />
            </PageFrame>
        )
    }

    if (query.data === undefined) {
        return (
            <PageFrame>
                <PageHeader
                    title="Bucket"
                    breadcrumbs={
                        <Breadcrumbs
                            link={AppLink}
                            items={[
                                { label: 'Object storage', href: Storage() },
                                { label: 'Bucket' },
                            ]}
                        />
                    }
                />
                {isNotFound(query.error) ? (
                    <Missing
                        what="object-storage bucket with this id"
                        hint="It was deleted, or the link is from before it existed. Open the object-storage list to see what is there."
                        action={{
                            label: 'Back to object storage',
                            href: Storage(),
                        }}
                    />
                ) : (
                    <ReadError
                        what="this object-storage bucket"
                        onRetry={() => {
                            void query.refetch()
                        }}
                    />
                )}
            </PageFrame>
        )
    }

    const bucket = query.data

    return (
        <PageFrame>
            <PageHeader
                title={bucket.name}
                description={`${bucket.bucketName} · ${bucket.region}`}
                meta={<StatusMark {...bucketStatus(bucket.status)} />}
                breadcrumbs={
                    <Breadcrumbs
                        link={AppLink}
                        items={[
                            { label: 'Object storage', href: Storage() },
                            { label: bucket.name },
                        ]}
                    />
                }
                actions={
                    <>
                        <Button
                            variant="secondary"
                            loading={refreshing}
                            onClick={() => {
                                void refresh()
                            }}
                        >
                            <RefreshCw aria-hidden />
                            Refresh
                        </Button>
                        <ActionMenu
                            items={[
                                {
                                    label: 'Delete bucket…',
                                    tone: 'danger' as const,
                                    onSelect: () => {
                                        setDeleteForce(false)
                                    },
                                },
                                {
                                    label: 'Delete bucket and every object…',
                                    tone: 'danger' as const,
                                    onSelect: () => {
                                        setDeleteForce(true)
                                    },
                                },
                            ]}
                            label={`Actions for ${bucket.name}`}
                            link={AppLink}
                        />
                    </>
                }
            />

            <SegmentedControl
                aria-label="Bucket section"
                value={state.tab}
                onValueChange={(tab) => {
                    set({
                        tab:
                            TABS.find((candidate) => candidate === tab) ??
                            'overview',
                    })
                }}
                options={TABS.map((tab) => ({
                    value: tab,
                    label: TAB_LABELS[tab],
                }))}
            />

            {state.tab === 'overview' ? (
                <BucketOverviewPanel bucket={bucket} />
            ) : null}
            {state.tab === 'objects' ? (
                <ObjectBrowserPanel
                    bucketId={bucket.id}
                    bucketStatus={bucket.status}
                />
            ) : null}
            {state.tab === 'policy' ? (
                <BucketPolicyPanel bucketId={bucket.id} />
            ) : null}
            {state.tab === 'credentials' ? (
                <BucketCredentialsPanel bucketId={bucket.id} />
            ) : null}
            {state.tab === 'lifecycle' ? (
                <BucketLifecyclePanel bucket={bucket} />
            ) : null}
            {state.tab === 'usage' ? (
                <BucketUsagePanel bucketId={bucket.id} />
            ) : null}
            {state.tab === 'access' ? (
                <BucketPresignPanel bucketId={bucket.id} />
            ) : null}
            {state.tab === 'sweeps' ? <MeasureRunsPanel /> : null}

            <ConfirmDialog
                open={deleteForce !== null}
                onOpenChange={(open) => {
                    if (!open) setDeleteForce(null)
                }}
                title={`Delete ${bucket.name}?`}
                consequence={
                    deleteForce === true
                        ? 'The runtime deletes every object in the bucket first, then the backend bucket and its rows. This destroys the data and cannot be undone.'
                        : 'The runtime refuses the delete when the bucket still holds objects. Use the force option to delete the objects first.'
                }
                confirmLabel={
                    deleteForce === true
                        ? 'Delete bucket and objects'
                        : 'Delete bucket'
                }
                destructive
                confirmPhrase={bucket.name}
                pending={remove.pending}
                onConfirm={async () => {
                    await remove.mutateAsync({
                        bucketId: bucket.id,
                        force: deleteForce === true,
                    })
                    setDeleteForce(null)
                }}
            />
        </PageFrame>
    )
}
