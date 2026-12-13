'use client'

import { Star } from 'lucide-react'

import {
    EmptyState,
    IconButton,
    Panel,
    SkeletonRows,
} from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'

import {
    useFavouriteResources,
    useRecentResources,
    useRecordRecentResource,
    useToggleFavouriteResource,
} from '../hooks'
import { favouriteRequestOf, isFavourite, recentRequestOf } from '../models'

import type { Route } from 'next'

const LIMIT = 5

/**
 * The Board's "Recent & favourites" panel: the caller's pinned
 * resources first, then the ones opened most recently, each a stable
 * deep link from the stored `path` snapshot. The star toggles the pin
 * through the server's toggle (which answers which side it landed
 * on); opening a row records the open so recents stay honest. No
 * polling: the reads refresh on open and after a write.
 */
export function RecentFavouritesPanel() {
    const favourites = useFavouriteResources()
    const recents = useRecentResources()
    const toggle = useToggleFavouriteResource()
    const record = useRecordRecentResource()

    const favouriteItems = (favourites.data?.items ?? []).slice(0, LIMIT)
    const recentItems = (recents.data?.items ?? []).slice(0, LIMIT)
    const pending = favourites.isPending || recents.isPending
    const unread = favourites.isError || recents.isError
    const allFavourites = favourites.data?.items ?? []

    return (
        <Panel title="Recent & favourites">
            {pending ? (
                <SkeletonRows rows={3} />
            ) : favouriteItems.length === 0 && recentItems.length === 0 ? (
                <EmptyState
                    title={
                        unread
                            ? 'Recent & favourites not checked'
                            : 'Nothing pinned or recent yet'
                    }
                    hint={
                        unread
                            ? 'These shortcuts could not be read. Refresh the Board to try again.'
                            : 'Resources you open from search are remembered here, and the star pins the ones you return to.'
                    }
                />
            ) : (
                <div className="space-y-4 px-4 py-3">
                    {favouriteItems.length > 0 ? (
                        <section aria-label="Favourites" className="space-y-1">
                            <h3 className="text-muted-foreground text-xs font-medium">
                                Favourites
                            </h3>
                            <ul className="divide-border divide-y">
                                {favouriteItems.map((entry) => (
                                    <li
                                        key={entry.id}
                                        className="flex items-center gap-1"
                                    >
                                        <AppLink
                                            href={entry.path as Route}
                                            className="hover:bg-muted/60 min-w-0 flex-1 rounded-md px-2 py-2 transition-colors"
                                            onClick={() => {
                                                record.mutate(
                                                    recentRequestOf(entry)
                                                )
                                            }}
                                        >
                                            <span className="block truncate font-medium">
                                                {entry.name}
                                            </span>
                                            <span className="text-muted-foreground block truncate text-xs">
                                                {entry.kind} · {entry.path}
                                            </span>
                                        </AppLink>
                                        <IconButton
                                            aria-label={`Remove ${entry.name} from favourites`}
                                            variant="quiet"
                                            size="sm"
                                            disabled={toggle.pending}
                                            onClick={() => {
                                                toggle.mutate(
                                                    favouriteRequestOf(entry)
                                                )
                                            }}
                                        >
                                            <Star
                                                aria-hidden
                                                className="size-4 fill-current"
                                            />
                                        </IconButton>
                                    </li>
                                ))}
                            </ul>
                        </section>
                    ) : null}
                    {recentItems.length > 0 ? (
                        <section aria-label="Recent" className="space-y-1">
                            <h3 className="text-muted-foreground text-xs font-medium">
                                Recent
                            </h3>
                            <ul className="divide-border divide-y">
                                {recentItems.map((entry) => {
                                    const pinned = isFavourite(
                                        allFavourites,
                                        entry.kind,
                                        entry.resourceId
                                    )
                                    return (
                                        <li
                                            key={entry.id}
                                            className="flex items-center gap-1"
                                        >
                                            <AppLink
                                                href={entry.path as Route}
                                                className="hover:bg-muted/60 min-w-0 flex-1 rounded-md px-2 py-2 transition-colors"
                                                onClick={() => {
                                                    record.mutate(
                                                        recentRequestOf(entry)
                                                    )
                                                }}
                                            >
                                                <span className="block truncate font-medium">
                                                    {entry.name}
                                                </span>
                                                <span className="text-muted-foreground block truncate text-xs">
                                                    {entry.kind} · {entry.path}
                                                </span>
                                            </AppLink>
                                            <IconButton
                                                aria-label={
                                                    pinned
                                                        ? `Remove ${entry.name} from favourites`
                                                        : `Favourite ${entry.name}`
                                                }
                                                variant="quiet"
                                                size="sm"
                                                disabled={toggle.pending}
                                                onClick={() => {
                                                    toggle.mutate(
                                                        favouriteRequestOf(
                                                            entry
                                                        )
                                                    )
                                                }}
                                            >
                                                <Star
                                                    aria-hidden
                                                    className={
                                                        pinned
                                                            ? 'size-4 fill-current'
                                                            : 'size-4'
                                                    }
                                                />
                                            </IconButton>
                                        </li>
                                    )
                                })}
                            </ul>
                        </section>
                    ) : null}
                </div>
            )}
        </Panel>
    )
}
