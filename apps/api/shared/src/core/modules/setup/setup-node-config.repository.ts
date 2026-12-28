import { Context } from 'effect'

import type { NodeConfigRepositoryShape } from '@deployer/node-state'

/**
 * The node-config store the setup initialization flows read and write.
 *
 * BFF/API tiers provide this as an alias of `NodeConfigRepository`, preserving
 * the existing local SQLite / projection-read behavior. The orchestrator owns
 * the setup writer path and provides a local-SQLite + admin-agent writer here so
 * remote-join and non-install initialization can still persist full rows.
 */
export type SetupNodeConfigRepositoryShape = Pick<
    NodeConfigRepositoryShape,
    'find' | 'upsert'
>

export class SetupNodeConfigRepository extends Context.Service<
    SetupNodeConfigRepository,
    SetupNodeConfigRepositoryShape
>()('shared/SetupNodeConfigRepository') {}
