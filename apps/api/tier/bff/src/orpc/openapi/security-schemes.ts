import type { OpenAPIV3_2 } from '@orpc/openapi'

/**
 * The authentication spellings this API actually accepts, as OpenAPI
 * security schemes.
 *
 * ── COOKIE NAME SOURCE ───────────────────────────────────────────────────────
 * `better-auth.session_token` is Better Auth's default session cookie: the
 * auth factory (`packages/auth/src/server/auth.ts`) sets no `cookiePrefix`
 * override, and the dashboard's session gate accepts that spelling plus its
 * `__Secure-` HTTPS variant (`apps/dashboard/src/middlewares/gates/WithAuth.ts`
 * lists `better-auth.session_token` and `__Secure-better-auth.session_token`).
 * `useSecureCookies: isHttps` in the same factory is what selects the variant,
 * so the description names both instead of pretending there is one.
 *
 * ── OTHER SPELLINGS ──────────────────────────────────────────────────────────
 * `bearerAuth` — the SDK sends every credential as
 * `Authorization: Bearer <token>` (`packages/sdk/src/http.ts`, `authHeaders`);
 * at the BFF edge a `Bearer dk_…` token is read as an API key
 * (`apps/api/tier/bff/src/clients/service-auth-context.edge.ts`, `apiKeyOf`),
 * and Better Auth's `bearer()` plugin accepts session tokens the same way.
 * `apiKeyHeader` — `x-api-key` is the header spelling Better Auth's api-key
 * plugin reads, and the edge accepts it beside the Bearer form; the SDK sends
 * it whenever the token is a `dk_` key.
 *
 * ── WHY SCHEMES ONLY, NO PER-OPERATION `security` ────────────────────────────
 * Whether a procedure requires auth is declared by its controller's access
 * middleware, not by the contract this generator walks — and the surface
 * genuinely mixes public procedures (sign-in, health, invitation preview)
 * with authenticated ones. Stamping one global `security` requirement, or
 * guessing per operation, would mislabel endpoints in the public document.
 * The schemes are published so clients and tooling can reference the real
 * spellings; per-operation requirements belong to a future contract-level
 * declaration, not to inference here.
 */

/** The Better Auth session cookie (non-secure spelling; see header note). */
export const SESSION_COOKIE_NAME = 'better-auth.session_token' as const

/** The header spelling of an API key (`dk_…`). */
export const API_KEY_HEADER_NAME = 'x-api-key' as const

export type SecuritySchemeName = 'sessionCookie' | 'bearerAuth' | 'apiKeyHeader'

/**
 * Scheme definitions merged into `components.securitySchemes` of the
 * generated document (via the generator's `base`, then downgraded with the
 * rest of the document to OpenAPI 3.1).
 */
export const SECURITY_SCHEMES: Record<
    SecuritySchemeName,
    OpenAPIV3_2.SecuritySchemeObject
> = {
    sessionCookie: {
        type: 'apiKey',
        in: 'cookie',
        name: SESSION_COOKIE_NAME,
        description:
            'Better Auth session cookie. On HTTPS deployments the same ' +
            'cookie carries the `__Secure-` prefix ' +
            '(`__Secure-better-auth.session_token`): the auth factory ' +
            'enables `useSecureCookies` for HTTPS and sets no cookie-prefix ' +
            'override.',
    },
    bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        description:
            'A session token, or an API key (`dk_…`) presented as a Bearer ' +
            'credential. The SDK sends `Authorization: Bearer <token>` on ' +
            'every authenticated call.',
    },
    apiKeyHeader: {
        type: 'apiKey',
        in: 'header',
        name: API_KEY_HEADER_NAME,
        description:
            'An API key (`dk_…`) in the `x-api-key` header — the spelling ' +
            "Better Auth's api-key plugin reads, and that the BFF edge " +
            'accepts beside the Bearer form.',
    },
}
