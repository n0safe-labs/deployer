import withAuthModule from './middlewares/gates/WithAuth'
import withEnvModule from './middlewares/gates/WithEnv'
import withHeadersModule from './middlewares/gates/WithHeaders'
import withHealthCheckModule from './middlewares/gates/WithHealthCheck'
import withLegacyRedirectsModule from './middlewares/gates/WithLegacyRedirects'
import { stackMiddlewares } from './middlewares/utils/stackMiddlewares/stackMiddlewares'

/**
 * The dashboard proxy (Next 16 renamed the middleware file convention to
 * `proxy`: `src/proxy.ts`, same level as `src/app`). Verified against the
 * installed Next 16.5.1 docs in `node_modules/next/dist/docs/`:
 * `app/api-reference/file-conventions/proxy.md` and
 * `app/getting-started/proxy.md`.
 *
 * - Single handler: this file default-exports ONE function. All gates are
 *   composed by `stackMiddlewares` (first = outermost):
 *   LegacyRedirects → Env → HealthCheck → Auth → Headers (innermost).
 * - `config.matcher` MUST be a literal constant: Next statically analyses it
 *   at build time ("The `matcher` values need to be constants so they can be
 *   statically analyzed at build-time. Dynamic values such as variables will
 *   be ignored." — proxy.md, Matcher). Hence the literal `['/:path*']` below
 *   on one line: the proxy runs on every request and each gate decides at
 *   runtime (public/API/static paths pass through — see WithAuth/WithEnv/
 *   WithHealthCheck decisions and the WithHeaders pass-through, which is
 *   what keeps `/api/*` SSE streaming untouched).
 * - Runtime: Proxy defaults to the Node.js runtime and the `runtime` config
 *   option is NOT available in proxy files — setting it throws at build
 *   (proxy.md, Runtime; messages/middleware-to-proxy.md). So no `runtime`
 *   export here; `fetch`, `AbortSignal.timeout` and `process.env` (via
 *   `@/lib/api-url`) are simply available.
 *
 * Setup gate SKIPPED, deliberately: archived `WithSetup` depended on a setup
 * contract surface that does not reach this app — `setupContract` is not part
 * of the `bffContract` router composition in
 * `packages/contracts/bff/index.ts` (it is only re-exported), and the
 * dashboard contains no `orpc.setup.*` usage. A fake gate here would guard
 * nothing; revisit only when a setup surface is actually composed into the
 * dashboard's contract.
 *
 * No `compress` knob exists for proxy (that lives in `next.config.ts`, which
 * disables compression so SSE is never buffered); this proxy preserves that
 * by passing `/api/*` straight through.
 */
const proxy = stackMiddlewares([
    withLegacyRedirectsModule,
    withEnvModule,
    withHealthCheckModule,
    withAuthModule,
    withHeadersModule,
])

export default proxy

export const config = { matcher: ['/:path*'] }
