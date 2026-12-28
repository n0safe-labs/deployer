import { Context } from 'effect'

import type { DatabaseShape } from '@deployer/shared/core/modules/database/storage'

/**
 * The fleet service's database: fleet's Effect key over the shared `DatabasePort`.
 *
 * Repositories use `storage` and `databaseTransaction` from shared storage, so the handle is
 * the shared database's `{ db }` shape and fleet inherits its schema and transactions.
 */
export class FleetDb extends Context.Service<FleetDb, DatabaseShape>()('fleet/Db') {}
