import { sqliteTable, text } from 'drizzle-orm/sqlite-core'

import type { UpgradeServiceRecord } from './upgrade-run'

/**
 * One service in the release this node runs. Same shape as an upgrade image
 * entry minus `migration`: what is deployed is a fact, what an upgrade needs is
 * a plan.
 */
export type DeployedServiceRecord = Pick<
    UpgradeServiceRecord,
    'name' | 'version' | 'image'
>

/** The only row key: `deployed_release` holds exactly the current release. */
export const DEPLOYED_RELEASE_KEY = 'current' as const

/**
 * The release this node runs, as one row. Written after a successful upgrade
 * (and by setup), read by the status surface and by the next upgrade to know
 * what it is leaving behind — no `docker inspect` probing at read time.
 */
export const deployedRelease = sqliteTable('deployed_release', {
    /** Row key, always `DEPLOYED_RELEASE_KEY`. */
    key: text('key').primaryKey(),
    releaseVersion: text('release_version').notNull(),
    servicesJson: text('services_json', { mode: 'json' })
        .$type<DeployedServiceRecord[]>()
        .notNull(),
    updatedAt: text('updated_at').notNull(),
})

export type DeployedReleaseRow = typeof deployedRelease.$inferSelect
export type DeployedReleaseInsert = typeof deployedRelease.$inferInsert
