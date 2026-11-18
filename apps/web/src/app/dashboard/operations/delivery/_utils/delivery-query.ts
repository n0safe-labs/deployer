import { notificationEndpoints } from '@/domains/notifications/endpoints'

/**
 * How many attempts the channels tab reads to find each channel's latest.
 * The ledger tab pages past this; the grid only needs the head.
 */
export const DELIVERY_ATTEMPT_WINDOW = 50

/**
 * The infinite options the loader prefetches and the view reads: one owner for
 * the key, so the grid's "last attempt" hydrates instead of flashing "none".
 */
export function deliveryInfiniteOptions(
    filter: { readonly channelId?: string; readonly limit?: number } = {}
) {
    return notificationEndpoints.deliveries.infiniteOptions({
        input: (cursor: string | undefined) => ({
            ...(filter.channelId === undefined
                ? {}
                : { channelId: filter.channelId }),
            ...(filter.limit === undefined ? {} : { limit: filter.limit }),
            ...(cursor === undefined ? {} : { cursor }),
        }),
        initialPageParam: undefined as string | undefined,
        getNextPageParam: (last) => last.nextCursor ?? undefined,
    })
}
