import { Context } from 'effect'

import type { NodeConfigRepositoryShape } from '@deployer/node-state'

/**
 * The local, synchronous view of `node_config`.
 *
 * ── WHY THIS EXISTS ─────────────────────────────────────────────────────────
 * The app-wide `NodeConfigRepository` consults the node agent FIRST, so its
 * `find` is an async Effect even when the agent is absent. A consumer that runs
 * it with `Effect.runSync` — the wizard does, from synchronous render hooks —
 * fails with `AsyncFiberError`. This tag is the same rows, read straight from the
 * node's own SQLite, and is legal to use before any cluster exists.
 *
 * It is a TAG, not a second repository: the implementation is the package's own
 * `new NodeConfigRepository.live` over the local handle, provided by
 * `NodeStateModule`. `NodeConfigRepository` stays agent-first; this is the local
 * view only.
 */
export class LocalNodeConfig extends Context.Service<
    LocalNodeConfig,
    NodeConfigRepositoryShape
>()('shared/LocalNodeConfig') {}
