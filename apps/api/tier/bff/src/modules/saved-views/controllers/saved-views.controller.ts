import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { savedViewsContract } from '@deployer/bff-contracts/modules/saved-views'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { SavedViewsService } from '../services/saved-views.service'

const VIEWS_REASON =
    'the caller may only see their own user views, the project views of projects they can read in the active tenant, and the organization views of the active tenant when they are a member; the module enforces that predicate before any row is read, written or deleted'

const SHORTCUTS_REASON =
    'the caller may only read and write their own recent and favourite resources; the rows are keyed by the session user id, never by a request field'

/**
 * Saved views and the caller's resource shortcuts.
 *
 * ── WHY THE USER ID IS READ HERE ────────────────────────────────────────────
 * This is the only layer that holds the session. The id is taken from the
 * authenticated context and passed to the service; it is never read from a
 * body or a query, so there is no way to spell "someone else's views".
 *
 * Every procedure declares exactly one access middleware: the read/write
 * rule is ownership (plus project readability for project views and active
 * tenant membership for organization views), which the service enforces row
 * by row, so the declaration is `accessDelegated` to this module's own
 * predicate.
 */
@Controller()
export class SavedViewsController {
    @Implement(savedViewsContract.list)
    list() {
        return procedure(savedViewsContract.list)
            .use(requireAuth())
            .use(accessDelegated(VIEWS_REASON))
            .effect(function* ({ context, input }) {
                const views = yield* SavedViewsService
                return yield* views.listViews(
                    context.auth.requireAuth().user.id,
                    input.query ?? {}
                )
            })
    }

    @Implement(savedViewsContract.create)
    create() {
        return procedure(savedViewsContract.create)
            .use(requireAuth())
            .use(accessDelegated(VIEWS_REASON))
            .effect(function* ({ context, input }) {
                const views = yield* SavedViewsService
                return yield* views.createView(
                    context.auth.requireAuth().user.id,
                    input
                )
            })
    }

    @Implement(savedViewsContract.update)
    update() {
        return procedure(savedViewsContract.update)
            .use(requireAuth())
            .use(accessDelegated(VIEWS_REASON))
            .effect(function* ({ context, input }) {
                const views = yield* SavedViewsService
                return yield* views.updateView(
                    context.auth.requireAuth().user.id,
                    input.params.id,
                    input.body ?? {}
                )
            })
    }

    @Implement(savedViewsContract.remove)
    remove() {
        return procedure(savedViewsContract.remove)
            .use(requireAuth())
            .use(accessDelegated(VIEWS_REASON))
            .effect(function* ({ context, input }) {
                const views = yield* SavedViewsService
                return yield* views.removeView(
                    context.auth.requireAuth().user.id,
                    input.params.id
                )
            })
    }

    @Implement(savedViewsContract.recentList)
    recentList() {
        return procedure(savedViewsContract.recentList)
            .use(requireAuth())
            .use(accessDelegated(SHORTCUTS_REASON))
            .effect(function* ({ context, input }) {
                const views = yield* SavedViewsService
                return yield* views.listRecents(
                    context.auth.requireAuth().user.id,
                    input.query.limit
                )
            })
    }

    @Implement(savedViewsContract.recordRecent)
    recordRecent() {
        return procedure(savedViewsContract.recordRecent)
            .use(requireAuth())
            .use(accessDelegated(SHORTCUTS_REASON))
            .effect(function* ({ context, input }) {
                const views = yield* SavedViewsService
                return yield* views.recordRecent(
                    context.auth.requireAuth().user.id,
                    input
                )
            })
    }

    @Implement(savedViewsContract.removeRecent)
    removeRecent() {
        return procedure(savedViewsContract.removeRecent)
            .use(requireAuth())
            .use(accessDelegated(SHORTCUTS_REASON))
            .effect(function* ({ context, input }) {
                const views = yield* SavedViewsService
                return yield* views.removeRecent(
                    context.auth.requireAuth().user.id,
                    input.params.id
                )
            })
    }

    @Implement(savedViewsContract.favouriteList)
    favouriteList() {
        return procedure(savedViewsContract.favouriteList)
            .use(requireAuth())
            .use(accessDelegated(SHORTCUTS_REASON))
            .effect(function* ({ context }) {
                const views = yield* SavedViewsService
                return yield* views.listFavourites(
                    context.auth.requireAuth().user.id
                )
            })
    }

    @Implement(savedViewsContract.favouriteCreate)
    favouriteCreate() {
        return procedure(savedViewsContract.favouriteCreate)
            .use(requireAuth())
            .use(accessDelegated(SHORTCUTS_REASON))
            .effect(function* ({ context, input }) {
                const views = yield* SavedViewsService
                return yield* views.createFavourite(
                    context.auth.requireAuth().user.id,
                    input
                )
            })
    }

    @Implement(savedViewsContract.favouriteRemove)
    favouriteRemove() {
        return procedure(savedViewsContract.favouriteRemove)
            .use(requireAuth())
            .use(accessDelegated(SHORTCUTS_REASON))
            .effect(function* ({ context, input }) {
                const views = yield* SavedViewsService
                return yield* views.removeFavourite(
                    context.auth.requireAuth().user.id,
                    input.params.id
                )
            })
    }

    @Implement(savedViewsContract.favouriteToggle)
    favouriteToggle() {
        return procedure(savedViewsContract.favouriteToggle)
            .use(requireAuth())
            .use(accessDelegated(SHORTCUTS_REASON))
            .effect(function* ({ context, input }) {
                const views = yield* SavedViewsService
                return yield* views.toggleFavourite(
                    context.auth.requireAuth().user.id,
                    input
                )
            })
    }
}
