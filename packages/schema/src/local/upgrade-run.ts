import { sqliteTable, text } from 'drizzle-orm/sqlite-core'

/**
 * One service in an upgrade's resolved image map. `migration` names the
 * migration the version needs (declared by the release manifest), when there is
 * one. `deployed_release` reuses `name | version | image`.
 */
export type UpgradeServiceRecord = {
    name: string
    version: string
    image: string
    migration?: string | null
    /** Split-database selection persisted for this planned service, so apply and
     *  rollback do not depend on ambient env. Absent on rows written before it. */
    split?: boolean
}

/**
 * One upgrade operation. Written by the orchestrator's upgrade coordinator, read
 * after the orchestrator itself is replaced: the row is the only thing that
 * survives the container swap, so it carries the resolved image map.
 */
export const upgradeRun = sqliteTable('upgrade_run', {
    planId: text('plan_id').primaryKey(),
    operationId: text('operation_id'),
    status: text('status', {
        enum: [
            'planned',
            'backup_verified',
            'orchestrator_replaced',
            'tier_rolling',
            'agent_rolling',
            'succeeded',
            'rolled_back',
            'failed',
        ],
    })
        .notNull()
        .default('planned'),
    currentVersion: text('current_version'),
    targetVersion: text('target_version').notNull(),
    imageSource: text('image_source', {
        enum: ['registry', 'local-build'],
    }).notNull(),
    imagesJson: text('images_json', { mode: 'json' })
        .$type<{ key: string; ref: string; version?: string }[]>()
        .notNull(),
    /** Services this plan targets, with each one's required migration. */
    servicesJson: text('services_json', { mode: 'json' }).$type<
        UpgradeServiceRecord[]
    >(),
    /** What was deployed before this plan, kept so a rollback knows the target. */
    previousServicesJson: text('previous_services_json', {
        mode: 'json',
    }).$type<UpgradeServiceRecord[]>(),
    detail: text('detail'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
})

export type UpgradeRunRow = typeof upgradeRun.$inferSelect
export type UpgradeRunStatus = UpgradeRunRow['status']
