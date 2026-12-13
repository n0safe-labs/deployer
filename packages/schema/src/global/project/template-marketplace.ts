import {
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uuid,
} from 'drizzle-orm/pg-core'

import { deploymentTemplates } from './template'

/**
 * Template marketplace verifications (D03).
 *
 * One row per verification RUN against one exact template row + version.
 * The badge a card shows is the LATEST row for that `(templateId, version)`:
 * a later failed run revokes an earlier pass, it does not sit beside it.
 * Evidence is the install-shape record (`mode: 'install-shape'`) — what the
 * run asserted without creating rows or deploying — and it never carries a
 * secret value.
 */
export const templateVerifications = pgTable(
    'template_verifications',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        templateId: uuid('template_id')
            .notNull()
            .references(() => deploymentTemplates.id, { onDelete: 'cascade' }),
        templateKey: text('template_key').notNull(),
        version: text('version').notNull(),
        status: text('status').notNull(),
        evidence: jsonb('evidence').$type<Record<string, unknown>>().notNull(),
        checkedBy: text('checked_by'),
        checkedAt: timestamp('checked_at').defaultNow().notNull(),
    },
    (table) => [
        index('template_verifications_template_checked_idx').on(
            table.templateId,
            table.checkedAt
        ),
        index('template_verifications_key_version_idx').on(
            table.templateKey,
            table.version
        ),
    ]
)
