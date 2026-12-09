import { defineResource } from '@deployer/nest-effect'

/**
 * The access review's access vocabulary.
 *
 * ── WHY THE PLATFORM AUDIT RESOURCE ─────────────────────────────────────────
 * A review is compliance evidence over the grant tables: it is read by an auditor and the
 * decisions change access. The catalogue has no `review:*` action, and inventing one here would
 * make `defineResource(...).can(...)` throw at import. The existing pair is a good fit:
 *
 *   read   `audit:read`   — see the campaigns and their frozen grants
 *   export `audit:export` — download the evidence, and every mutation (compose, start, decide,
 *                           complete, retry, cancel)
 *
 * ── WHY MUTATIONS ALSO REQUIRE A PLATFORM ROLE ──────────────────────────────
 * `audit:export` is a capability an auditor role may hold; changing who keeps access is an
 * administrative act. The controllers pair the capability with `requirePlatformRole` for
 * `superAdmin`/`admin`, which is the same guard the role editor uses for critical writes.
 */
export const AccessReview = defineResource('audit', { scope: 'platform' })
