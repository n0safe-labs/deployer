import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { APIError, createAuthMiddleware } from 'better-auth/api'
import { bearer, multiSession, openAPI } from 'better-auth/plugins'

import { auditEventFromRequest, type AuthAuditSink } from '../../audit'

import {
    buildTrustedOrigins,
    originMatchedToRequest,
    originOfRequest,
    originSiblingOfRequest,
    platformSiblingOrigins,
} from '../origins'
import {
    deployerUserSchemaPlugin,
    impersonationPlugin,
    masterTokenPlugin,
    loginAsPlugin,
    pushNotificationsPlugin,
    useApiKey,
    useDeviceAuthorization,
    useInvite,
    useLastLoginMethod,
    usePasskey,
    stepUpPlugin,
    useTwoFactor,
} from '../plugins'
import { passkeyCoordinates } from '../plugins/securityPlugins'
import { impersonationWriteGuard } from '../impersonation-write-guard/impersonation-write-guard'
import {
    renderEmailChangeEmail,
    renderEmailChangingEmail,
    renderPasswordResetEmail,
    renderVerifyEmail,
} from '../mail-templates'
import { buildSsoPlugin } from '../sso/provider'
import type { SsoProviderConfig } from '../sso/types'
import {
    sessionTokenPlugin,
    type AuthSessionTokenOptions,
} from './session-token-hook'

import type { MailSink } from '../../mail'
import type { StepUpSink } from '../plugins/step-up/step-up'

/**
 * The Promise-awaitable Drizzle database facade Better Auth's drizzle adapter consumes.
 *
 * Better Auth is Promise-facing: it awaits builders and expects Promise transaction callbacks.
 * Production hands this the shared app's Effect-database thenable facade (no second pool);
 * provisioning uses the same Effect-backed Promise facade.
 */
export type BetterAuthDatabase = Parameters<typeof drizzleAdapter>[0]

/** The environment the factory reads. One named shape, shared by every helper. */ export interface AuthFactoryEnv {
    DEV_AUTH_KEY: string | undefined
    DEFAULT_ADMIN_EMAIL: string | undefined
    NODE_ENV: string
    ENABLE_MASTER_TOKEN?: boolean
    /** The platform secret: required, never read from `process.env` here (the app generates it on first boot, SEC-100). */
    BETTER_AUTH_SECRET: string
    /**
     * The earlier generations of the platform secret, current first, once it has been rotated (SEC-101): Better Auth then
     * seals with the first and still opens what the others sealed, so a rotation signs nobody out. Absent before a
     * rotation, so an install that never rotated keeps its plain-secret behaviour.
     */
    BETTER_AUTH_SECRETS?: { version: number; value: string }[]
    BASE_URL?: string
    APP_URL?: string
    NEXT_PUBLIC_APP_URL?: string
    TRUSTED_ORIGINS?: string
    AUTH_BASE_DOMAIN?: string
    GITHUB_CLIENT_ID?: string
    GITHUB_CLIENT_SECRET?: string
    /** Pins the WebAuthn relying-party ID; defaults to `AUTH_BASE_DOMAIN` without its leading dot. */
    /** HTTP relay for outbound mail (`AUTH-015`); absent means no transport. */
    MAIL_WEBHOOK_URL?: string
    PASSKEY_RPID?: string
    /** Pins the WebAuthn origin(s), comma-separated; defaults to `APP_URL`. */
    PASSKEY_ORIGIN?: string
}

/**
 * Who may create an account through `sign-up` (`AUTH-070`).
 *
 * Sign-up is disabled, so this gate only matters if that ever changes: a deployment that re-enables it MUST supply an
 * authority (a valid invitation or the setup claim), otherwise the hook refuses every sign-up. Absence is closed.
 */
export interface SignUpAuthority {
    /** `true` only when this email holds a usable invitation or setup claim. */
    readonly allows: (email: string) => Promise<boolean>
}

/**
 * Whether a sign-up for this email may proceed. Pure apart from the authority's own lookup, so the refusal policy is
 * testable without a request.
 */
export async function maySignUp(
    options: AuthFactoryOptions,
    email: unknown
): Promise<boolean> {
    if (typeof email !== 'string' || email.trim().length === 0) return false
    if (options.signUp === undefined) return false
    return options.signUp.allows(email.trim().toLowerCase())
}

/** What a deployment may supply in addition to the database and the environment. */
export interface AuthFactoryOptions {
    /**
     * Where auth audit events go (`AUTH-029`). Absent means audited actions are not recorded — the producer is opt-in so
     * a package that builds an auth instance without a database of its own still works.
     */
    readonly audit?: AuthAuditSink
    /**
     * Where step-up proofs go (`AUTH-062`). Absent means verifications are not recorded, and nothing can satisfy a
     * critical-action guard.
     */
    readonly stepUp?: StepUpSink
    /**
     * Whether a session holds a fresh passkey proof (`AUTH-067`). Impersonation is refused without one.
     */
    readonly hasStepUp?: (sessionId: string) => Promise<boolean>
    /**
     * Outbound mail (`AUTH-015`). Absent means the deployment has no transport: password reset is still callable, but the
     * message goes nowhere, so a caller must not tell the user "check your inbox".
     */
    readonly mail?: MailSink
    /**
     * The drizzle table map better-auth resolves its models from (`user`, `session`, …).
     *
     * REQUIRED by the drizzle adapter in better-auth 1.4: it no longer degrades to
     * the database instance's own schema, it throws
     * `Schema not found. Please provide a schema object in the adapter options object`.
     * The tables live in the schema package, which this package must not import, so
     * the owner of the database passes them in.
     */
    readonly schema?: Record<string, unknown>
    /**
     * The only thing that can authorize `sign-up/email` (`AUTH-070`). Absent means nobody can: sign-up stays closed, and
     * a deployment that re-enables it without an invitation authority still refuses every attempt.
     */
    readonly signUp?: SignUpAuthority
    /**
     * Enterprise SSO/OIDC providers (`SEC-080`), loaded and decrypted by the identity service at boot.
     *
     * Better Auth resolves `socialProviders` while initializing, before a request can read the database, so this is a
     * static list — not a loader. Each provider becomes a `signIn.social` target; password, passkey, 2FA and API keys
     * stay registered exactly as before. Absent means no SSO endpoint at all, which is the safe direction for an install
     * that has not configured an IdP.
     */
    readonly sso?: readonly SsoProviderConfig[]
    /**
     * Session-token emission and revocation wiring. Absent means no session token is emitted
     * on Better Auth responses and self-service password changes do not bump the epoch.
     */
    readonly sessionToken?: AuthSessionTokenOptions
}

/** Request-derived values the factory computes and the config builder consumes. */
interface AuthConfigContext {
    origins: string[]
    isHttps: boolean
    schema: Record<string, unknown> | undefined
}

/**
 * The instance this factory returns - INCLUDING its plugin-derived API.
 *
 * WHY AN EXPLICIT RETURN TYPE (TS7056)
 * Declarations are emitted by `pkg-build --types`. With the return type inferred
 * inline, the compiler cannot serialize it into a `.d.ts`:
 *
 *   TS7056: The inferred type of this node exceeds the maximum length the
 *           compiler will serialize. An explicit type annotation is needed.
 *
 * `pkg-build --types` treats that as fatal, so `server/auth.d.ts` was never
 * emitted - and since every downstream package resolves `@deployer/auth` through
 * `dist/types`, that single missing file broke the whole workspace type-check.
 * The types were always correct; only EMIT was impossible.
 *
 * PLUGIN INFERENCE IS LOAD-BEARING.
 * Better Auth derives `auth.api.*`, `$Infer` and the session shape FROM THE
 * PLUGIN LIST in the config. `ReturnType<typeof buildAuthConfig>` IS that config
 * type - the literal type carrying the plugin tuple - so the plugin-derived API
 * is fully preserved. A wide annotation (`Auth<BetterAuthOptions>`) would erase
 * it, and `../types.ts` derives `Auth` / `Session` from this very return, so
 * that loss would silently reach every consumer.
 */
export interface BetterAuthFactoryResult {
    auth: ReturnType<typeof betterAuth<ReturnType<typeof buildAuthConfig>>> & {
        config: ReturnType<typeof buildAuthConfig>
    }
}

/**
 * Build the options object handed to `betterAuth()`.
 *
 * DATABASE BOUNDARY
 * This takes a Promise-awaitable Drizzle `BetterAuthDatabase` because Better Auth remains
 * Promise-facing: its `drizzleAdapter` awaits every query builder and expects a Promise
 * transaction callback. Production hands it the thenable facade over the shared app's Effect
 * database handle (no second pool); provisioning uses the same Effect-backed Promise facade.
 * Keep this library-level type here rather than importing the shared app's alias.
 *
 * WHY A NAMED BUILDER
 * The return type is what `BetterAuthFactoryResult` is derived from, so it has
 * to be reachable by name for the compiler to serialize it. Keeping the config
 * literal inside the factory makes the inferred type anonymous and unprintable
 * (TS7056); naming the builder gives the compiler a referenceable type while
 * still carrying the plugin tuple.
 *
 * The client (`../client/auth-client.ts`) feeds this return type into
 * `inferAdditionalFields<AuthInstance>()`, so the plugin tuple MUST stay
 * concrete here - widening it to a homogeneous array erases every plugin method
 * from the browser client's type.
 */
/**
 * Which dev-only auth doors a deployment would register (`AUTH-003`, `AUTH-043`).
 *
 * A plugin that is not in the list has no endpoint and no middleware to misfire, so "production" is
 * an ABSENCE here, not a runtime flag inside the plugin. The two doors are a platform-wide bypass:
 * the master token authenticates as the master account from a static header, and login-as mints a
 * session for any user id. Both require an explicitly non-production `NODE_ENV` AND a key, plus (for
 * the master token) `ENABLE_MASTER_TOKEN=true` — a strict boolean in `@deployer/env`, so `"false"` is
 * false there.
 */
export function devAuthDoors(
    env: Pick<
        AuthFactoryEnv,
        | 'NODE_ENV'
        | 'DEV_AUTH_KEY'
        | 'ENABLE_MASTER_TOKEN'
        | 'DEFAULT_ADMIN_EMAIL'
    >
): { readonly masterToken: boolean; readonly loginAs: boolean } {
    const devAuthEnabled =
        env.NODE_ENV !== 'production' && (env.DEV_AUTH_KEY ?? '').length > 0
    return {
        masterToken:
            devAuthEnabled &&
            env.ENABLE_MASTER_TOKEN === true &&
            !!env.DEFAULT_ADMIN_EMAIL,
        loginAs: devAuthEnabled,
    }
}

function buildAuthConfig(
    database: BetterAuthDatabase,
    env: AuthFactoryEnv,
    { origins, isHttps, schema }: AuthConfigContext,
    options: AuthFactoryOptions = {}
) {
    const {
        DEV_AUTH_KEY,
        DEFAULT_ADMIN_EMAIL,
        BETTER_AUTH_SECRET,
        BETTER_AUTH_SECRETS,
        BASE_URL,
        GITHUB_CLIENT_ID,
        GITHUB_CLIENT_SECRET,
        APP_URL,
        NEXT_PUBLIC_APP_URL,
        PASSKEY_RPID,
        PASSKEY_ORIGIN,
        AUTH_BASE_DOMAIN,
    } = env

    // ── DEV-ONLY AUTH DOORS ARE NOT EVEN REGISTERED IN PRODUCTION ───────────
    // `masterTokenPlugin` authenticates ANY request as the master account from a
    // static header value, and `loginAsPlugin` mints a session for any user id.
    // Both used to switch on from `DEV_AUTH_KEY` alone (the master token also
    // from `DEFAULT_ADMIN_EMAIL`), so a leaked or compose-defaulted key was a
    // platform-wide auth bypass in production. `devAuthDoors` is the decision, so
    // the exploit path (a production environment with the key set) is testable
    // without a running instance; absence here is what leaves no endpoint behind.
    const devAuthKey = DEV_AUTH_KEY ?? ''
    const doors = devAuthDoors(env)
    const devPlugins = [
        ...(doors.masterToken
            ? [
                  masterTokenPlugin({
                      devAuthKey,
                      masterEmail: DEFAULT_ADMIN_EMAIL ?? '',
                  }),
              ]
            : []),
        ...(doors.loginAs
            ? [
                  loginAsPlugin({
                      devAuthKey,
                      // The door decision, not `process.env` in a bundled file: the
                      // plugin's default reads NODE_ENV at module load, which a build
                      // can freeze.
                      enabled: doors.loginAs,
                  }),
              ]
            : []),
    ]

    return {
        secret: BETTER_AUTH_SECRET,
        ...(BETTER_AUTH_SECRETS === undefined
            ? {}
            : { secrets: BETTER_AUTH_SECRETS }),
        baseURL: BASE_URL ?? process.env.NEXT_PUBLIC_API_URL,
        /**
         * The console hostnames of the domain this request arrived on, on top of the
         * configured list. One instance answers on several domains (loopback, mesh,
         * public), so trusting only one deployment-wide parent would reject the others'
         * consoles (`Invalid origin`, a browser-visible 403).
         */
        trustedOrigins: (request?: Request): string[] => {
            if (request === undefined) return origins
            // The browser's own origin, matched by HOST: TLS terminates at the edge,
            // so the request Better Auth sees is plain HTTP while the origin is HTTPS.
            const fromHeaders = [
                originMatchedToRequest(request, request.headers.get('origin')),
                originMatchedToRequest(request, request.headers.get('referer')),
                originSiblingOfRequest(
                    request.url,
                    request.headers.get('origin')
                ),
                originSiblingOfRequest(
                    request.url,
                    request.headers.get('referer')
                ),
            ].filter((origin): origin is string => origin !== null)
            // Same-origin is always first-party: the console calls the API through its own
            // host (`/api`), and a proxy in front (Next's rewrite) may deliver the request
            // with its own Host while the browser's Origin stays the public one.
            const self = originOfRequest(request)
            return [
                ...new Set([
                    ...origins,
                    ...(self === null ? [] : [self]),
                    ...platformSiblingOrigins(request.url),
                    ...fromHeaders,
                ]),
            ]
        },
        advanced: {
            // Traefik terminates TLS and forwards the client address; without this the rate limiter and the session's
            // `ipAddress` would record the proxy and every client would share one bucket.
            ipAddress: { ipAddressHeaders: ['x-forwarded-for', 'x-real-ip'] },
            // In production with HTTPS, use secure cookies
            // CRITICAL: Must match the isSecure setting in middleware
            useSecureCookies: isHttps,
            // Session cookies are HOST-ONLY on purpose. A pinned `Domain=` can only be
            // right for one domain, and this stack is reachable on several (`*.deployer.localhost`,
            // `*.deployer.internal`, one or more public domains). The console calls the API on the
            // sibling host (`web.<parent>` -> `api.<parent>`), so a cookie scoped to the API host
            // travels on every call; signing in once per domain is the correct model for independent
            // public domains, and a pinned domain would sign in on exactly one of them.
            crossSubDomainCookies: { enabled: false },
        },
        database: drizzleAdapter(database, {
            provider: 'pg',
            ...(schema === undefined ? {} : { schema }),
        }),
        emailAndPassword: {
            // Sign-IN stays on; public sign-UP is closed. This platform has no
            // self-service registration: an account exists only because the
            // operator created one (setup wizard, admin bootstrap) or an admin
            // invited it (the invite plugin provisions through the internal
            // adapter, and invitation is what `disableSignUp` does not touch).
            // Without this, `POST /sign-up/email` was an unauthenticated way to
            // mint a user, and `role` below was writable by anyone.
            enabled: true,
            disableSignUp: true,
            // A self-service password reset ends every session row, not just the current one: the
            // account may be recovering from a compromise. The session-token hook also bumps the
            // global authorization epoch so previously minted short-lived tokens stop verifying.
            revokeSessionsOnPasswordReset: true,
            ...(options.mail === undefined
                ? {}
                : {
                      /**
                       * The link is Better Auth's own, so the token, expiry and redirect handling stay theirs. We only
                       * decide the wording and the transport.
                       */
                      sendResetPassword: async ({
                          user,
                          url,
                      }: {
                          user: { email: string }
                          url: string
                      }) => {
                          const rendered = renderPasswordResetEmail({ url })
                          await options.mail?.send({
                              to: user.email,
                              subject: rendered.subject,
                              text: rendered.text,
                              kind: 'password-reset',
                          })
                      },
                  }),
        },
        // Email verification (`AUTH-015`). It is the same transport as reset: a deployment without one does not offer a
        // flow that would send people to an inbox that never receives the link.
        ...(options.mail === undefined
            ? {}
            : {
                  emailVerification: {
                      sendOnSignUp: true,
                      autoSignInAfterVerification: false,
                      sendVerificationEmail: async ({
                          user,
                          url,
                      }: {
                          user: { email: string }
                          url: string
                      }) => {
                          const rendered = renderVerifyEmail({ url })
                          await options.mail?.send({
                              to: user.email,
                              subject: rendered.subject,
                              text: rendered.text,
                              kind: 'verify-email',
                          })
                      },
                  },
              }),
        // Changing an email address (`AUTH-015`). Only offered when a transport exists: without one the flow would send
        // the person to an inbox that never receives the link, so the feature is absent rather than broken.
        ...(options.mail === undefined
            ? {}
            : {
                  changeEmail: {
                      enabled: true,
                      /**
                       * Confirmations go to BOTH addresses: the new one proves control of it, the old one is the alarm if
                       * somebody else started the change.
                       */
                      sendChangeEmailConfirmation: async ({
                          user,
                          newEmail,
                          url,
                      }: {
                          user: { email: string }
                          newEmail: string
                          url: string
                      }) => {
                          const confirmation = renderEmailChangeEmail({ url })
                          await options.mail?.send({
                              to: newEmail,
                              subject: confirmation.subject,
                              text: confirmation.text,
                              kind: 'email-change',
                          })
                          const alarm = renderEmailChangingEmail({ newEmail })
                          await options.mail?.send({
                              to: user.email,
                              subject: alarm.subject,
                              text: alarm.text,
                              kind: 'email-change',
                          })
                      },
                  },
              }),
        // User columns live in `deployerUserSchemaPlugin` (a server plugin, linked to the client by
        // `deployerUserSchemaClient`): the DB schema file is GENERATED, so the plugin is what keeps the columns across a
        // regen, and `$InferServerPlugin` is what puts them on the client's session type.
        ...(GITHUB_CLIENT_ID && GITHUB_CLIENT_SECRET
            ? {
                  socialProviders: {
                      github: {
                          clientId: GITHUB_CLIENT_ID,
                          clientSecret: GITHUB_CLIENT_SECRET,
                          scope: ['user:email', 'repo'],
                      },
                  },
              }
            : {}),
        session: {
            // ── SESSION POLICY (AUTH-012) ───────────────────────────────────
            // Absolute 30 days, refreshed at most once a day of use: long enough that an operator is not asked to
            // re-authenticate mid-incident, short enough that an abandoned session dies. `freshAge` is what BA's own
            // sensitive endpoints (set-password, change-email, two-factor) demand before acting, which is the
            // step-up the platform relies on instead of a second password prompt.
            expiresIn: 60 * 60 * 24 * 30,
            updateAge: 60 * 60 * 24,
            freshAge: 60 * 60 * 24,
            cookieCache: {
                enabled: true,
                // One minute, not five: the cache is a role/ban snapshot, so its lifetime is how long a demotion or a
                // ban stays invisible to a request that trusts a cached session. Anything that must be exact (the
                // admin hierarchy, the requirement gate) reads the session authoritatively instead.
                maxAge: 60,
            },
        },
        // ── RATE LIMITS (AUTH-012) ──────────────────────────────────────────
        // Per-process memory storage: a multi-replica deployment needs the shared store from SEC-024, which is why the
        // window is generous and the rules are per endpoint rather than global.
        rateLimit: {
            enabled: process.env.AUTH_RATE_LIMIT_ENABLED !== 'false',
            window: 60,
            // 120/min per process is right for production; a development host runs the whole QA and
            // browser suite through the same IP, so it gets a higher ceiling instead of 429s that look
            // like auth failures.
            // Session checks are cheap and a single operator tab asks often; the sign-in rules below
            // keep the real brute-force surface narrow. `AUTH_RATE_LIMIT_MAX` overrides it.
            max: Number(process.env.AUTH_RATE_LIMIT_MAX ?? 2000),
            customRules: {
                '/sign-in/email': { window: 60, max: 10 },
                '/sign-up/email': { window: 60, max: 5 },
                '/forget-password': { window: 300, max: 5 },
                '/invite/create': { window: 60, max: 20 },
                '/invite/validate': { window: 60, max: 10 },
                '/device/approve': { window: 60, max: 20 },
            },
        },
        plugins: [
            // The platform's own `user` columns. Declared as a plugin, not `user.additionalFields`, because
            // `packages/nest/schema/src/global/identity/auth.ts` is GENERATED: a plugin's `schema` is an input to that
            // generation, so a regen keeps `role`/`banned`/`banReason`/`banExpires`/`impersonatedBy`. The client's
            // `deployerUserSchemaClient()` points at this plugin through `$InferServerPlugin`, which is what types them
            // on `session.user`.
            deployerUserSchemaPlugin(),
            // Records every completed factor verification as a step-up for the session that performed it (`AUTH-062`).
            // Absent sink = absent plugin: nothing can satisfy a step-up guard, which is the safe direction.
            ...(options.stepUp === undefined
                ? []
                : [stepUpPlugin(options.stepUp)]),
            // Impersonation (`AUTH-067`): the only writer of `session.impersonated_by`; the admin plugin that used to
            // own a raw endpoint is gone. Registered only with a step-up port, so a deployment that cannot prove a
            // passkey cannot impersonate at all.
            ...(options.hasStepUp === undefined
                ? []
                : [
                      impersonationPlugin({
                          hasStepUp: options.hasStepUp,
                          ...(options.audit === undefined
                              ? {}
                              : { audit: options.audit }),
                      }),
                  ]),
            // API keys replace the hand-rolled ApiKeyService (which issued keys
            // nothing could verify) AND the browser-exposed DEV_AUTH_KEY path:
            // `enableSessionForAPIKeys` turns a key into a real session, so the
            // CLI, scripts, CI and the devtools "act as user" flow all get
            // scoped, expiring, revocable credentials instead of one static
            // platform-wide secret.
            // Device-flow tokens and API keys are accepted as bearer credentials.
            // Without this, `deployer login` stores a token nothing can verify.
            bearer(),
            useApiKey(),
            // One browser, several identities. Better Auth keeps a signed
            // `{prefix}.session_token_multi-<token>` cookie per signed-in account, and
            // `set-active` only swaps which of them is the primary session cookie -
            // signing in again is never required to switch. Capped at 5 accounts
            // (Better Auth's `maximumSessions` default): a 6th sign-in still
            // authenticates, it is just not retained in the device list.
            multiSession(),
            // Present only outside production, and only with an explicit key.
            ...devPlugins,
            openAPI(),
            useInvite({
                inviteDurationDays: 7,
            }),
            pushNotificationsPlugin(),
            // WebAuthn/passkeys. Doubles as the proof-of-physical-presence
            // factor that Agent Auth requires for mutating capabilities, so an
            // AI agent cannot deploy without a real user gesture.
            //
            // The RP ID must be the PARENT domain, not the API's hostname: the browser runs the ceremony on the web
            // origin (`web.<domain>`) while this API answers it on `api.<domain>`, and a credential registered against
            // the wrong RP is rejected by the browser with no way to recover it. `PASSKEY_RPID`/`PASSKEY_ORIGIN` pin
            // them for a deployment whose public hostnames do not follow `AUTH_BASE_DOMAIN`.
            usePasskey({
                rpName: 'Deployer',
                ...passkeyCoordinates({
                    // The WebAuthn relying party is the canonical parent domain, still
                    // stated by `AUTH_BASE_DOMAIN`; the session cookie no longer uses it.
                    authBaseDomain: AUTH_BASE_DOMAIN,
                    appUrl: APP_URL ?? NEXT_PUBLIC_APP_URL,
                    rpIdOverride: PASSKEY_RPID,
                    originOverride: PASSKEY_ORIGIN,
                }),
            }),
            // TOTP + backup codes. `issuer` is required: it is what an
            // authenticator app displays to distinguish this platform's codes
            // from any other.
            useTwoFactor({ issuer: 'Deployer' }),
            // RFC 8628. Lets the CLI authenticate through a browser approval
            // instead of holding a privileged static credential, and provides
            // the approval page Agent Auth reuses for capability grants.
            useDeviceAuthorization(),
            // Records the method used to sign in, so the sign-in page can hint
            // which one the user used last.
            useLastLoginMethod(),
            // Enterprise SSO/OIDC (`SEC-080`). Each configured provider becomes a `signIn.social` target; absent means no
            // provider button and no callback route. Password, passkey, 2FA and device flow above are untouched.
            ...(options.sso === undefined || options.sso.length === 0
                ? []
                : [buildSsoPlugin(options.sso)]),
            // Must stay LAST: this plugin's after hook reads the session state after the
            // two-factor plugin's after hook has cleared a half-authenticated sign-in.
            ...(options.sessionToken === undefined
                ? []
                : [
                      sessionTokenPlugin({
                          ...options.sessionToken,
                          secureCookies: isHttps,
                      }),
                  ]),
        ],
        // ── AUDIT (AUTH-029) ────────────────────────────────────────────────
        // One `after` hook for every endpoint: the mapping decides which requests are audited, so a new provider or a
        // renamed admin route is one row in `audit/request.ts`, not a hook per path here. A sink that is absent leaves
        // the auth config byte-identical to what it was.
        hooks: {
            ...(options.audit === undefined
                ? {}
                : { after: authAuditHook(options.audit) }),
            // `AUTH-070`: if sign-up is ever re-enabled, an account still needs a valid invitation or the setup claim.
            // `DEC-AUTH-25`: an impersonated session is read-only on Better Auth's own endpoints too, not only on oRPC.
            before: beforeGuards(options),
        },
    }
}

/**
 * Run the request guards in order; the first refusal wins.
 *
 * Better Auth accepts one `before` middleware, so compose the sign-up
 * authority and the impersonation write guard here rather than nesting them
 * inside either one.
 */
function beforeGuards(options: AuthFactoryOptions) {
    const signUp = signUpGuard(options)
    const impersonation = impersonationWriteGuard()
    return createAuthMiddleware(async (ctx) => {
        await signUp(ctx)
        await impersonation(ctx)
    })
}

/**
 * Refuse `sign-up/email` unless an invitation authority says yes (`AUTH-070`).
 *
 * With `disableSignUp`, this hook never runs — that is the point: closing sign-up must not depend on one switch. If a
 * deployment re-enables it and forgets the authority, every sign-up is refused rather than becoming an open door.
 */
function signUpGuard(options: AuthFactoryOptions) {
    return createAuthMiddleware(async (ctx) => {
        if (ctx.path !== '/sign-up/email') return
        const email = (ctx.body as { email?: unknown } | undefined)?.email
        if (await maySignUp(options, email)) return
        throw new APIError('FORBIDDEN', {
            message:
                'An account can only be created from a valid invitation or the setup claim.',
        })
    })
}

/**
 * Translate a finished auth request into an audit event.
 *
 * The hook is deliberately silent about failures: an audit write must never fail the sign-in it describes (the sink
 * owns reporting its own errors). `returned` is where Better Auth puts the endpoint's result — for a sign-in, the only
 * place the authenticated user id exists.
 */
function authAuditHook(sink: AuthAuditSink) {
    return createAuthMiddleware((ctx) => {
        const event = auditEventFromRequest({
            path: ctx.path,
            sessionUserId: ctx.context.session?.user.id,
            body: ctx.body,
            returned: (ctx.context as { returned?: unknown }).returned,
            ip: ctx.headers?.get('x-forwarded-for') ?? undefined,
            userAgent: ctx.headers?.get('user-agent') ?? undefined,
        })
        if (event !== null) sink.record(event)
        // `createAuthMiddleware` wants a Promise; the mapping itself is synchronous.
        return Promise.resolve()
    })
}

/**
 * Build the Better Auth instance over a Promise-awaitable Drizzle database facade.
 *
 * Better Auth stays Promise-facing because the library awaits builders and expects Promise
 * transactions. Production passes the thenable facade over the app's Effect database handle
 * (no second pool); provisioning uses the same Effect-backed Promise facade.
 */
export const betterAuthFactory = (
    database: BetterAuthDatabase,
    env: AuthFactoryEnv,
    options: AuthFactoryOptions = {}
): BetterAuthFactoryResult => {
    const { BASE_URL } = env

    // The same list the API's CORS gateway trusts — see `./origins`. Better Auth
    // adds the sibling hostnames of the domain each request arrived on, so one
    // instance serves every lane without listing them.
    const origins = buildTrustedOrigins(env)

    const isHttps = BASE_URL?.startsWith('https://') ?? false

    const config = buildAuthConfig(
        database,
        env,
        { origins, isHttps, schema: options.schema },
        options
    )
    const auth = betterAuth(config)

    return { auth: { ...auth, config } }
}
