import { pgEnum } from 'drizzle-orm/pg-core'

// PG appends enum labels: 0005 creates the base set and 0080 appends gitea and
// bitbucket, so this list must match that applied migration order.
export const sourceTypeEnum = pgEnum('source_type', [
    'github',
    'gitlab',
    'git',
    'upload',
    'custom',
    'gitea',
    'bitbucket',
])
