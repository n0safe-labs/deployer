export interface ReviewCampaignPageLike<T> {
    items: readonly T[]
    nextBeforeId: string | null
}

/** Flatten cursor pages into one campaign list, dropping duplicate ids across boundary reads. */
export function flattenReviewCampaigns<T extends { id: string }>(
    pages: readonly ReviewCampaignPageLike<T>[] | undefined
): T[] {
    if (pages === undefined) return []
    const seen = new Set<string>()
    const out: T[] = []
    for (const page of pages) {
        for (const item of page.items) {
            if (seen.has(item.id)) continue
            seen.add(item.id)
            out.push(item)
        }
    }
    return out
}

/** TanStack infinite `getNextPageParam`: a null cursor means the last page. */
export function nextReviewBeforeId(page: {
    nextBeforeId: string | null
}): string | undefined {
    return page.nextBeforeId ?? undefined
}
