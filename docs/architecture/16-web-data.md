# 16 — Web data: server loader, hydration, cache

> **Status:** the pattern every page follows.
> **Answers:** where a page's first fetch happens, how it reaches the client, and
> what may be cached.

## 16.1 The rule

A page is a **server component**. Its first paint is fetched on the server, put
into a per-request TanStack `QueryClient`, and dehydrated into the browser's
cache. The client's own hooks then read that cache instead of refetching.

```tsx
export default Builder.Route(
    page({ cache: { staleTime: 10_000 }, loader }, (props) => <View {...props} />)
)
```

`page()` lives in `apps/web/src/lib/server/loader.tsx`. The loader receives
`{ queryClient, props }` — `props.params` is the validated route params, so a
prefetch key can be derived from them.

## 16.2 The one way to get it wrong

The prefetch must use the **same `queryOptions({ input })` the hook uses**.

```ts
// view
useDeploymentList({ query: { limit: 20, offset: 0 } })
// loader
deploymentEndpoints.list.queryOptions({ query: { limit: 20, offset: 0 } })
```

A different input, or a hand-written key, is silent: the page hydrates, the client
ignores the cache, and the request happens twice. Nothing fails; it is just slower.

Several reads in the first paint are one loader with `Promise.all`, not several
wrappers.

## 16.3 Cache control (`cacheComponents: true`)

This app enables `cacheComponents`, which changes three things:

| Under `cacheComponents` | Consequence |
|---|---|
| pages are dynamic by default | `export const dynamic` / `revalidate` are **rejected** by the build |
| unstable values abort prerender | `Date.now()`, `Math.random()` must not run during render |
| caching is opt-in | `'use cache'` + `cacheLife` / `cacheTag` on a standalone function |

Two layers, never interchangeable:

- **client cache** — `cache.staleTime` / `cache.gcTime` in the loader options: how
  long the hydrated data stays fresh before a background refetch.
- **server cache** — a `'use cache'` function: how long Next may reuse the read
  across requests.

## 16.4 What may be cached on the server

`'use cache'` cannot read cookies or headers. A read that depends on the caller —
session, permissions, node scope, the operator's own projects — must be
prefetched **without** it; the loader already runs per request.

For a caller-independent read, combine the cache with the query key through
`hydrateCached` (`lib/server/cache.ts`):

```ts
async function rolesCatalogue() {
    'use cache'
    cacheLife('hours')
    cacheTag('roles')
    return roleEndpoints.list.call({ query: {} })
}

loader: async ({ queryClient }) => {
    const options = roleEndpoints.list.queryOptions({ query: {} })
    await hydrateCached(queryClient, options.queryKey, rolesCatalogue)
}
```

| Data | Profile |
|---|---|
| role catalogue, provider catalogue, static reference lists | `cacheLife('hours')`, tagged |
| platform reads that change with the cluster (nodes, ingress, containers) | not cached |
| anything session- or permission-scoped | never cached |

## 16.5 What is not a default fetch

Not prefetched, and named in the page: SSE/observable streams, mutations, and
queries whose `enabled` depends on client-only state (a tab, a filter) that does
not exist at request time. Those stay in the client and keep their loading states.

## See also

- [14 — The boot orchestrator](./14-orchestrator.md)
- [15 — Configurator](./15-configurator.md)
