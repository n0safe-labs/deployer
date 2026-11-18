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

## 16.2.2 Every loaded page streams

There is no blocking mode and no `instant = false` anywhere in the app. `page()`
awaits `connection()` — which is what marks the route dynamic under
`cacheComponents`, and is cheap — then STARTS the loader and returns:

```tsx
page(
    {
        fallback: <DeploymentsSkeleton />,
        loader: ({ queryClient }) => { void prefetchAll(queryClient, [ … ]) },
    },
    (props) => <View {...props} />
)
```

There is no `stream` flag: `page()` always installs the Suspense boundary
(`fallback`, or `null`), and the loader is always started, never awaited.
`fallback` is the page's own `PageFrame` shape, not a grey block — see
[17 — Console contracts](./17-console-contracts.md) §3.

`dehydrate` runs with `shouldDehydrateQuery: q => q.status !== 'error'`, so the
queries are serialized **pending, promises included**, into the RSC stream. The
page shell paints immediately; the data arrives over the same response.

The client consumes it in one of two ways, and both are correct:

| The view reads with | What the operator sees |
|---|---|
| a suspense hook (`use…Suspense` → `useSuspenseQuery`) | the boundary's fallback until the streamed promise settles |
| a plain `useQuery` | the component's own `isPending` skeleton, resolving from the same streamed promise — **no second request** |

Suspense is opt-in per query because TanStack excludes `suspense` from
`defaultOptions`: a query hook cannot decide that every caller has a boundary. The
hubs opt in for their primary read; everything else keeps its own skeleton.

Boundaries are layered so a suspension never blanks the shell: the dashboard
layout has one around the content, and a streamed hub has its own with the
skeleton it used to render for loading.

## 16.2.2.1 The cookie travels with the query

A streamed fetch outlives the render, and `cookies()` is only guaranteed inside the
request scope. When it was read at fetch time the oRPC plugin got nothing, sent an
unauthenticated request, and the services answered `401 UNAUTHORIZED`.

So `page()` reads the header once — inside the scope, after `connection()` — and
merges it into each query's `context`. The plugin prefers `context.cookie` and never
touches `next/headers` for those reads. Devtools auth is client-only and is skipped
on the server entirely.

Chained reads (`prefetchAndGet`) register their first query before the first
`await`, so the first value streams and the read built from it is fetched by the
client. A page that needs the whole chain server-side would have to move the chain
into the client.

## 16.2.3 State that survives a refresh lives in the URL

A filter, a view mode, a page number the operator chose is **URL state**, not
component state: it must survive a reload, a share, and the back button.

- Declare the keys the route accepts in `route.info.ts` (`search: z.object({...})`).
- For a **list**, read and write them only through `useListQuery`
  (`lib/query/use-list-query.ts`): it owns the grammar, the history mode (filters
  replace, `page`/`view` push) and the chips. The loader cannot know the filters,
  so it prefetches the default input and the client fetches the scoped URL with
  the **same** input builder the view uses — one derivation, one query key.
- For a single-object route, read the validated `searchParams` in the route
  wrapper and build the loader's `queryOptions({ input })` from them, so the
  server prefetches exactly what the URL asks for.

`usePersistedViewState` (`components/dashboard/persisted-state.ts`) remains for
preferences that are not part of the address (column density, a collapsed
panel). Never filters: a filter in localStorage is invisible in a shared link and
disagrees with the URL after Back. Persisting a filter makes every toggle a
navigation, which is why it is in the URL instead.

The pane pair (`?pane=<kind>:<id>`, `?compare=`) is written through nuqs as well
(`lib/query/panes.ts`); a secondary surface is never `useState`.

## 16.2.4 What the shell actually contains

PPR is only worth having if the prerendered shell is useful. Measured on a
production build:

| Route | Shell |
|---|---|
| `/` | 160 words — hero, feature copy, "Sign in" (the whole landing page) |
| `/dashboard/nodes` | 114 words — chrome, the real rail, and the Nodes page frame |
| `/dashboard/network` | 142 words — chrome + frame, including the page's long intro |
| `/dashboard/docker` | 136 words — chrome, the engine header and its tab strip |

Nothing above `children` may read request data. Four rules produce those numbers:

1. **A page with no params and no search must not read URL data.** `createPage`
   skips `await props.params` / `await props.searchParams` when the schema has no
   keys. Awaiting them is a dynamic API, and it turned the landing page's hero into
   a dynamic hole (shell: the words "Loading…").
2. **The dashboard layout reads neither the session nor `usePathname`.**
   `createSessionLayout` awaited the session above everything, which made the whole
   subtree dynamic; starting the read fire-and-forget is not an alternative —
   `cookies()` rejects when the prerender completes unless it is awaited in a
   boundary. Consumers use `useSession` (one React Query entry for the app); the
   middleware is the server-side gate. URL data needs a boundary that is a direct
   server child, and `SidebarProvider` (client) wraps both the rail and
   `{children}`, so that shape cannot exist: the rail and breadcrumbs load
   browser-only (`DashboardSidebarLive`, `DashboardBreadcrumbsLive`).
3. **The rail in the shell is the real rail.** `DashboardSidebarLive` renders
   `DashboardSidebarShell` until the browser takes over: the same header, links,
   groups and icons, with no active route. Every link is a real `<a>`, so the rail
   is usable before hydration; the live rail then adds active state. Its project
   list shows row-shaped bones, never the words "Loading…".
4. **`page({ fallback })` is the page's frame, not a grey block.** `PageFrame`
   renders the SAME `PageHeader` the view renders (no type ramp to jump), then a
   body reserve at `contentShape`'s height (plus a toolbar line when `strip`).
   A fallback that draws header *bones* below a real header shows two headers; a
   fallback with no block leaves the page empty until data lands.

Consequence: no global loading screen. `app/loading.tsx` returns `null` (the
boundary is load-bearing, the spinner was not), and the root `app/layout.tsx`
renders `children` directly instead of behind a `Loader`.

Two URL reads used to defeat that and were removed:

- **The client page wrapper** (`page-wrappers/client.tsx`) read `useParams()` and
  the nuqs-backed search state on EVERY page, including routes whose schemas
  declare nothing. Both are URL data; Next reported
  `instant-shell-url-data` on navigation and the nuqs adapter had to be mounted
  in the root layout. The wrapper now renders a URL-free body unless the route
  declares params or search keys.
- **The loader** started its prefetches even when the request carried no cookie
  at all, so every query answered 401 and the failures were dehydrated as
  *pending* promises — the browser logged "a query that was dehydrated as
  pending ended up rejecting". An empty jar now skips the loader; the page's own
  request (after the middleware gate) or the client fetches the data.

A shell that is only `animate-pulse` divs is a regression, not a feature: the test is
the visible text in `.next/server/app/<route>.html`, not the `◐` marker.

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
- [17 — Console contracts](./17-console-contracts.md)
