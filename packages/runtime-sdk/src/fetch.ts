/**
 * The one `fetch` shape the SDK needs: a narrow `(url, init)` callable.
 *
 * Declared structurally so emitted declarations never import a private
 * workspace helper. `options.ts` and the Unix-socket transport both refer to
 * `FetchLike`; oRPC calls a custom fetch as `(url, init, options, path)`, and
 * a function declared with two parameters is assignable to that, so the extra
 * arguments are simply ignored.
 */
export type FetchLike = (input: string, init: RequestInit) => Promise<Response>
