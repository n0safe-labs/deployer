import { Effect, Option } from 'effect'

import { DecisionLedger } from '@deployer/nest-effect'

import { Project } from './project.resources'

/**
 * A list or stream has no single project id, so every project it is about is checked explicitly.
 *
 * This is the caller-scoped half of `SEC-006`: the query narrows to the caller's memberships, and each project the
 * response can mention is then required, so a future change to the filter cannot widen the result silently. An empty
 * set has nothing to authorise; the ledger is told so, which keeps `accessDeferred` honest in `enforce` mode.
 *
 * ponytail: one `require` per project. Replace with the `Authz.filter` SQL push-down when the grant store lands
 * (`SEC-058`), which makes the filter itself the decision.
 */
export function requireProjectReads(ids: Iterable<string>) {
    return Effect.gen(function* () {
        const unique = [...new Set(ids)]
        if (unique.length === 0) {
            const ledger = yield* Effect.serviceOption(DecisionLedger)
            if (Option.isSome(ledger)) yield* ledger.value.decided()
            return
        }
        yield* Effect.forEach(unique, (id) => Project.require('read', id), {
            discard: true,
        })
    })
}
