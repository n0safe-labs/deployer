'use client'

import type { ServicesStorageBucketView } from '@deployer/bff-contracts'
import {
    CopyButton,
    InlineAlert,
    KeyValueList,
    Panel,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { bucketStatus, prefixLabel } from '../model'

/**
 * What the runtime recorded about the bucket.
 *
 * Status is the lifecycle state the runtime stored, not a live backend probe.
 * The access key id is safe to show; the secret is write-only and absent from
 * every read.
 */
export function BucketOverviewPanel({
    bucket,
}: {
    bucket: ServicesStorageBucketView
}) {
    return (
        <Panel
            title="Overview"
            description="The runtime's record of the provisioned bucket. The access key id is public; the sealed secret is never returned."
            padded
        >
            <div className="space-y-5">
                {bucket.status === 'degraded' || bucket.status === 'failed' ? (
                    <InlineAlert
                        tone={bucket.status === 'failed' ? 'danger' : 'warn'}
                        title={`The runtime marked this bucket ${bucket.status}`}
                    >
                        {bucket.lastError ??
                            'The last backend operation did not succeed. Open Health on the bucket list or retry the operation.'}
                    </InlineAlert>
                ) : null}

                <KeyValueList
                    items={[
                        {
                            label: 'Status',
                            value: (
                                <StatusMark {...bucketStatus(bucket.status)} />
                            ),
                        },
                        {
                            label: 'Backend',
                            value:
                                bucket.backend === 'minio'
                                    ? 'Self-hosted MinIO'
                                    : 'External S3',
                        },
                        {
                            label: 'Endpoint',
                            value: (
                                <span className="font-mono text-sm break-all">
                                    {bucket.endpoint}
                                </span>
                            ),
                        },
                        {
                            label: 'Bucket name',
                            value: (
                                <span className="flex flex-wrap items-center gap-1">
                                    <span className="font-mono text-sm break-all">
                                        {bucket.bucketName}
                                    </span>
                                    <CopyButton
                                        value={bucket.bucketName}
                                        label="bucket name"
                                    />
                                </span>
                            ),
                        },
                        {
                            label: 'Region',
                            value: bucket.region,
                        },
                        {
                            label: 'Prefix',
                            value: prefixLabel(bucket.prefix),
                        },
                        {
                            label: 'Path style',
                            value: bucket.forcePathStyle
                                ? 'Path-style addressing'
                                : 'Virtual-host addressing',
                        },
                        {
                            label: 'Access key id',
                            value: (
                                <span className="flex flex-wrap items-center gap-1">
                                    <span className="font-mono text-sm break-all">
                                        {bucket.accessKeyId}
                                    </span>
                                    <CopyButton
                                        value={bucket.accessKeyId}
                                        label="access key id"
                                    />
                                </span>
                            ),
                        },
                        {
                            label: 'Secret',
                            value: bucket.hasSecret
                                ? 'Sealed at rest and never returned'
                                : 'No credential recorded',
                        },
                        {
                            label: 'Delivery',
                            value: 'Object store',
                        },
                        {
                            label: 'Created',
                            value: <Time value={bucket.createdAt} />,
                        },
                        {
                            label: 'Updated',
                            value: <Time value={bucket.updatedAt} />,
                        },
                    ]}
                />
            </div>
        </Panel>
    )
}
