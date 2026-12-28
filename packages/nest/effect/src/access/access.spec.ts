import '@orpc/effect/extensions/effect'

import { oc } from '@orpc/contract'
import { call } from '@orpc/server'
import { Context, Effect } from 'effect'
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    expectTypeOf,
    it,
    vi,
} from 'vitest'
import z from 'zod/v4'

import { Actor as CoreActor, CurrentActor } from '@n0safe-labs/effect-core'

import type { Actor, CapabilitySet, Permission } from '@deployer/auth/authz'

import {
    type AuthzOptions,
    type DecisionEvent,
    type PermissionStore,
} from '../authz'
import { procedure, type RequiredBy } from '../requirements'

import {
    AccessPolicy,
    accessDecisionLog,
    accessDeferred,
    accessDelegated,
    accessDescriptorOf,
    accessDescriptorsOfProcedure,
    accessOfProcedure,
    accessPublic,
    accessRequired,
    accessSelf,
    anyOf,
    assertAccessDeclared,
    auditController,
    Authorized,
    auditRouter,
    clearAccessDecisionLog,
    defineResource,
    noteAccessMode,
    ScopeNotFound,
    ServiceScope,
    SubjectCapabilities,
    type AuthenticatedContext,
    type ContractInput,
    type ScopeResolverShape,
} from './index'

/**
 * The access middleware is proved through the real builder, on a real contract: what the controller writes is what the
 * caller experiences, and the types are asserted next to the behaviour they guard.
 */
const Service = defineResource('service', {
    scope: 'service',
    idKey: 'serviceId',
})
const User = defineResource('user', { scope: 'platform', idKey: 'userId' })

const deploy = oc.input(
    z.object({ serviceId: z.string(), force: z.boolean().optional() })
)
const list = oc.input(z.object({}))
const update = oc.input(z.object({ userId: z.string() }))
const nested = oc.input(
    z.object({
        params: z.object({ id: z.string() }),
        body: z.object({ role: z.string() }),
    })
)

type Ctx = AuthenticatedContext & {
    readonly 'effect/context'?: Context.Context<never>
}

/** The policy every case runs under; a case sets it before it calls, and the next case starts from `off` again. */
const OFF: AuthzOptions = {
    store: {
        capabilities: () => Effect.succeed({ permissions: [], sources: [] }),
        snapshot: () => Effect.succeed({ epoch: 0, roles: [] }),
    },
    mode: 'off',
}
let policy: AuthzOptions = OFF
const setPolicy = (next: AuthzOptions | null): void => {
    policy = next ?? OFF
}

/** A request as it reaches the access check: `requireAuth()` has run (an actor, provided), the policy and any plugins are in the Effect context. */
const caller = (id: string, extra?: Context.Context<never>): Ctx => {
    const base = Context.make(AccessPolicy, policy).pipe(
        Context.add(CurrentActor, CoreActor.user(id, 'user'))
    )
    return {
        auth: { isLoggedIn: true, user: { id } },
        'effect/context':
            extra === undefined ? base : Context.merge(base, extra),
    }
}

/** A store that grants by (kind, id): the stand-in for grants until the database-backed store lands. */
const storeOf = (
    grants: Readonly<Record<string, readonly Permission[]>>
): PermissionStore => ({
    capabilities: (_actor: Actor, scope): Effect.Effect<CapabilitySet> =>
        Effect.succeed({
            permissions: grants[`${scope.kind}:${scope.id ?? ''}`] ?? [],
            sources: [`grant ${scope.kind}:${scope.id ?? ''}`],
        }),
    snapshot: () => Effect.succeed({ epoch: 0, roles: [] }),
})

/** `service -> project` for a known id, `ScopeNotFound` otherwise. */
const serviceScope: ScopeResolverShape = {
    kind: 'service',
    lineage: (id) =>
        id === 'ghost'
            ? Effect.fail(new ScopeNotFound({ scopeKind: 'service', id }))
            : Effect.succeed([
                  { kind: 'service', id },
                  { kind: 'project', id: 'p1' },
              ]),
    facts: () => Effect.succeed({}),
}
const withScope = Context.make(ServiceScope, serviceScope)

afterEach(() => {
    setPolicy(null)
})

describe('accessRequired', () => {
    const deployProcedure = () =>
        procedure<typeof deploy, Ctx>(deploy)
            .use(accessRequired(Service.can('deploy')))
            .effect(function* ({ context }) {
                yield* Effect.void
                return {
                    scope: context.access.service.scope,
                    via: context.access.service.via,
                }
            })
    const run = (ctx: Ctx, input = { serviceId: 'svc1' }) =>
        call(deployProcedure(), input, { context: ctx })

    it('allows a caller who holds the permission on a scope above the service', async () => {
        setPolicy({
            store: storeOf({ 'project:p1': ['service:deploy'] }),
            mode: 'enforce',
        })
        await expect(run(caller('u1', withScope))).resolves.toMatchObject({
            via: 'permission',
            scope: { kind: 'service', id: 'svc1' },
        })
    })

    it('refuses a caller who holds it only on a sibling', async () => {
        setPolicy({
            store: storeOf({ 'project:p2': ['service:deploy'] }),
            mode: 'enforce',
        })
        await expect(run(caller('u1', withScope))).rejects.toMatchObject({
            code: 'FORBIDDEN',
        })
    })

    it('lets a platform grant reach every service', async () => {
        setPolicy({
            store: storeOf({ 'platform:': ['service:deploy'] }),
            mode: 'enforce',
        })
        await expect(run(caller('u1', withScope))).resolves.toMatchObject({
            via: 'permission',
        })
    })

    it('conceals a scope that does not exist as a 404', async () => {
        setPolicy({
            store: storeOf({ 'platform:': ['service:deploy'] }),
            mode: 'enforce',
        })
        await expect(
            run(caller('u1', withScope), { serviceId: 'ghost' })
        ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    })

    it('fails loudly, as a missing service, when the service forgot to provide the scope plugin', async () => {
        // The type system already refuses this at boot (the plugin is a requirement of the procedure); this is the runtime backstop.
        setPolicy({ store: storeOf({}), mode: 'enforce' })
        await expect(run(caller('u1'))).rejects.toThrow(
            'Service not found: access/ServiceScope'
        )
    })

    it('logs but does not block in shadow mode, and records the decision', async () => {
        const events: DecisionEvent[] = []
        setPolicy({
            store: storeOf({}),
            mode: 'shadow',
            onDecision: (e) => events.push(e),
        })
        await expect(run(caller('u1', withScope))).resolves.toMatchObject({
            via: 'permission',
        })
        expect(events[0]).toMatchObject({
            enforced: false,
            decision: { allowed: false },
        })
    })

    it('records `off` instead of hiding it, and does no lookup', async () => {
        const capabilities = vi.fn(() =>
            Effect.succeed({ permissions: [], sources: [] })
        )
        setPolicy({ store: { capabilities }, mode: 'off' })
        await expect(run(caller('u1'))).resolves.toMatchObject({ via: 'off' })
        expect(capabilities).not.toHaveBeenCalled()
    })

    it('answers 401 when there is no actor, whatever the mode', async () => {
        setPolicy({ store: storeOf({}), mode: 'off' })
        await expect(
            // @ts-expect-error an anonymous caller is exactly what the types forbid; the runtime must still answer 401
            call(deployProcedure(), { serviceId: 's' }, { context: {} })
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    })
})

describe('the decision log at the gate', () => {
    const guarded = () =>
        procedure<typeof deploy, Ctx>(deploy)
            .use(accessRequired(Service.can('deploy')))
            .effect(function* () {
                yield* Effect.void
                return 1
            })

    beforeEach(() => {
        clearAccessDecisionLog()
        noteAccessMode('shadow')
    })
    afterEach(() => {
        clearAccessDecisionLog()
    })

    it('a shadow would-deny is recorded as 403 and the request still runs', async () => {
        setPolicy({ store: storeOf({}), mode: 'shadow' })
        await expect(
            call(
                guarded(),
                { serviceId: 'svc1' },
                { context: caller('u1', withScope) }
            )
        ).resolves.toBe(1)
        expect(accessDecisionLog()).toMatchObject([
            {
                permission: 'service:deploy',
                resource: 'service',
                action: 'deploy',
                decision: 'deny',
                wouldStatus: 403,
                wouldCode: 'FORBIDDEN',
                enforced: false,
                mode: 'shadow',
                actor: { role: 'user', kind: 'user' },
            },
        ])
        expect(JSON.stringify(accessDecisionLog())).not.toContain('u1')
    })

    it('an enforced denial is recorded and enforced', async () => {
        setPolicy({ store: storeOf({}), mode: 'enforce' })
        await expect(
            call(
                guarded(),
                { serviceId: 'svc1' },
                { context: caller('u1', withScope) }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(accessDecisionLog()).toMatchObject([
            {
                decision: 'deny',
                wouldStatus: 403,
                enforced: true,
                mode: 'enforce',
            },
        ])
    })

    it('an allow is recorded too', async () => {
        setPolicy({
            store: storeOf({ 'project:p1': ['service:deploy'] }),
            mode: 'enforce',
        })
        await expect(
            call(
                guarded(),
                { serviceId: 'svc1' },
                { context: caller('u1', withScope) }
            )
        ).resolves.toBe(1)
        expect(accessDecisionLog()).toMatchObject([
            { decision: 'allow', wouldStatus: 200, wouldCode: 'OK' },
        ])
    })

    it('records a declaration that has no catalog permission, with its reason', async () => {
        const open = procedure<typeof list, object>(list)
            .use(
                accessPublic('a compose probe calls liveness without a session')
            )
            .effect(function* () {
                yield* Effect.void
                return 'ok'
            })
        await expect(call(open, {}, { context: {} })).resolves.toBe('ok')
        expect(accessDecisionLog()).toMatchObject([
            {
                permission: 'access:public',
                resource: 'access',
                action: 'public',
                decision: 'allow',
                reason: 'a compose probe calls liveness without a session',
                enforced: false,
            },
        ])
    })
})

describe('platform resources and the subject', () => {
    it('checks a platform permission with no id', async () => {
        setPolicy({
            store: storeOf({ 'platform:': ['user:list'] }),
            mode: 'enforce',
        })
        const p = procedure<typeof list, Ctx>(list)
            .use(accessRequired(User.can('list')))
            .effect(function* ({ context }) {
                yield* Effect.void
                return context.access.user.scope
            })
        await expect(call(p, {}, { context: caller('u1') })).resolves.toEqual({
            kind: 'platform',
        })
        await expect(
            call(p, {}, { context: caller('u1') })
        ).resolves.toBeDefined()
    })

    it("refuses without the permission, and passes `.orSelf()` for the caller's own id", async () => {
        setPolicy({ store: storeOf({}), mode: 'enforce' })
        const p = procedure<typeof update, Ctx>(update)
            .use(accessRequired(User.can('update').orSelf()))
            .effect(function* ({ context }) {
                yield* Effect.void
                return context.access.user.via
            })
        await expect(
            call(p, { userId: 'other' }, { context: caller('u1') })
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(
            call(p, { userId: 'u1' }, { context: caller('u1') })
        ).resolves.toBe('self')
    })
})

describe('a nested id', () => {
    const SubjectUser = defineResource('user', {
        scope: 'platform',
        idKey: 'id',
    })
    const setRole = () =>
        procedure<typeof nested, Ctx>(nested)
            .use(
                accessRequired(
                    SubjectUser.can('set-role')
                        .on<ContractInput<typeof nested>>(
                            ({ input }) => input.params.id
                        )
                        .orSelf()
                )
            )
            .effect(function* ({ context }) {
                yield* Effect.void
                return context.access.user.via
            })

    it('reads the id at the dotted path', async () => {
        setPolicy({
            store: storeOf({ 'platform:': ['user:set-role'] }),
            mode: 'enforce',
        })
        await expect(
            call(
                setRole(),
                { params: { id: 'other' }, body: { role: 'admin' } },
                { context: caller('u1') }
            )
        ).resolves.toBe('permission')
        // the caller's own id passes through `.orSelf()` without any permission
        setPolicy({ store: storeOf({}), mode: 'enforce' })
        await expect(
            call(
                setRole(),
                { params: { id: 'u1' }, body: { role: 'admin' } },
                { context: caller('u1') }
            )
        ).resolves.toBe('self')
    })

    it('types the mapping by the contract, and refuses a procedure of another shape', () => {
        // the field is checked against the contract named in the type argument
        SubjectUser.can('update').on<ContractInput<typeof deploy>>(
            // @ts-expect-error `deploy` has no `params.id`
            ({ input }) => input.params.id
        )
        // and `.use` checks that contract's shape against the procedure it is used on
        procedure<typeof list, Ctx>(list).use(
            // @ts-expect-error `list` has no `serviceId`
            accessRequired(
                Service.can('deploy').on<ContractInput<typeof deploy>>(
                    ({ input }) => input.serviceId
                )
            )
        )
    })
})

describe('the other forms', () => {
    it('accessPublic needs a reason and lets an anonymous caller through', async () => {
        expect(() => accessPublic(' ')).toThrow('reason')
        const p = procedure<typeof list, object>(list)
            .use(accessPublic('health probe'))
            .effect(function* ({ context }) {
                yield* Effect.void
                return context.access.public.reason
            })
        await expect(call(p, {}, { context: {} })).resolves.toBe('health probe')
    })

    it('accessSelf and accessDeferred need an actor', async () => {
        const self = procedure<typeof list, Ctx>(list)
            .use(
                accessSelf(
                    'their own sessions',
                    ({ context }) => context.auth.user.id
                )
            )
            .effect(function* () {
                yield* Effect.void
                return 'ok' as const
            })
        // @ts-expect-error an anonymous caller is what the types forbid; the runtime must still answer 401
        await expect(call(self, {}, { context: {} })).rejects.toMatchObject({
            code: 'UNAUTHORIZED',
        })
        await expect(call(self, {}, { context: caller('u1') })).resolves.toBe(
            'ok'
        )
        expect(() => accessDeferred('')).toThrow('reason')
    })

    it('refuses a project-scoped key on an account-level self route (AUTH-056)', async () => {
        const self = procedure<typeof list, Ctx>(list)
            .use(
                accessSelf(
                    'their own sessions',
                    ({ context }) => context.auth.user.id
                )
            )
            .effect(function* () {
                yield* Effect.void
                return 'ok' as const
            })
        const scoped = {
            ...caller('u1'),
            auth: {
                isLoggedIn: true,
                user: {
                    id: 'u1',
                    credential: {
                        role: 'viewer',
                        scope: { type: 'project', projectId: 'p-1' },
                        permissions: ['project:read'],
                    },
                },
            },
        } as unknown as Ctx

        await expect(call(self, {}, { context: scoped })).rejects.toMatchObject(
            { code: 'FORBIDDEN' }
        )
    })

    it('accessDelegated needs a reason, takes no actor, and is never the public surface', async () => {
        expect(() => accessDelegated(' ')).toThrow('reason')
        const p = procedure<typeof list, object>(list)
            .use(accessDelegated('health is decided by svc-health'))
            .effect(function* ({ context }) {
                yield* Effect.void
                return context.access.delegated.reason
            })
        await expect(call(p, {}, { context: {} })).resolves.toBe(
            'health is decided by svc-health'
        )
        const audit = auditRouter({ p })
        expect(audit.publicSurface).toEqual([])
        expect(audit.delegated).toEqual([
            { path: 'p', reason: 'health is decided by svc-health' },
        ])
    })

    it('every access middleware carries a descriptor the boot audit can read', () => {
        expect(
            accessDescriptorOf(accessRequired(Service.can('read')))
        ).toMatchObject({
            kind: 'required',
            requirements: [
                {
                    permission: 'service:read',
                    scope: 'service',
                    key: 'serviceId',
                },
            ],
        })
        expect(
            accessDescriptorOf(
                accessSelf('x', ({ context }) => context.auth.user.id)
            )
        ).toMatchObject({ kind: 'self' })
        expect(accessDescriptorOf(accessPublic('x'))).toMatchObject({
            kind: 'public',
        })
        expect(accessDescriptorOf(accessDeferred('x'))).toMatchObject({
            kind: 'deferred',
        })
        expect(accessDescriptorOf(() => 1)).toBeUndefined()
    })

    it('the descriptor survives `.use()` onto a procedure, and the audit reads it', () => {
        const guarded = procedure<typeof deploy, Ctx>(deploy)
            .use(accessRequired(Service.can('deploy')))
            .effect(function* () {
                yield* Effect.void
                return 1
            })
        expect(accessOfProcedure(guarded)).toMatchObject({ kind: 'required' })
    })
})

describe('a mapped requirement is audited too', () => {
    it('reads the permission and scope off a mapped requirement without a request', () => {
        const mapped = accessRequired(
            Service.can('update').on(
                ({ input }: { input: { params: { id: string } } }) =>
                    input.params.id
            )
        )
        expect(accessDescriptorOf(mapped)).toMatchObject({
            kind: 'required',
            requirements: [
                {
                    permission: 'service:update',
                    scope: 'service',
                    mapped: true,
                },
            ],
        })
    })
})

describe('boot audit', () => {
    const guarded = () =>
        procedure<typeof deploy, Ctx>(deploy)
            .use(accessRequired(Service.can('deploy')))
            .effect(function* () {
                yield* Effect.void
                return 1
            })
    const open = () =>
        procedure<typeof list, Ctx>(list).effect(function* () {
            yield* Effect.void
            return 1
        })
    const health = () =>
        procedure<typeof list, object>(list)
            .use(accessPublic('liveness probe'))
            .effect(function* () {
                yield* Effect.void
                return 1
            })
    const deferred = () =>
        procedure<typeof list, Ctx>(list)
            .use(accessDeferred('scope known after load'))
            .effect(function* () {
                yield* Effect.void
                return 1
            })

    const router = {
        service: { deploy: guarded(), sneaky: open() },
        health: health(),
        transfer: deferred(),
    }

    it('lists what declared, what did not, the public surface and the deferred ones', () => {
        expect(auditRouter(router)).toEqual({
            declared: ['service.deploy', 'health', 'transfer'],
            undeclared: ['service.sneaky'],
            ambiguous: [],
            publicSurface: [{ path: 'health', reason: 'liveness probe' }],
            deferred: ['transfer'],
            delegated: [],
        })
    })

    it('refuses an undeclared procedure that is not in the ledger', () => {
        expect(assertAccessDeclared(auditRouter(router), [])).toEqual({
            violations: ['service.sneaky'],
            stale: [],
        })
    })

    it('tolerates a ledgered one, and reports a stale ledger entry', () => {
        expect(
            assertAccessDeclared(auditRouter(router), [
                'service.sneaky',
                'service.deploy',
            ])
        ).toEqual({ violations: [], stale: ['service.deploy'] })
    })

    it('audits a controller by calling its methods, as the host mounts them', () => {
        class Ctrl {
            guarded() {
                return guarded()
            }
            sneaky() {
                return open()
            }
            helper() {
                return 'not a procedure'
            }
        }
        expect(auditController(new Ctrl())).toMatchObject({
            declared: ['guarded'],
            undeclared: ['sneaky'],
        })
    })

    it('treats a value that is not a procedure as nothing, not as a violation', () => {
        expect(auditRouter({ a: 1, b: null, c: { d: 'x' } })).toEqual({
            declared: [],
            undeclared: [],
            ambiguous: [],
            publicSurface: [],
            deferred: [],
            delegated: [],
        })
    })

    it('reports a procedure that declared more than one access middleware', () => {
        const twice = procedure<typeof deploy, Ctx>(deploy)
            .use(accessRequired(Service.can('deploy')))
            .use(accessPublic('and also open'))
            .effect(function* () {
                yield* Effect.void
                return 1
            })
        const audit = auditRouter({ deploy: twice })
        expect(audit.ambiguous).toEqual([
            {
                path: 'deploy',
                count: 2,
                kinds: ['required', 'public'],
            },
        ])
        // The first descriptor is still what the surface lists report: the audit names the clash instead of losing the
        // declaration entirely.
        expect(audit.declared).toEqual(['deploy'])
        expect(accessDescriptorsOfProcedure(twice)).toHaveLength(2)
        expect(accessOfProcedure(twice)).toMatchObject({ kind: 'required' })
    })

    it('a procedure declares exactly one: an ambiguity is a boot violation, not a silence', () => {
        const twice = procedure<typeof deploy, Ctx>(deploy)
            .use(accessRequired(Service.can('deploy')))
            .use(accessRequired(Service.can('update')))
            .effect(function* () {
                yield* Effect.void
                return 1
            })
        const verdict = assertAccessDeclared(auditRouter({ twice }), [])
        expect(verdict.violations).toEqual([
            'twice declares 2 access middlewares (required, required); a procedure declares exactly one',
        ])
        expect(verdict.stale).toEqual([])
    })
})

describe('types', () => {
    it("adds the policy and the scope plugin a requirement reads to the procedure's requirements", () => {
        const platformOnly = procedure<typeof list, Ctx>(list)
            .use(accessRequired(User.can('list')))
            .effect(function* () {
                yield* Effect.void
                return 1
            })
        const scoped = procedure<typeof deploy, Ctx>(deploy)
            .use(accessRequired(Service.can('deploy')))
            .effect(function* () {
                yield* Effect.void
                return 1
            })
        const requirementsOf = <P>(_procedure: P) =>
            expectTypeOf<RequiredBy<P>>()
        // the policy is always a requirement; the scope plugin only when the requirement is scoped
        requirementsOf(platformOnly).toEqualTypeOf<AccessPolicy>()
        requirementsOf(scoped).toEqualTypeOf<AccessPolicy | ServiceScope>()
    })

    it('catalogs the actions of a resource and nothing else', () => {
        expectTypeOf<Parameters<typeof Service.can>[0]>().toEqualTypeOf<
            | 'read'
            | 'create'
            | 'update'
            | 'deploy'
            | 'delete'
            | 'settings:manage'
        >()
        // `launch` is not a service action: a type error, and the runtime refuses it too
        // @ts-expect-error not in the catalog
        expect(() => Service.can('launch')).toThrow('permission catalog')
    })

    it('requires the authenticated context, so it cannot precede requireAuth()', () => {
        // @ts-expect-error an anonymous initial context does not satisfy `AuthenticatedContext`
        procedure(deploy).use(accessRequired(Service.can('deploy')))
    })

    it('requires the input to carry the field that locates the scope', () => {
        procedure<typeof list, Ctx>(list).use(
            // @ts-expect-error `list` has no `serviceId`
            accessRequired(Service.can('deploy'))
        )
        // accepted: mapped from a field the input does have
        procedure<typeof update, Ctx>(update).use(
            accessRequired(
                Service.can('deploy').on<ContractInput<typeof update>>(
                    ({ input }) => input.userId
                )
            )
        )
    })

    it('types the proof by the requirement name', () => {
        procedure<typeof deploy, Ctx>(deploy)
            .use(accessRequired(Service.can('deploy').as('target')))
            .effect(function* ({ context }) {
                yield* Effect.void
                expectTypeOf(
                    context.access.target.permission
                ).toEqualTypeOf<'service:deploy'>()
                expectTypeOf(
                    context.access.target.scope.kind
                ).toEqualTypeOf<'service'>()
                expectTypeOf(context.access).not.toHaveProperty('service')
                return 1
            })
    })

    it('rejects two requirements with the same name', () => {
        procedure<typeof deploy, Ctx>(deploy).use(
            // @ts-expect-error both are named `service`
            accessRequired(Service.can('read'), Service.can('deploy'))
        )
    })
})

describe('accessSelf is checked, not assumed', () => {
    const exportSelf = () =>
        procedure<typeof list, Ctx>(list)
            .use(
                accessSelf(
                    'the caller exports their own account',
                    ({ context }) => context.auth.user.id
                )
            )
            .effect(function* ({ context }) {
                yield* Effect.void
                return context.access.self.id
            })
    const deleteOwnSession = () =>
        procedure<typeof nested, Ctx>(nested)
            .use(
                accessSelf(
                    'the caller ends their own session',
                    ({ input }) => input.params.id
                )
            )
            .effect(function* ({ context }) {
                yield* Effect.void
                return context.access.self.id
            })

    it("hands a route with no id the caller's own id, the only one it may act on", async () => {
        await expect(
            call(exportSelf(), {}, { context: caller('u1') })
        ).resolves.toBe('u1')
    })

    it("refuses an id that is not the caller's, whatever the mode", async () => {
        for (const mode of ['off', 'shadow', 'enforce'] as const) {
            setPolicy({ store: storeOf({}), mode })
            await expect(
                call(
                    deleteOwnSession(),
                    { params: { id: 'someone-else' }, body: { role: 'x' } },
                    { context: caller('u1') }
                )
            ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        }
    })

    it('lets the caller act on their own id', async () => {
        await expect(
            call(
                deleteOwnSession(),
                { params: { id: 'u1' }, body: { role: 'x' } },
                { context: caller('u1') }
            )
        ).resolves.toBe('u1')
    })

    it('has no default: the id to compare is always stated', () => {
        // @ts-expect-error `on` is mandatory
        procedure<typeof list, Ctx>(list).use(accessSelf('x'))
    })

    it('requires the input to carry the checked field', () => {
        procedure<typeof list, Ctx>(list).use(
            // @ts-expect-error `list` has no `params.id`
            accessSelf('x', ({ input }) => input.params.id)
        )
    })
})

describe('Resource.require inside a handler', () => {
    const transfer = oc.input(z.object({ serviceId: z.string() }))
    const handlerFor = (action: 'read' | 'update') =>
        procedure<typeof transfer, Ctx>(transfer)
            .use(accessDeferred('the target is only known after loading'))
            .effect(function* ({ input }) {
                const proof = yield* Service.require(action, input.serviceId)
                return proof.entry.scope
            })

    it('succeeds with an Authorized proof when the caller holds the permission above the service', async () => {
        setPolicy({
            store: storeOf({ 'project:p1': ['service:update'] }),
            mode: 'enforce',
        })
        await expect(
            call(
                handlerFor('update'),
                { serviceId: 's1' },
                { context: caller('u1', withScope) }
            )
        ).resolves.toEqual({ kind: 'service', id: 's1' })
    })

    it('fails with a 403 when it does not, and a 404 for a scope that does not exist', async () => {
        setPolicy({
            store: storeOf({ 'project:p1': ['service:read'] }),
            mode: 'enforce',
        })
        await expect(
            call(
                handlerFor('update'),
                { serviceId: 's1' },
                { context: caller('u1', withScope) }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(
            call(
                handlerFor('read'),
                { serviceId: 'ghost' },
                { context: caller('u1', withScope) }
            )
        ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    })

    it('takes no id on a platform resource', async () => {
        setPolicy({
            store: storeOf({ 'platform:': ['user:list'] }),
            mode: 'enforce',
        })
        const p = procedure<typeof list, Ctx>(list)
            .use(accessDeferred('decided in the handler'))
            .effect(function* () {
                const proof = yield* User.require('list')
                return proof.entry.via
            })
        await expect(call(p, {}, { context: caller('u1') })).resolves.toBe(
            'permission'
        )
    })

    it("cannot be forged: an Authorized needs the access machinery's token", () => {
        const entry = {
            permission: 'service:update',
            scope: { kind: 'service' },
            id: 's',
            via: 'off',
            decision: null,
        } as const
        // @ts-expect-error the token is module-private: a caller cannot name it
        expect(() => new Authorized(entry, Symbol('forged'))).toThrow(
            'minted by the access machinery'
        )
    })

    it('holds a deferred procedure to its promise: a handler that never decides is a defect in enforce, a warning in shadow', async () => {
        const silent = procedure<typeof list, Ctx>(list)
            .use(accessDeferred('promised, not kept'))
            .effect(function* () {
                yield* Effect.void
                return 'served'
            })
        setPolicy({ store: storeOf({}), mode: 'enforce' })
        await expect(
            call(silent, {}, { context: caller('u1') })
        ).rejects.toBeDefined()
        setPolicy({ store: storeOf({}), mode: 'shadow' })
        await expect(call(silent, {}, { context: caller('u1') })).resolves.toBe(
            'served'
        )
    })

    it('does not hold a normal procedure to anything', async () => {
        setPolicy({
            store: storeOf({ 'platform:': ['user:list'] }),
            mode: 'enforce',
        })
        const p = procedure<typeof list, Ctx>(list)
            .use(accessRequired(User.can('list')))
            .effect(function* () {
                yield* Effect.void
                return 'served'
            })
        await expect(call(p, {}, { context: caller('u1') })).resolves.toBe(
            'served'
        )
    })
})

describe('the inferred mapping: accessRequired(({ input }) => Resource.can(…).on(input.…))', () => {
    const SubjectUser = defineResource('user', {
        scope: 'platform',
        idKey: 'id',
    })
    const get = () =>
        procedure<typeof nested, Ctx>(nested)
            .use(
                accessRequired(({ input }) =>
                    SubjectUser.can('get').on(input.params.id)
                )
            )
            .effect(function* ({ context }) {
                yield* Effect.void
                return context.access.user.id
            })

    it('infers `input` from the procedure and reads the mapped id at request time', async () => {
        setPolicy({
            store: storeOf({ 'platform:': ['user:get'] }),
            mode: 'enforce',
        })
        await expect(
            call(
                get(),
                { params: { id: 'u9' }, body: { role: 'x' } },
                { context: caller('u1') }
            )
        ).resolves.toBe('u9')
    })

    it("refuses without the permission, and passes the caller's own id through `.orSelf()`", async () => {
        setPolicy({ store: storeOf({}), mode: 'enforce' })
        const own = procedure<typeof nested, Ctx>(nested)
            .use(
                accessRequired(({ input }) =>
                    SubjectUser.can('get').on(input.params.id).orSelf()
                )
            )
            .effect(function* ({ context }) {
                yield* Effect.void
                return context.access.user.via
            })
        await expect(
            call(
                own,
                { params: { id: 'other' }, body: { role: 'x' } },
                { context: caller('u1') }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(
            call(
                own,
                { params: { id: 'u1' }, body: { role: 'x' } },
                { context: caller('u1') }
            )
        ).resolves.toBe('self')
    })

    it('accepts several requirements as an array, keyed by name', async () => {
        setPolicy({
            store: storeOf({ 'platform:': ['user:get', 'user:list'] }),
            mode: 'enforce',
        })
        const both = procedure<typeof nested, Ctx>(nested)
            .use(
                accessRequired(({ input }) => [
                    SubjectUser.can('get').on(input.params.id).as('target'),
                    SubjectUser.can('list').as('everyone'),
                ])
            )
            .effect(function* ({ context }) {
                yield* Effect.void
                return [
                    context.access.target.permission,
                    context.access.everyone.permission,
                ]
            })
        await expect(
            call(
                both,
                { params: { id: 'x' }, body: { role: 'r' } },
                { context: caller('u1') }
            )
        ).resolves.toEqual(['user:get', 'user:list'])
    })

    it("is a compile error to read a field the procedure's input lacks", () => {
        procedure<typeof deploy, Ctx>(deploy).use(
            accessRequired(({ input }) =>
                // @ts-expect-error `deploy` has no `params`
                SubjectUser.can('get').on(input.params.id)
            )
        )
    })
})

const many = oc.input(z.object({ serviceIds: z.array(z.string()) }))

describe('.onEach: one requirement over a list', () => {
    const bulk = () =>
        procedure<typeof many, Ctx>(many)
            .use(accessRequired(Service.can('deploy').onEach('serviceIds')))
            .effect(function* ({ context }) {
                yield* Effect.void
                return context.access.service.ids ?? []
            })

    it('passes when every id is granted, and reports the ids it covered', async () => {
        setPolicy({
            store: storeOf({
                'service:svc1': ['service:deploy'],
                'service:svc2': ['service:deploy'],
            }),
            mode: 'enforce',
        })
        await expect(
            call(
                bulk(),
                { serviceIds: ['svc1', 'svc2'] },
                {
                    context: caller('u1', withScope),
                }
            )
        ).resolves.toEqual(['svc1', 'svc2'])
    })

    it('refuses naming the ids that failed, not just the first', async () => {
        setPolicy({
            store: storeOf({ 'service:svc1': ['service:deploy'] }),
            mode: 'enforce',
        })
        await expect(
            call(
                bulk(),
                { serviceIds: ['svc1', 'svc2', 'svc3'] },
                {
                    context: caller('u1', withScope),
                }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    })

    it('passes vacuously on an empty list', async () => {
        setPolicy({ store: storeOf({}), mode: 'enforce' })
        await expect(
            call(
                bulk(),
                { serviceIds: [] },
                {
                    context: caller('u1', withScope),
                }
            )
        ).resolves.toEqual([])
    })
})

describe('anyOf: either requirement decides', () => {
    const either = () =>
        procedure<typeof deploy, Ctx>(deploy)
            .use(
                anyOf(
                    Service.can('deploy').as('deployer'),
                    Service.can('update').as('editor')
                )
            )
            .effect(function* ({ context }) {
                yield* Effect.void
                return context.access.matched
            })

    it('names the alternative that matched', async () => {
        setPolicy({
            store: storeOf({ 'service:svc1': ['service:update'] }),
            mode: 'enforce',
        })
        await expect(
            call(
                either(),
                { serviceId: 'svc1' },
                {
                    context: caller('u1', withScope),
                }
            )
        ).resolves.toBe('editor')
    })

    it('refuses when every alternative refuses', async () => {
        setPolicy({ store: storeOf({}), mode: 'enforce' })
        await expect(
            call(
                either(),
                { serviceId: 'svc1' },
                {
                    context: caller('u1', withScope),
                }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    })

    it('records the winning alternative, and the final refusal when none matches', async () => {
        clearAccessDecisionLog()
        setPolicy({
            store: storeOf({ 'service:svc1': ['service:update'] }),
            mode: 'enforce',
        })
        await call(
            either(),
            { serviceId: 'svc1' },
            { context: caller('u1', withScope) }
        )
        expect(accessDecisionLog().at(-1)).toMatchObject({
            decision: 'allow',
            permission: 'service:update',
            reason: 'anyOf: alternative "editor" matched',
        })

        clearAccessDecisionLog()
        setPolicy({ store: storeOf({}), mode: 'enforce' })
        await expect(
            call(
                either(),
                { serviceId: 'svc1' },
                { context: caller('u1', withScope) }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(accessDecisionLog().at(-1)).toMatchObject({
            decision: 'deny',
            wouldStatus: 403,
            reason: expect.stringContaining('anyOf: no alternative matched'),
        })
    })
})

describe('.notAbove: the subset rule', () => {
    const setRole = () =>
        procedure<typeof update, Ctx>(update)
            .use(accessRequired(User.can('update').notAbove()))
            .effect(function* ({ context }) {
                yield* Effect.void
                return context.access.user.permission
            })
    const withSubjects = (
        permissions: readonly Permission[]
    ): Context.Context<never> =>
        Context.make(SubjectCapabilities, {
            capabilities: () =>
                Effect.succeed({ permissions, sources: ['test'] }),
        })

    it('allows acting on a subject with strictly fewer permissions', async () => {
        setPolicy({
            store: storeOf({ 'platform:': ['user:update', 'user:delete'] }),
            mode: 'enforce',
        })
        await expect(
            call(
                setRole(),
                { userId: 'u2' },
                {
                    context: caller('u1', withSubjects(['user:update'])),
                }
            )
        ).resolves.toBe('user:update')
    })

    it('refuses a peer with the same permissions, and a superior', async () => {
        setPolicy({
            store: storeOf({ 'platform:': ['user:update'] }),
            mode: 'enforce',
        })
        await expect(
            call(
                setRole(),
                { userId: 'u2' },
                {
                    context: caller('u1', withSubjects(['user:update'])),
                }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(
            call(
                setRole(),
                { userId: 'u2' },
                {
                    context: caller(
                        'u1',
                        withSubjects(['user:update', 'user:delete'])
                    ),
                }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    })
})

describe('the oRPC spike: several `.as` names on one call', () => {
    it('carries three named proofs, none replacing another', async () => {
        setPolicy({
            store: storeOf({
                'platform:': ['user:get', 'user:list', 'user:update'],
            }),
            mode: 'enforce',
        })
        const three = procedure<typeof nested, Ctx>(nested)
            .use(
                accessRequired(
                    User.can('get')
                        .on<ContractInput<typeof nested>>(
                            ({ input }) => input.params.id
                        )
                        .as('target'),
                    User.can('list')
                        .on<ContractInput<typeof nested>>(
                            ({ input }) => input.params.id
                        )
                        .as('directory'),
                    User.can('update')
                        .on<ContractInput<typeof nested>>(
                            ({ input }) => input.params.id
                        )
                        .as('editor')
                )
            )
            .effect(function* ({ context }) {
                yield* Effect.void
                return [
                    context.access.target.permission,
                    context.access.directory.permission,
                    context.access.editor.permission,
                ]
            })
        await expect(
            call(
                three,
                { params: { id: 'x' }, body: { role: 'r' } },
                { context: caller('u1') }
            )
        ).resolves.toEqual(['user:get', 'user:list', 'user:update'])
    })
})
