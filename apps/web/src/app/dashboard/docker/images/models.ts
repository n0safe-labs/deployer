import type { DockerImage } from '@deployer/contracts-entities'

import { parseSort } from '@/lib/query/grammar'


/**
 * One row is one stored image: `docker.images.list` returns tags, not
 * repositories, and it exposes no container reference, so this page cannot
 * group by repository or claim "In use" without a second read and a client
 * window (AUDIT F2/F5, wave-4/12 §2). The row is the contract row.
 */
export type DockerImageRow = DockerImage & {
    /** The list contract adds the owning project when the read is project-scoped. */
    projectId?: string
}

/** Rows per request. The contract's default is 20 and its ceiling 100. */
export const IMAGE_PAGE_SIZE = 20

/**
 * The sort fields the API accepts (`withSorting` in `images/list.ts`). Size,
 * tag and usage are not sortable there, so their headers stay plain.
 */
export const IMAGE_SORT_FIELDS = {
    repository: 'repository',
    lastSeenAt: 'lastSeenAt',
} as const

export type ImageSortField = keyof typeof IMAGE_SORT_FIELDS

/** One segmented control: everything the engine holds, or the untagged set. */
export type ImageView = 'all' | 'dangling'

/**
 * `?sort=` → the API's `sortBy`/`sortDirection`. An unknown key falls back to
 * the default instead of sending a field the contract would reject.
 */
export function imageListSort(sort: string): {
    key: ImageSortField
    dir: 'asc' | 'desc'
} {
    const parsed = parseSort(sort)
    const key =
        parsed !== null && parsed.key in IMAGE_SORT_FIELDS
            ? (parsed.key as ImageSortField)
            : 'lastSeenAt'
    return { key, dir: parsed?.direction ?? 'desc' }
}

/**
 * The one mapping from URL state to the list contract, used by the server
 * loader and the client hook so both build the same query key.
 *
 * Search is `filter.repository` (`images/list.ts:36`) because `q` is declared
 * but the API never reads it. Dangling is `tag eq ''`: the engine reports an
 * untagged image as `tag: null`, and the API compares `tag ?? ''`.
 */
export function imageListInput({
    q,
    view,
    sort,
    page,
}: {
    q: string
    view: ImageView
    sort: string
    page: number
}) {
    const order = imageListSort(sort)
    const text = q.trim()
    const filter = {
        ...(text === ''
            ? {}
            : { repository: { operator: 'ilike' as const, value: text } }),
        ...(view === 'dangling'
            ? { tag: { operator: 'eq' as const, value: '' } }
            : {}),
    }

    return {
        query: {
            limit: IMAGE_PAGE_SIZE,
            offset: (Math.max(1, page) - 1) * IMAGE_PAGE_SIZE,
            sortBy: IMAGE_SORT_FIELDS[order.key],
            sortDirection: order.dir,
            ...(Object.keys(filter).length === 0 ? {} : { filter }),
        },
    }
}

const PLACEHOLDER_SEGMENTS = new Set(['undefined', 'null', 'none', 'nan'])

function cleanSegment(value: string): string | null {
    const text = value.trim()
    return text === '' || PLACEHOLDER_SEGMENTS.has(text.toLowerCase())
        ? null
        : text
}

/** `sha256:9f2c…` → `9f2c…` (12 chars); the engine ids and digests share the prefix. */
export function imageShortId(id: string): string {
    return id.replace(/^sha256:/, '').slice(0, 12)
}

/** `registry/repository`, with the engine's placeholder strings replaced. */
export function imageRepository(image: DockerImage): string {
    const registry = cleanSegment(image.registry) ?? 'local'
    const repository =
        cleanSegment(image.repository) ?? `untagged/${imageShortId(image.id)}`
    return `${registry}/${repository}`
}

/** 12 characters of the digest: enough to paste into a registry search. */
export function imageShortDigest(image: DockerImage): string {
    return image.digest === null ? '—' : imageShortId(image.digest)
}
