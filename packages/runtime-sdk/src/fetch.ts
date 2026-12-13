/**
 * The one `fetch` shape the SDK needs.
 *
 * This module is deliberately type-only and imports nothing: `options.ts` and
 * the Unix-socket transport both refer to `FetchLike`, and a runtime import in
 * either direction would make that a cycle. oRPC calls a custom fetch as
 * `(url, init, options, path)`; a function declared with two parameters is
 * assignable to that, so the extra arguments are simply ignored.
 */
export type FetchLike = (input: string, init: RequestInit) => Promise<Response>
