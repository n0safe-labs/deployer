import { Effect } from 'effect'

import type { Actor, CapabilitySet, Scope } from '@deployer/auth/authz'
import type {
    PermissionCatalogue,
    PermissionStore,
} from '@deployer/auth/permissions'

import { roleTableCapabilities } from './access-policy/access-policy'

/** Reads identity's catalogue snapshot from wherever it is served (an identity endpoint, in production). */
export type FetchCatalogue = () => Effect.Effect<PermissionCatalogue, Error>

/**
 * The `PermissionStore` of a process that does NOT own identity's tables (database-per-service).
 *
 * ── WHY THIS EXISTS ─────────────────────────────────────────────────────────
 * `PermissionStoreService` reads the `roles` / `authz_epoch` / `app_config` tables, which only identity may own once each
 * service has its own database. This store answers the same two questions from a snapshot identity serves instead, so
 * `RoleCatalogueRefresher` (which already re-reads every 30 s, `SEC-055`) needs no change: only the source differs.
 *
 * Decisions still come from the INSTALLED snapshot (`roleTableCapabilities`), never from a network call, so a
 * capability check costs no I/O and an identity outage does not turn every request into a denial.
 *
 * ── WHAT IT REFUSES, SO THE REFRESHER KEEPS ITS PREVIOUS SNAPSHOT ───────────
 * A refresh that throws makes the refresher keep what it holds. Each refusal below is a case where installing the
 * answer would be worse than keeping the old one:
 *   - an EMPTY role list: an empty catalogue must never mean "no permissions" (it would deny every request);
 *   - an epoch that goes BACKWARDS: a lagging identity replica would silently re-grant what a newer read revoked.
 */
export class RemotePermissionStore implements PermissionStore {
    private highestEpoch = -1

    constructor(private readonly fetchCatalogue: FetchCatalogue) {}

    capabilities(actor: Actor, scope: Scope): Effect.Effect<CapabilitySet> {
        return Effect.sync(() => roleTableCapabilities(actor, scope))
    }

    /**
     * Effect-native snapshot read: the fetch and the guards share one fiber/error channel.
     */
    snapshot(): Effect.Effect<PermissionCatalogue, Error> {
        return Effect.gen({ self: this }, function* () {
            const catalogue = yield* this.fetchCatalogue()

            if (!Number.isInteger(catalogue.epoch) || catalogue.epoch < 0) {
                return yield* Effect.fail(
                    new Error(
                        `identity returned an invalid authz epoch: ${String(catalogue.epoch)}`
                    )
                )
            }
            if (catalogue.roles.length === 0) {
                return yield* Effect.fail(
                    new Error(
                        'identity returned an empty role catalogue; keeping the previous snapshot'
                    )
                )
            }
            if (catalogue.epoch < this.highestEpoch) {
                return yield* Effect.fail(
                    new Error(
                        `identity returned authz epoch ${String(catalogue.epoch)}, behind the ${String(this.highestEpoch)} already installed; keeping the previous snapshot`
                    )
                )
            }

            this.highestEpoch = catalogue.epoch
            return catalogue
        })
    }
}
