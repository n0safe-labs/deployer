import type { ClientContext, ClientLink } from '@orpc/client'

/**
 * The shape a bare `ClientLink` call carries: the procedure path and its input.
 *
 * Declared here (and mirrored structurally in `@deployer/mesh-client`) so the two packages agree without
 * a dependency edge in either direction.
 */
export type LinkCallArgs = {
    readonly path: readonly string[]
    readonly input: unknown
}

/**
 * One transform over a link call: sees the path and input, may rewrite the input, then sees the output.
 *
 * Deliberately smaller than oRPC's `StandardLinkPlugin`, which needs a `StandardLink` to install into.
 * Several links in this repo are hand-composed (`serviceLink`) or come from a wrapper that exposes no
 * plugin hook (`OpenAPILink` has no `plugins` option — verified: `NO_PLUGINS_FIELD`), so the only seam
 * that reaches all of them is the `call` function itself.
 */
export type LinkPluginShape = {
    readonly name: string
    readonly intercept: (
        call: LinkCallArgs,
        next: (call: LinkCallArgs) => Promise<unknown>
    ) => Promise<unknown>
}

/**
 * Wraps a link's `call` with a plugin chain, outermost first.
 *
 * A plugin sees the path as the LINK receives it — for a contract-scoped link that means the contract id
 * is already prefixed — because that is what the transport will actually send.
 *
 * Zero plugins returns the link unchanged, so a plugin-free call is byte-identical to before this existed.
 */
export function withLinkPlugins<C extends ClientContext>(
    link: ClientLink<C>,
    plugins: readonly LinkPluginShape[] | undefined
): ClientLink<C> {
    if (plugins === undefined || plugins.length === 0) return link

    const run = (
        call: LinkCallArgs,
        callOptions: unknown,
        index: number
    ): Promise<unknown> => {
        if (index === plugins.length) {
            return Promise.resolve(
                link.call(
                    call.path as never,
                    call.input as never,
                    callOptions as never
                )
            )
        }

        const plugin = plugins[index]
        if (plugin === undefined) {
            throw new Error(`No link plugin at index ${String(index)}`)
        }
        return plugin.intercept(call, (next) =>
            run(next, callOptions, index + 1)
        )
    }

    return {
        call: (path, input, callOptions) =>
            run({ path, input }, callOptions, 0),
    }
}
