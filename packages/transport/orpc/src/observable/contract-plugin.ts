import { get } from '@orpc/shared'

import type { LinkCallArgs, LinkPluginShape } from './link-plugins'

export type { LinkCallArgs, LinkPluginShape } from './link-plugins'

/**
 * Adapts a CONTRACT-AWARE transform into the small plugin a bare `ClientLink` can carry.
 *
 * WHY THIS EXISTS
 * `serviceLink` composes a relay and a grant-following link by hand, so it exposes `{ call }` and nothing
 * else — oRPC's `StandardLinkPlugin` needs a `StandardLink` to install into, and there is none. Rather than
 * fork the streaming plugins into a second implementation (and let the two drift), this wraps the shared
 * decision in the smaller shape the seam offers.
 *
 * The lookup is by CONTRACT PATH: a plugin cannot tell a streaming procedure from a plain one without
 * asking the contract, and guessing from the payload would misfire on a plain procedure that happens to
 * return an AsyncIterable.
 *
 * The plugin type is declared locally (see `StreamLinkPlugin`) so this package keeps no dependency on the
 * mesh client.
 */
export type ContractTransform = {
    readonly name: string
    /** Whether the procedure at this path is one this transform handles. */
    readonly matches: (procedure: unknown) => boolean
    /** Rewrite an input on the way out, if this transform wants to. */
    readonly input?: (input: unknown) => unknown
    /** Rewrite the output on the way back, if this transform wants to. */
    readonly output?: (output: unknown) => unknown
}

/**
 * @param contract the contract the client is bound to
 * @param transform decides what to rewrite; a non-matching procedure is a pass-through
 */
export function contractPlugin(
    contract: unknown,
    transform: ContractTransform
): LinkPluginShape {
    return {
        name: transform.name,
        async intercept(
            call: LinkCallArgs,
            next: (c: LinkCallArgs) => Promise<unknown>
        ) {
            // `serviceLink` prefixes the contract id, so the contract is rooted one segment in.
            const path = call.path.slice(1)
            const procedure = get(contract, path as never)

            if (!transform.matches(procedure)) {
                return next(call)
            }

            const rewritten =
                transform.input === undefined
                    ? call.input
                    : transform.input(call.input)
            const result = await next({ path: call.path, input: rewritten })

            return transform.output === undefined
                ? result
                : transform.output(result)
        },
    }
}
