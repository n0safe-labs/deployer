import { Time } from '@/components/dashboard/relative-time'
import type { DataTableColumn } from '@/components/data-table/DataTableShell'
import { formatBytes } from '@/lib/format'
import { AuthDashboardDockerImagesImageId } from '@/routes'

import {
    imageRepository,
    imageShortDigest,
    type DockerImageRow,
} from './models'


/**
 * The image ledger's columns. Sort keys are the two fields
 * `images/list.ts` accepts; every other header is a fact, not a control.
 */
export function imageColumns(): readonly DataTableColumn<DockerImageRow>[] {
    return [
        {
            id: 'image',
            header: 'Image',
            priority: 1,
            sortKey: 'repository',
            cell: (image) => (
                <AuthDashboardDockerImagesImageId.Link
                    imageId={image.id}
                    search={{ tab: 'overview' }}
                    className="font-mono text-xs break-all hover:underline"
                >
                    {imageRepository(image)}
                </AuthDashboardDockerImagesImageId.Link>
            ),
        },
        {
            id: 'tag',
            header: 'Tag',
            priority: 2,
            cell: (image) =>
                image.tag === null ? (
                    <span className="text-muted-foreground text-xs">
                        untagged
                    </span>
                ) : (
                    <span className="font-mono text-xs">{image.tag}</span>
                ),
        },
        {
            id: 'digest',
            header: 'Digest',
            priority: 3,
            cell: (image) => (
                <span className="text-muted-foreground font-mono text-xs">
                    {imageShortDigest(image)}
                </span>
            ),
        },
        {
            id: 'size',
            header: 'Size',
            priority: 4,
            align: 'end',
            cell: (image) => (
                <span className="tabular-nums">
                    {formatBytes(image.sizeBytes)}
                </span>
            ),
        },
        {
            id: 'seen',
            header: 'Updated',
            priority: 5,
            sortKey: 'lastSeenAt',
            cell: (image) => (
                <Time
                    iso={image.lastSeenAt}
                    className="text-muted-foreground text-xs"
                />
            ),
        },
    ]
}
