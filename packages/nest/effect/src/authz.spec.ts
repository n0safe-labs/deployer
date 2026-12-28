import '@orpc/effect/extensions/effect'

import { call, os } from '@orpc/server'
import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
    effectiveCredentialPermissions,
    type AccessDeclaration,
    type Actor,
    type Permission,
} from '@deployer/auth/authz'

import {
    Authz,
    access,
    authzConfigured,
    authzErrorResponse,
    authzGate,
    authzLive,
    configureAuthz,
    platformRoleStore,
    resolveScope,
    type AuthzOptions,
    type DecisionEvent,
    type PermissionStore,
} from './authz'
import { procedure } from './requirements'

/**
 * The gate is proved through the real builder: a contract declares `access(...)`, `procedure()` appends the gate, and a
 * caller either gets the handler's result or `FORBIDDEN`. That is the whole DX contract, so a unit test of the middleware
 * alone would miss the part that matters — that the declaration on the contract is what the gate reads.
 */
const caller = (role: string, id = 'u1') => ({ auth: { user: { id, role } } })

const store: PermissionStore = {
    capabilities: (actor: Actor) =>
        platformRoleStore().capabilities(actor, { kind: 'platform' }),
    snapshot: () => Effect.succeed({ epoch: 0, roles: [] }),
}

const execContract = os.meta(access({ permission: 'container:exec' }))

afterEach(() => {
    configureAuthz(null)
})

describe('authz gate', () => {
    /** The gate reads the declaration off the implemented procedure; this is the same shape `access()` writes. */
    const withDeclaration = (declaration: AccessDeclaration) => ({
        '~orpc': { meta: { authz: declaration } },
    })
    const run = async (
        declaration: AccessDeclaration,
        context: unknown,
        options: Omit<AuthzOptions, 'store'> & {
            readonly store?: PermissionStore
        } = { mode: 'enforce' }
    ) => {
        const done = vi.fn((result?: unknown) => result ?? 'next')
        const gate = authzGate({ store: options.store ?? store, ...options })
        const outcome = await gate(
            {
                procedure: withDeclaration(declaration),
                context,
                path: [],
                next: done,
            },
            undefined
        )
        return { outcome, done }
    }

    it('lets a granted permission through', async () => {
        const { done } = await run(
            { permission: 'cluster:read' },
            caller('viewer')
        )
        expect(done).toHaveBeenCalled()
    })

    it('refuses with FORBIDDEN when the role lacks the permission', async () => {
        await expect(
            run({ permission: 'container:exec' }, caller('viewer'))
        ).rejects.toMatchObject({
            code: 'FORBIDDEN',
            data: { permission: 'container:exec' },
        })
    })

    it('allows an operator what a viewer is refused', async () => {
        const { done } = await run(
            { permission: 'container:exec' },
            caller('operator')
        )
        expect(done).toHaveBeenCalled()
    })

    it('records a would-deny in shadow mode and lets the call through', async () => {
        const events: DecisionEvent[] = []
        const { done } = await run(
            { permission: 'container:exec' },
            caller('viewer'),
            {
                mode: 'shadow',
                onDecision: (event) => events.push(event),
            }
        )

        expect(done).toHaveBeenCalled()
        expect(events[0]).toMatchObject({
            enforced: false,
            decision: { allowed: false, permission: 'container:exec' },
        })
    })

    it('enforces one area while another is still shadowed (AUTHZ-020)', async () => {
        const modeFor = (permission: Permission) =>
            permission.startsWith('container:')
                ? ('enforce' as const)
                : ('shadow' as const)

        // Same caller, same missing permission: the container area refuses, the user area only logs.
        await expect(
            run({ permission: 'container:exec' }, caller('viewer'), {
                mode: 'shadow',
                modeFor,
            })
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })

        const { done } = await run(
            { permission: 'user:delete' },
            caller('viewer'),
            { mode: 'shadow', modeFor }
        )
        expect(done).toHaveBeenCalled()
    })

    it('the kill switch clamps an enforced area back to shadow, never off (AUTHZ-020)', async () => {
        const events: DecisionEvent[] = []
        const { done } = await run(
            { permission: 'container:exec' },
            caller('viewer'),
            {
                mode: 'enforce',
                modeFor: () => 'shadow',
                onDecision: (event) => events.push(event),
            }
        )

        expect(done).toHaveBeenCalled()
        expect(events[0]).toMatchObject({ mode: 'shadow', enforced: false })
    })

    it('serves a declared-public procedure without an actor', async () => {
        const { done } = await run(
            { public: true, reason: 'liveness probe' },
            {}
        )
        expect(done).toHaveBeenCalled()
    })

    it('serves a `self` procedure to any signed-in caller, whatever their role (DEC-AUTH-27)', async () => {
        const events: DecisionEvent[] = []
        const { done } = await run(
            { self: true, reason: 'own sessions' },
            caller('viewer'),
            {
                mode: 'enforce',
                onDecision: (event) => events.push(event),
            }
        )

        expect(done).toHaveBeenCalled()
        expect(events[0]).toMatchObject({
            enforced: true,
            undeclared: false,
            decision: { allowed: true },
        })
    })

    it('still refuses a `self` procedure without an actor', async () => {
        await expect(
            run({ self: true, reason: 'own sessions' }, {})
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    })

    it('requires an actor for a non-public procedure', async () => {
        await expect(
            run({ permission: 'cluster:read' }, {})
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    })

    it('default-denies an undeclared procedure in enforce and logs it in shadow', async () => {
        const events: DecisionEvent[] = []
        const done = vi.fn((result?: unknown) => result)
        const run = (mode: 'shadow' | 'enforce') =>
            authzGate({
                store,
                mode,
                onDecision: (event) => events.push(event),
            })(
                {
                    procedure: {},
                    context: caller('viewer'),
                    path: [],
                    next: done,
                },
                undefined
            )

        // Enforce refuses a declaration-free procedure as a misconfiguration, so a controller that bypassed the access
        // middleware cannot quietly stay open.
        await expect(run('enforce')).rejects.toMatchObject({
            code: 'INTERNAL_SERVER_ERROR',
        })
        expect(done).not.toHaveBeenCalled()
        expect(events[0]).toMatchObject({
            undeclared: true,
            enforced: true,
            decision: { allowed: false },
        })

        // Shadow records the same would-deny and lets the migration continue observable.
        await run('shadow')
        expect(done).toHaveBeenCalled()
        expect(events[1]).toMatchObject({ undeclared: true, enforced: false })
    })

    it('is the gate `procedure()` appends, on a real contract declaration', async () => {
        configureAuthz({ store, mode: 'enforce' })

        expect(
            procedure(execContract).effect(function* () {
                yield* Effect.void
                return { ok: true as const }
            })
        ).toBeDefined()

        // The declaration reaches the procedure through the contract's metadata: a viewer is refused at call time.
        await expect(
            call(
                procedure(execContract).effect(function* () {
                    yield* Effect.void
                    return { ok: true as const }
                }),
                undefined,
                { context: caller('viewer') }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    })

    it('is not installed at all when the host has not configured authz', () => {
        configureAuthz(null)

        expect(authzConfigured()).toBeNull()
        // `procedure()` builds normally; nothing wraps the handler, so an unconfigured host is byte-identical to before.
        expect(
            procedure(execContract).effect(function* () {
                yield* Effect.void
                return { ok: true as const }
            })
        ).toBeDefined()
    })

    it('gates a `.handler()` procedure too, which `implement()` alone would leave open (SEC-063)', async () => {
        configureAuthz({ store, mode: 'enforce' })

        // The spike result, kept as a test: the gate reads the contract's meta whichever terminal the controller uses, and
        // `implement()` without this builder is ungated — which is why controllers may not call it.
        await expect(
            call(
                procedure(execContract).handler(() => ({ ok: true as const })),
                undefined,
                { context: caller('viewer') }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })

        // The allowed case runs the handler: the gate continues the chain with `next()`. (It used to call oRPC's `done()`,
        // which ends the chain early, so every permitted call returned `undefined` once `AUTHZ_MODE` was not `off`.)
        await expect(
            call(
                procedure(execContract).handler(() => ({ ok: true as const })),
                undefined,
                { context: caller('operator') }
            )
        ).resolves.toEqual({ ok: true })
    })
})

describe('Authz service', () => {
    const layer = (store: PermissionStore) => authzLive(store)

    it('checks and explains against the store on every call', async () => {
        const capabilities = vi.fn(store.capabilities)

        const program = Effect.gen(function* () {
            const authz = yield* Authz
            const allowed = yield* authz.check({
                actor: { id: 'u1', role: 'operator' },
                permission: 'cluster:operate',
                scope: { kind: 'platform' },
            })
            const denied = yield* authz.check({
                actor: { id: 'u1', role: 'viewer' },
                permission: 'cluster:operate',
                scope: { kind: 'platform' },
            })
            const explained = yield* authz.explain({
                actor: { id: 'u1', role: 'operator' },
                permission: 'cluster:operate',
                scope: { kind: 'platform' },
            })
            return { allowed, denied, explained }
        })

        const result = await Effect.runPromise(
            program.pipe(Effect.provide(layer({ capabilities })))
        )

        expect(result.allowed.allowed).toBe(true)
        expect(result.denied.allowed).toBe(false)
        expect(result.explained.capabilities.permissions).toContain(
            'cluster:operate'
        )
        // Each decision is resolved from the store; no stale capabilities survive across calls.
        expect(capabilities).toHaveBeenCalledTimes(3)
    })

    it('does not retain capabilities across check, require and explain in one layer', async () => {
        const capabilities = vi.fn(store.capabilities)

        const program = Effect.gen(function* () {
            const authz = yield* Authz
            const query = {
                actor: { id: 'u1', role: 'viewer' },
                permission: 'cluster:read' as const,
                scope: { kind: 'platform' as const },
            }
            yield* authz.check(query)
            yield* authz.require(query)
            yield* authz.explain(query)
        })

        await Effect.runPromise(
            program.pipe(Effect.provide(layer({ capabilities })))
        )

        expect(capabilities).toHaveBeenCalledTimes(3)
    })

    it('fails `require` with the typed denial, or conceals when read is not held', async () => {
        const run = (store: PermissionStore, permission: Permission) =>
            Effect.gen(function* () {
                const authz = yield* Authz
                yield* authz.require({
                    actor: { id: 'u1', role: 'viewer' },
                    permission,
                    scope: { kind: 'platform' },
                })
            }).pipe(Effect.provide(layer(store)))

        // `viewer` holds no `container:read`, so the refusal must not reveal that the container exists (`DEC-AUTH-14`).
        await expect(
            Effect.runPromise(run(store, 'container:exec'))
        ).rejects.toMatchObject({ _tag: 'NotFoundConcealed' })

        // Read is held, the ACTION is not: that is a 403, and the typed denial names the requirement.
        const reader: PermissionStore = {
            capabilities: (actor) =>
                platformRoleStore().capabilities(actor, { kind: 'platform' }),
            snapshot: () => Effect.succeed({ epoch: 0, roles: [] }),
        }
        await expect(
            Effect.runPromise(run(reader, 'user:update'))
        ).rejects.toMatchObject({
            _tag: 'AuthzDenied',
            permission: 'user:update',
        })
    })

    it('fails closed when the store fails, instead of deciding from nothing', async () => {
        const broken: PermissionStore = {
            capabilities: () => Effect.fail(new Error('db down')),
            snapshot: () => Effect.succeed({ epoch: 0, roles: [] }),
        }

        const program = Effect.gen(function* () {
            const authz = yield* Authz
            return yield* authz.check({
                actor: { id: 'u1', role: 'viewer' },
                permission: 'user:get',
                scope: { kind: 'platform' },
            })
        })

        await expect(
            Effect.runPromise(program.pipe(Effect.provide(layer(broken))))
        ).rejects.toMatchObject({
            _tag: 'AuthzUnavailable',
            kind: 'dependency_missing',
        })
    })

    it('fails closed when the store dies with a defect, instead of deciding from nothing', async () => {
        const broken: PermissionStore = {
            capabilities: () => Effect.die(new Error('db down')),
        }

        const program = Effect.gen(function* () {
            const authz = yield* Authz
            return yield* authz.check({
                actor: { id: 'u1', role: 'viewer' },
                permission: 'user:get',
                scope: { kind: 'platform' },
            })
        })

        await expect(
            Effect.runPromise(program.pipe(Effect.provide(layer(broken))))
        ).rejects.toMatchObject({
            _tag: 'AuthzUnavailable',
            kind: 'dependency_missing',
        })
    })
})

describe('authzErrorResponse (SEC-057)', () => {
    it('maps every typed refusal to one wire answer, and refuses an unknown tag', () => {
        expect(authzErrorResponse({ _tag: 'AuthzDenied' })).toEqual({
            code: 'FORBIDDEN',
            status: 403,
        })
        expect(authzErrorResponse({ _tag: 'NotFoundConcealed' })).toEqual({
            code: 'NOT_FOUND',
            status: 404,
        })
        expect(authzErrorResponse({ _tag: 'StepUpRequired' })).toEqual({
            code: 'STEP_UP_REQUIRED',
            status: 401,
        })
        expect(authzErrorResponse({ _tag: 'ApprovalRequired' })).toEqual({
            code: 'APPROVAL_REQUIRED',
            status: 403,
        })
        expect(authzErrorResponse({ _tag: 'QuotaExceeded' })).toEqual({
            code: 'TOO_MANY_REQUESTS',
            status: 429,
        })
        expect(authzErrorResponse({ _tag: 'AuthzUnavailable' })).toEqual({
            code: 'SERVICE_UNAVAILABLE',
            status: 503,
        })
        // An unmapped error is a refusal, never a pass.
        expect(authzErrorResponse({ _tag: 'SomethingNew' })).toEqual({
            code: 'FORBIDDEN',
            status: 403,
        })
    })
})

describe('resolveScope', () => {
    it('reads a bare id from the input and takes the kind from the path', () => {
        expect(
            resolveScope(
                {
                    permission: 'service:deploy',
                    scope: { by: 'input', path: 'serviceId' },
                },
                { serviceId: 's-1' },
                {}
            )
        ).toEqual({ kind: 'service', id: 's-1' })
    })

    it('reads an explicit {kind,id} at a nested path', () => {
        expect(
            resolveScope(
                {
                    permission: 'deployment:create',
                    scope: { by: 'input', path: 'target' },
                },
                { target: { kind: 'environment', id: 'e-1' } },
                {}
            )
        ).toEqual({ kind: 'environment', id: 'e-1' })
    })

    it('falls back to the platform when the declaration names no scope', () => {
        expect(resolveScope({ permission: 'project:read' }, {}, {})).toEqual({
            kind: 'platform',
        })
    })
})

describe('Authz.live', () => {
    const ceilingStore = (inner: PermissionStore): PermissionStore => ({
        capabilities: (actor, scope) =>
            Effect.map(inner.capabilities(actor, scope), (capabilities) => ({
                ...capabilities,
                permissions: effectiveCredentialPermissions({
                    permissions: capabilities.permissions,
                    ...(actor.credential === undefined
                        ? {}
                        : { credential: actor.credential }),
                    scope,
                }),
            })),
    })

    it('is constructible without a layer, for a caller that already holds an Effect context', async () => {
        const authz = new Authz.live(store)
        const decision = await Effect.runPromise(
            authz.check({
                actor: { id: 'u1', role: 'superAdmin' },
                permission: 'platform.secret:reveal',
                scope: { kind: 'platform' },
            })
        )
        expect(decision.allowed).toBe(true)
    })

    it('does not reuse capabilities across credentials for the same actor and scope', async () => {
        const authz = new Authz.live(ceilingStore(platformRoleStore()))
        const scope = { kind: 'platform' as const }
        const broad = {
            id: 'u1',
            role: 'operator',
            credential: {
                role: 'operator',
                scope: { type: 'platform' as const },
                permissions: ['cluster:read', 'cluster:operate'] as const,
            },
        } satisfies Actor
        const readOnly = {
            ...broad,
            credential: {
                role: 'operator',
                scope: { type: 'platform' as const },
                permissions: ['cluster:read'] as const,
            },
        } satisfies Actor

        const allowed = await Effect.runPromise(
            authz.check({
                actor: broad,
                permission: 'cluster:operate',
                scope,
            })
        )
        const denied = await Effect.runPromise(
            authz.check({
                actor: readOnly,
                permission: 'cluster:operate',
                scope,
            })
        )

        expect(allowed.allowed).toBe(true)
        expect(denied.allowed).toBe(false)
    })

    it('does not reuse capabilities across MFA facts for the same actor and scope', async () => {
        const base = platformRoleStore()
        const mfaStore: PermissionStore = {
            capabilities: (actor, scope) =>
                Effect.map(base.capabilities(actor, scope), (capabilities) =>
                    actor.mfa?.totp === true
                        ? capabilities
                        : {
                              ...capabilities,
                              permissions: capabilities.permissions.filter(
                                  (permission) => permission.endsWith(':read')
                              ),
                          }
                ),
        }
        const authz = new Authz.live(mfaStore)
        const scope = { kind: 'platform' as const }
        const verified: Actor = {
            id: 'u1',
            role: 'operator',
            mfa: { totp: true, passkey: false },
        }
        const unverified: Actor = {
            ...verified,
            mfa: { totp: false, passkey: false },
        }

        const allowed = await Effect.runPromise(
            authz.check({
                actor: verified,
                permission: 'cluster:operate',
                scope,
            })
        )
        const denied = await Effect.runPromise(
            authz.check({
                actor: unverified,
                permission: 'cluster:operate',
                scope,
            })
        )

        expect(allowed.allowed).toBe(true)
        expect(denied.allowed).toBe(false)
    })

    it('reflects a store revocation on the next check and require for the same instance', async () => {
        let permissions: readonly Permission[] = [
            'cluster:read',
            'cluster:operate',
        ]
        const capabilities = vi.fn(() =>
            Effect.succeed({ permissions, sources: ['role operator'] })
        )
        const authz = new Authz.live({ capabilities })
        const query = {
            actor: { id: 'u1', role: 'operator' },
            permission: 'cluster:operate' as const,
            scope: { kind: 'platform' as const },
        }

        const allowed = await Effect.runPromise(authz.check(query))
        expect(allowed.allowed).toBe(true)

        permissions = ['cluster:read']
        const denied = await Effect.runPromise(authz.check(query))
        expect(denied.allowed).toBe(false)
        await expect(
            Effect.runPromise(authz.require(query))
        ).rejects.toMatchObject({
            _tag: 'AuthzDenied',
            permission: 'cluster:operate',
        })
        expect(capabilities).toHaveBeenCalledTimes(3)
    })
})
