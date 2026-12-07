import type { Context } from 'effect'

/** The slice of an Express request the relay handlers read. */
export type RelayHttpRequest = {
    readonly headers: Record<string, string | string[] | undefined>
    readonly url?: string
    readonly method?: string
    readonly socket?: { readonly remoteAddress?: string }
}

/** The slice of an Express response the relay handlers write (the browser cookie). */
export type RelayHttpResponse = {
    setHeader(name: string, value: string | readonly string[]): unknown
}

declare module '@orpc/server' {
    interface DefaultInitialContext {
        readonly request: RelayHttpRequest
        readonly response: RelayHttpResponse
        /** The Effect context of the controller's module, built per request. */
        readonly 'effect/context'?: Context.Context<unknown>
    }
}
