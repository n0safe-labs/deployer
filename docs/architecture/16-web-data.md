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

Several reads in the first paint are one loader with `prefetchAll`, not several
wrappers.

## 16.2.1 A failed server read

`prefetch(queryClient, options)` is the only way to prefetch. On failure it:

1. **removes** the query from the client (`removeQueries`, exact key) — a failed
   `query()` leaves an `error` entry behind, and dehydrating that hydrates the error
   into the browser, so the client would never ask the API itself;
2. **warns** with the query key and the message, so the failure is visible in the
   server log without becoming the operator's verdict.

With no cache entry the client runs the query on mount, and the page's own error
boundary handles a failure that is real. The same rule applies to
`hydrateCached` / `hydratePrivateCached`.

Two variants exist because a plain prefetch cannot express them:

| Helper | Use |
|---|---|
| `prefetchAll(queryClient, [options…])` | several independent first-paint reads |
| `prefetchAndGet<T>(queryClient, options)` | a chained read: the next input needs this value |
| `prefetchInfinite(queryClient, options)` | an `useInfiniteQuery`'s first page — under the infinite key, never `query()` |

## 16.2.2 Two ways a loaded page can render

**Blocking** — the default. The page awaits the loader, emits one document, and
must declare it:

```tsx
export const instant = false
```

Without that, `cacheComponents` rejects the render with "Next.js encountered
uncached data during prerendering or a navigation". The trade: the first byte
waits for the data, so header, nav and frame wait too. Right for a page whose
every pixel is data (a detail view).

**Streaming** — `page({ stream: true })`. The loader is STARTED, not awaited:

```tsx
page(
    { stream: true, loader: ({ queryClient }) => { void prefetchAll(queryClient, [ … ]) } },
    () => (
        <Suspense fallback={<NodesSkeleton />}>
            <NodesView />
        </Suspense>
    )
)
```

`dehydrate` then serializes the **pending** queries — promises included — into the
RSC stream, and `NodesView` reads its primary query with a suspense hook
(`useFleetServersSuspense` → `useSuspenseQuery`). The shell paints immediately,
the boundary shows its fallback, and the component resolves from the streamed
promise without a second request. No `instant = false` is needed.

Requirements:

| Requirement | Why |
|---|---|
| a suspense hook for the awaited read | `useQuery` renders `isPending` instead of suspending |
| a `<Suspense>` with a real fallback | that fallback is what the shell shows |
| an error boundary around it | a rejected streamed promise throws where it was awaited |
| `prefetch` for the reads | it removes a failed query, so the client retries |

Chained reads (`prefetchAndGet`) still await their first value server-side, so a
page using one stays blocking until the chain moves into the client.


That is the deliberate trade: the first byte waits for the data, and the operator
sees the real page instead of a skeleton. A read slow enough to hurt gets a
`<Suspense fallback>` around the part that needs it, and only that part stream.

## 16.2.3 State that survives a refresh lives in the URL

A filter, a view mode, a page number the operator chose is **URL state**, not
component state: it must survive a reload, a share, and the back button. Declare
it in the route's `route.info.ts` (`search: z.object({...})`), read it from the
route wrapper's validated `searchParams`, and use it to build the loader's
`queryOptions({ input })` — so the server prefetches exactly what the URL asks
for, and the client's first render matches without a second request.

`usePersistedViewState` remains for preferences that are not part of the address
(column density, a collapsed panel): persisting those in the URL makes every
toggle a navigation.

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
