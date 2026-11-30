import { describe, expect, it } from 'vitest'

import { all, any, describeCondition, evaluate, isAlways, not, validateCondition, when } from './condition'
import { DEMO_OPTIONS, contextFor, demoState, emptyState } from './demo'
import { PRESETS, basePolicy } from './defaults'
import {
    applyPlan,
    destroyPreview,
    expireDue,
    extendPreview,
    groupKeyFor,
    matchHeaderRouting,
    matchingDeployments,
    moveBaseline,
    pickBaseline,
    planEvent,
    reevaluate,
    renderUrl,
    repoint,
    repointWhere,
    slug,
    unpin,
} from './plan'
import { allViolations, allowedAccess, policyProblems, resolveDependency, summarizeResolved, violationsFor, type ResolveInput } from './resolve'
import { ALWAYS } from './types'

import type { PreviewPolicy, PreviewState, ServiceRef } from './types'

const byService = (state: PreviewState, serviceId: string) => state.deployments.filter((deployment) => deployment.serviceId === serviceId)
const find = (state: PreviewState, serviceId: string, pr: number) => byService(state, serviceId).find((deployment) => deployment.ref.prNumber === pr)!
const wiringOf = (state: PreviewState, serviceId: string, pr: number, dependencyId: string) => find(state, serviceId, pr).wiring.find((entry) => entry.dependencyId === dependencyId)!
const withPolicy = (state: PreviewState, serviceId: string, change: (policy: PreviewPolicy) => PreviewPolicy): PreviewState => ({
    ...state,
    services: state.services.map((service) => (service.id === serviceId && service.preview ? { ...service, preview: change(service.preview) } : service)),
})
const withService = (state: PreviewState, serviceId: string, change: (service: ServiceRef) => ServiceRef): PreviewState => ({
    ...state,
    services: state.services.map((service) => (service.id === serviceId ? change(service) : service)),
})

describe('conditions', () => {
    const ctx = contextFor({ branch: 'feature/x', labels: ['a', 'b'], changedPaths: ['apps/api/a.ts'], draft: true, title: 'Rework checkout' })

    it('matches scalars, lists and booleans', () => {
        expect(evaluate(when('branch', 'glob', 'feature/*'), ctx)).toBe(true)
        expect(evaluate(when('branch', 'is', 'main'), ctx)).toBe(false)
        expect(evaluate(when('branch', 'in', ['main', 'feature/x']), ctx)).toBe(true)
        expect(evaluate(when('title', 'contains', 'CHECKOUT'), ctx)).toBe(true)
        expect(evaluate(when('label', 'is', 'b'), ctx)).toBe(true)
        expect(evaluate(when('label', 'is_not', 'z'), ctx)).toBe(true)
        expect(evaluate(when('label', 'is_not', 'a'), ctx)).toBe(false)
        expect(evaluate(when('path', 'glob', 'apps/api/**'), ctx)).toBe(true)
        expect(evaluate(when('path', 'glob', 'apps/web/**'), ctx)).toBe(false)
        expect(evaluate(when('draft', 'is', true), ctx)).toBe(true)
        expect(evaluate(when('draft', 'is_not', true), ctx)).toBe(false)
        expect(evaluate(when('fork', 'is', false), ctx)).toBe(true)
        expect(evaluate(when('event', 'in', ['pr_opened', 'pr_updated']), ctx)).toBe(true)
        expect(evaluate(when('author', 'exists'), ctx)).toBe(true)
        expect(evaluate(when('comment', 'exists'), ctx)).toBe(false)
    })

    it('treats a bad pattern as no match instead of throwing', () => {
        expect(evaluate(when('branch', 'regex', '('), ctx)).toBe(false)
        expect(evaluate(when('branch', 'regex', '^feature/'), ctx)).toBe(true)
    })

    it('combines', () => {
        expect(evaluate(all(when('draft', 'is', true), when('label', 'is', 'a')), ctx)).toBe(true)
        expect(evaluate(any(when('branch', 'is', 'main'), when('label', 'is', 'b')), ctx)).toBe(true)
        expect(evaluate(not(when('draft', 'is', true)), ctx)).toBe(false)
        expect(evaluate({ type: 'all', of: [] }, ctx)).toBe(true)
        expect(evaluate({ type: 'any', of: [] }, ctx)).toBe(false)
        expect(isAlways(ALWAYS)).toBe(true)
        expect(isAlways(when('draft', 'is', true))).toBe(false)
    })

    it('reads back as a sentence', () => {
        expect(describeCondition(when('label', 'is', 'preview'))).toBe('a label is “preview”')
        expect(describeCondition(when('branch', 'glob', 'release/*'))).toBe('the branch matches “release/*”')
        expect(describeCondition(when('event', 'in', ['pr_opened', 'pr_closed']))).toBe('the event is one of pull request opened, pull request closed')
        expect(describeCondition(any(when('draft', 'is', true), when('label', 'is', 'no-preview')))).toBe('the pull request is a draft or a label is “no-preview”')
        expect(describeCondition(not(when('draft', 'is', true)))).toBe('the pull request is not a draft')
        expect(describeCondition(all(when('branch', 'glob', 'a*'), any(when('label', 'is', 'x'), when('label', 'is', 'y'))))).toBe('the branch matches “a*” and (a label is “x” or a label is “y”)')
        expect(describeCondition(ALWAYS)).toBe('always')
    })

    it('says what is wrong with a condition', () => {
        expect(validateCondition(when('label', 'is', ''))).toHaveLength(1)
        expect(validateCondition(when('branch', 'regex', '('))[0]).toContain('not a valid pattern')
        expect(validateCondition(when('draft', 'is', true))).toEqual([])
        expect(validateCondition(all(when('branch', 'is', 'x'), when('label', 'is', 'y')))).toEqual([])
    })
})

describe('naming', () => {
    it('slugs and renders urls', () => {
        expect(slug('Feature/Checkout V2!')).toBe('feature-checkout-v2')
        expect(slug('///')).toBe('preview')
        const vars = { pr: 412, branch: 'feature/x', service: 'api', project: 'Storefront', domain: 'shop.dev', commit: 'abcdef0123' }
        expect(renderUrl('pr-{pr}.{service}.{domain}', vars)).toBe('pr-412.api.shop.dev')
        expect(renderUrl('{branch}--{service}.{domain}', vars)).toBe('feature-x--api.shop.dev')
        expect(renderUrl('{commit}.{project}.{domain}', vars)).toBe('abcdef0.storefront.shop.dev')
        expect(renderUrl('pr-{pr}.{domain}', { ...vars, pr: null })).toBe('pr-feature-x.shop.dev')
    })

    it('groups by pr, branch, label or linked refs', () => {
        const ctx = contextFor({ prNumber: 7, branch: 'b', labels: ['group:checkout'], linkedRefs: ['acme/web#9'] })
        expect(groupKeyFor({ by: 'pr', labelPrefix: '' }, ctx).key).toBe('pr:7')
        expect(groupKeyFor({ by: 'branch', labelPrefix: '' }, ctx).key).toBe('branch:b')
        expect(groupKeyFor({ by: 'label', labelPrefix: 'group:' }, ctx).key).toBe('label:group:checkout')
        expect(groupKeyFor({ by: 'label', labelPrefix: 'group:' }, contextFor({ prNumber: 7, labels: [] })).key).toBe('pr:7')
        expect(groupKeyFor({ by: 'linked', labelPrefix: '' }, ctx)).toEqual({ key: 'linked:acme/storefront#7+acme/web#9', refs: ['acme/storefront#7', 'acme/web#9'] })
        expect(groupKeyFor({ by: 'pr', labelPrefix: '' }, contextFor({ prNumber: null, branch: 'main' })).key).toBe('branch:main')
    })
})

describe('the demo scenario, built by the real planner', () => {
    const state = demoState()

    it('previews only what each change touches', () => {
        expect(state.deployments.map((deployment) => `${deployment.serviceId}#${String(deployment.ref.prNumber)}`).sort()).toEqual(['api#412', 'api#418', 'web#418'])
        expect(state.groups.map((group) => group.key).sort()).toEqual(['pr:412', 'pr:418'])
    })

    it('wires the migration change to its own copy of the database, other changes to a schema in staging', () => {
        const own = wiringOf(state, 'api', 412, 'db')
        expect(own.resolved).toMatchObject({ kind: 'own', data: { mode: 'clone', anonymize: true } })
        expect(own.chosenBy).toMatchObject({ type: 'rule', index: 0 })
        expect(own.chosenBy.type === 'rule' ? own.chosenBy.name : '').toContain('a label is “migration”')
        const schema = wiringOf(state, 'api', 418, 'db')
        expect(schema.resolved).toMatchObject({ kind: 'instance', serviceId: 'db', environmentId: 'staging', access: 'namespaced', namespace: 'schema' })
        expect(schema.chosenBy).toEqual({ type: 'default' })
        expect(schema.health).toBe('ok')
    })

    it('lets the web preview use the api preview of the same change, not another change’s', () => {
        const wiring = wiringOf(state, 'web', 418, 'api')
        expect(wiring.resolved).toEqual({ kind: 'preview', previewId: find(state, 'api', 418).id })
        expect(summarizeResolved(wiring.resolved, state)).toBe('api preview #418')
    })

    it('stubs the mailer and keeps payments on staging', () => {
        expect(wiringOf(state, 'api', 418, 'mailer').resolved).toEqual({ kind: 'stub', stubId: 'mail-catcher' })
        expect(wiringOf(state, 'api', 418, 'payments').resolved).toMatchObject({ kind: 'instance', environmentId: 'staging', access: 'read-write' })
    })

    it('gives every preview an address and an end', () => {
        expect(find(state, 'api', 412).url).toBe('https://pr-412.api.shop.acme.dev')
        expect(find(state, 'web', 418).expiresAt).not.toBeNull()
        expect(find(state, 'api', 418).baselineEnvironmentId).toBe('staging')
    })

    it('finds nothing wrong with a sensible setup', () => {
        expect(allViolations(state)).toEqual([])
    })

    it('ignores the draft and says why', () => {
        const draft = contextFor({ prNumber: 420, branch: 'wip/spike', draft: true, changedPaths: ['apps/web/x.ts'] })
        const plan = planEvent(emptyState(), draft)
        expect(plan.every((entry) => entry.action === 'skip')).toBe(true)
        expect(plan[0]?.reason).toBe('Excluded: the pull request is a draft or a label is “no-preview”.')
    })
})

describe('planning', () => {
    const base = emptyState()

    it('skips a service the change does not touch and explains the saving', () => {
        const plan = planEvent(base, contextFor({ changedPaths: ['apps/api/x.ts'] }))
        const web = plan.find((entry) => entry.serviceId === 'web')!
        expect(web.action).toBe('skip')
        expect(web.reason).toContain('identical to the baseline')
        expect(plan.find((entry) => entry.serviceId === 'api')?.action).toBe('create')
    })

    it('treats unknown changed paths as touching everything', () => {
        const plan = planEvent(base, contextFor({ changedPaths: [] }))
        expect(plan.find((entry) => entry.serviceId === 'web')?.action).toBe('create')
    })

    it('a manual start bypasses the unchanged check, if a trigger allows manual', () => {
        const state = withPolicy(base, 'web', (policy) => ({ ...policy, triggers: [...policy.triggers, { id: 't-manual', name: 'Started by hand', on: ['manual'], when: ALWAYS, action: 'create' }] }))
        const plan = planEvent(state, contextFor({ event: 'manual', changedPaths: ['apps/api/x.ts'] }))
        expect(plan.find((entry) => entry.serviceId === 'web')?.action).toBe('create')
    })

    it('cuts a change into a release branch from the release environment', () => {
        const ctx = contextFor({ baseBranch: 'release/2.0', changedPaths: ['apps/api/x.ts'] })
        expect(pickBaseline(base.services.find((service) => service.id === 'api')!.preview!, ctx)).toMatchObject({ environmentId: 'release' })
        const plan = planEvent(base, ctx)
        expect(plan.find((entry) => entry.serviceId === 'api')?.baselineEnvironmentId).toBe('release')
        const applied = applyPlan(base, plan, ctx, DEMO_OPTIONS)
        expect(applied.deployments[0]?.baselineEnvironmentId).toBe('release')
        // The release environment has no payments service: the wiring says so instead of using another one.
        expect(applied.deployments[0]?.wiring.find((wiring) => wiring.dependencyId === 'payments')?.resolved.kind).toBe('denied')
    })

    it('updates an existing preview instead of creating a second one', () => {
        const state = demoState()
        const ctx = contextFor({ event: 'pr_updated', prNumber: 418, branch: 'feature/checkout', commit: 'new1111', changedPaths: ['apps/api/src/cart.ts'], author: 'grace', now: '2026-11-25T14:00:00.000Z' })
        const plan = planEvent(state, ctx)
        expect(plan.find((entry) => entry.serviceId === 'api')?.action).toBe('update')
        const next = applyPlan(state, plan, ctx, DEMO_OPTIONS)
        expect(byService(next, 'api').filter((deployment) => deployment.ref.prNumber === 418)).toHaveLength(1)
        expect(find(next, 'api', 418).ref.commit).toBe('new1111')
        expect(find(next, 'api', 418).status).toBe('building')
    })

    it('tears down the previews of a pull request that closes, and nothing else', () => {
        const state = demoState()
        const ctx = contextFor({ event: 'pr_merged', prNumber: 418, branch: 'feature/checkout' })
        const plan = planEvent(state, ctx)
        expect(plan.filter((entry) => entry.action === 'destroy').map((entry) => entry.serviceId).sort()).toEqual(['api', 'web'])
        const next = applyPlan(state, plan, ctx, DEMO_OPTIONS)
        expect(next.deployments.map((deployment) => deployment.ref.prNumber)).toEqual([412])
        expect(next.groups.map((group) => group.key)).toEqual(['pr:412'])
    })

    it('asks for approval, unless the author is trusted', () => {
        const strict = withPolicy(base, 'api', (policy) => ({ ...policy, approval: { required: true, unless: when('team', 'in', ['platform']) } }))
        const blocked = planEvent(strict, contextFor({ changedPaths: ['apps/api/x.ts'] })).find((entry) => entry.serviceId === 'api')!
        expect(blocked).toMatchObject({ action: 'blocked', needs: 'Approval' })
        const trusted = planEvent(strict, contextFor({ changedPaths: ['apps/api/x.ts'], teams: ['platform'] })).find((entry) => entry.serviceId === 'api')!
        expect(trusted.action).toBe('create')
        const ctx = contextFor({ changedPaths: ['apps/api/x.ts'] })
        const forced = applyPlan(strict, [{ ...blocked, action: 'create', needs: null }], ctx, DEMO_OPTIONS)
        expect(forced.deployments[0]?.status).toBe('awaiting-approval')
    })

    it('does not preview forks that are denied', () => {
        const plan = planEvent(base, contextFor({ fork: true, changedPaths: ['apps/api/x.ts'] }))
        expect(plan.find((entry) => entry.serviceId === 'api')?.action).toBe('create') // base policy: forks get previews without secrets
        const denied = withPolicy(base, 'api', (policy) => ({ ...policy, secrets: { ...policy.secrets, forks: 'deny' } }))
        const result = planEvent(denied, contextFor({ fork: true, changedPaths: ['apps/api/x.ts'] })).find((entry) => entry.serviceId === 'api')!
        expect(result.action).toBe('skip')
        expect(result.reason).toContain('forks')
    })

    describe('limits', () => {
        const ctx = contextFor({ prNumber: 430, branch: 'feature/new', changedPaths: ['apps/api/x.ts'], author: 'ada' })

        it('rejects at the limit', () => {
            const state = withPolicy(demoState(), 'api', (policy) => ({ ...policy, limits: { ...policy.limits, maxConcurrent: 2, onLimit: 'reject' } }))
            const result = planEvent(state, ctx).find((entry) => entry.serviceId === 'api')!
            expect(result.action).toBe('blocked')
            expect(result.reason).toContain('2 previews of api already run')
        })

        it('evicts the oldest to make room', () => {
            const state = withPolicy(demoState(), 'api', (policy) => ({ ...policy, limits: { ...policy.limits, maxConcurrent: 2, onLimit: 'evict-oldest' } }))
            const result = planEvent(state, ctx).find((entry) => entry.serviceId === 'api')!
            expect(result).toMatchObject({ action: 'create', evict: find(state, 'api', 412).id })
            const next = applyPlan(state, planEvent(state, ctx), ctx, DEMO_OPTIONS)
            expect(byService(next, 'api').map((deployment) => deployment.ref.prNumber).sort()).toEqual([418, 430])
        })

        it('limits one author', () => {
            const state = withPolicy(demoState(), 'api', (policy) => ({ ...policy, limits: { ...policy.limits, perAuthor: 1, onLimit: 'reject' } }))
            expect(planEvent(state, ctx).find((entry) => entry.serviceId === 'api')?.reason).toContain('ada already has 1 previews')
            expect(planEvent(state, { ...ctx, author: 'linus' }).find((entry) => entry.serviceId === 'api')?.action).toBe('create')
        })

        it('hands out slots and queues when they are all taken', () => {
            const state = withPolicy(emptyState(), 'api', (policy) => ({ ...policy, instance: { ...policy.instance, mode: 'slot', slots: ['qa-1'] }, limits: { ...policy.limits, onLimit: 'queue' } }))
            const first = applyPlan(state, planEvent(state, ctx), ctx, DEMO_OPTIONS)
            expect(first.deployments[0]?.slot).toBe('qa-1')
            expect(first.slots['api:qa-1']).toBe(first.deployments[0]?.id)
            const second = planEvent(first, { ...ctx, prNumber: 431, branch: 'feature/other' }).find((entry) => entry.serviceId === 'api')!
            expect(second).toMatchObject({ action: 'blocked', needs: 'A free place' })
            // Destroying the first frees the slot.
            expect(destroyPreview(first, first.deployments[0]!.id).slots).toEqual({})
        })
    })
})

describe('resolution rules', () => {
    const state = demoState()
    const input = (serviceId: string, overrides: Partial<ResolveInput> = {}, base = state): ResolveInput => {
        const service = base.services.find((entry) => entry.id === serviceId)!
        return { state: base, service, policy: service.preview!, ctx: contextFor(), baselineEnvironmentId: 'staging', peers: {}, ...overrides }
    }

    it('degrades a request the dependency does not allow, and says so', () => {
        const asked = withPolicy(state, 'api', (policy) => ({ ...policy, dependencies: [{ dependencyId: 'db', rules: [], otherwise: { kind: 'baseline', access: 'read-write', namespace: null } }] }))
        const wiring = resolveDependency(input('api', {}, asked), 'db')
        expect(wiring.resolved).toMatchObject({ kind: 'instance', access: 'namespaced', namespace: 'schema' })
        expect(wiring.health).toBe('degraded')
        expect(wiring.reason).toContain('does not allow read and write access for previews')
    })

    it('refuses production unless the dependency allows it', () => {
        const toProd = withPolicy(state, 'api', (policy) => ({ ...policy, dependencies: [{ dependencyId: 'db', rules: [], otherwise: { kind: 'environment', environmentId: 'prod', access: 'read-only', namespace: null } }] }))
        const wiring = resolveDependency(input('api', {}, toProd), 'db')
        expect(wiring.resolved).toMatchObject({ kind: 'denied' })
        expect(wiring.health).toBe('missing')
        expect(wiring.reason).toContain('does not let previews use it in production')
    })

    it('falls back when a peer does not exist, and says which side was missing', () => {
        const noPeers = resolveDependency(input('web'), 'api')
        expect(noPeers.resolved).toMatchObject({ kind: 'instance', serviceId: 'api', environmentId: 'staging', access: 'read-write' })
        expect(noPeers.chosenBy).toEqual({ type: 'fallback', from: 'peer' })
        expect(noPeers.health).toBe('degraded')
        expect(noPeers.reason).toContain('no preview of api')
        const off = withPolicy(state, 'api', (policy) => ({ ...policy, enabled: false }))
        expect(resolveDependency(input('web', { peers: { api: 'pv-x' } }, off), 'api').reason).toContain('has preview mode turned off')
        const closed = withService(state, 'api', (service) => ({ ...service, provides: { ...service.provides, peer: false } }))
        expect(resolveDependency(input('web', { peers: { api: 'pv-x' } }, closed), 'api').reason).toContain('does not let other previews use its preview')
    })

    it('uses a peer when there is one and the dependency allows it', () => {
        expect(resolveDependency(input('web', { peers: { api: 'pv-x' } }), 'api').resolved).toEqual({ kind: 'preview', previewId: 'pv-x' })
    })

    it('refuses a copy the dependency does not allow', () => {
        const noCopy = withService(state, 'db', (service) => ({ ...service, provides: { ...service.provides, own: false } }))
        const own = withPolicy(noCopy, 'api', (policy) => ({ ...policy, dependencies: [{ dependencyId: 'db', rules: [], otherwise: { kind: 'own', data: { mode: 'empty', migrate: true } } }] }))
        expect(resolveDependency(input('api', {}, own), 'db').resolved).toMatchObject({ kind: 'denied' })
    })

    it('says when the dependency does not run in the baseline', () => {
        const wiring = resolveDependency(input('api', { baselineEnvironmentId: 'release' }), 'payments')
        expect(wiring.resolved).toMatchObject({ kind: 'denied' })
        expect(wiring.reason).toBe('payments does not run in staging-release.')
    })

    it('uses the default when there is no rule at all, read only', () => {
        const bare = withPolicy(state, 'web', (policy) => ({ ...policy, dependencies: [] }))
        expect(resolveDependency(input('web', {}, bare), 'cache').resolved).toMatchObject({ kind: 'instance', access: 'read-only' })
    })

    it('knows what a dependency allows, per environment kind', () => {
        const db = state.services.find((entry) => entry.id === 'db')!
        const staging = state.environments.find((env) => env.id === 'staging')!
        const dev = state.environments.find((env) => env.id === 'dev')!
        expect(allowedAccess(db.provides, staging, 'read-write', null)).toEqual({ access: 'namespaced', namespace: 'schema', degraded: true })
        expect(allowedAccess(db.provides, dev, 'read-write', null)).toEqual({ access: 'read-write', namespace: null, degraded: false })
        expect(allowedAccess(db.provides, state.environments.find((env) => env.id === 'prod')!, 'read-only', null)).toBeNull()
    })
})

describe('violations', () => {
    it('flags writing to production, cloning it raw, and inheriting its secrets', () => {
        let state = withService(demoState(), 'payments', (service) => ({ ...service, provides: { ...service.provides, shared: [{ environmentKind: 'production', access: ['read-only', 'read-write'] }] } }))
        state = repoint(state, find(state, 'api', 418).id, 'payments', { kind: 'environment', environmentId: 'prod', access: 'read-write', namespace: null }, 'ada')
        let messages = violationsFor(state, find(state, 'api', 418)).map((entry) => `${entry.severity}:${entry.message}`)
        expect(messages).toContain('danger:api’s preview can change payments in production.')
        state = repoint(state, find(state, 'api', 418).id, 'payments', { kind: 'environment', environmentId: 'prod', access: 'read-only', namespace: null }, 'ada')
        expect(violationsFor(state, find(state, 'api', 418)).map((entry) => entry.message)).toContain('api’s preview reads payments in production.')

        const raw = repoint(state, find(state, 'api', 418).id, 'db', { kind: 'own', data: { mode: 'clone', copyOnWrite: true, anonymize: false, maxSizeGb: null } }, 'ada')
        const fromProd = { ...raw, deployments: raw.deployments.map((deployment) => (deployment.id === find(raw, 'api', 418).id ? { ...deployment, baselineEnvironmentId: 'prod' } : deployment)) }
        messages = violationsFor(fromProd, find(fromProd, 'api', 418)).map((entry) => entry.message)
        expect(messages).toContain('api’s preview gets a copy of db cloned from production without anonymising it.')

        const inherits = withPolicy(fromProd, 'api', (policy) => ({ ...policy, secrets: { ...policy.secrets, source: 'inherit-baseline' } }))
        expect(violationsFor(inherits, find(inherits, 'api', 418)).map((entry) => entry.message)).toContain('api’s previews inherit production secrets.')
    })

    it('flags a wiring to a preview that is gone, and a preview that cannot reach what it needs', () => {
        const state = demoState()
        const next = destroyPreview(state, find(state, 'api', 418).id)
        const web = find(next, 'web', 418)
        expect(web.wiring.find((wiring) => wiring.dependencyId === 'api')?.health).toBe('missing')
        expect(violationsFor(next, web).map((entry) => entry.message)).toContain('web’s preview is wired to a preview of api that no longer exists.')
    })
})

describe('moving previews', () => {
    it('repoints one dependency by hand and pins it', () => {
        const state = demoState()
        const id = find(state, 'api', 418).id
        const next = repoint(state, id, 'db', { kind: 'environment', environmentId: 'dev', access: 'read-write', namespace: null }, 'ada')
        const wiring = wiringOf(next, 'api', 418, 'db')
        expect(wiring.resolved).toMatchObject({ kind: 'instance', environmentId: 'dev', access: 'read-write' })
        expect(wiring.pinned).toBe(true)
        expect(wiring.chosenBy).toEqual({ type: 'manual', by: 'ada' })
        // Re-evaluating the conditions leaves it alone.
        expect(reevaluate(next, id).changes).toEqual([])
        expect(wiringOf(reevaluate(next, id).state, 'api', 418, 'db').resolved).toMatchObject({ environmentId: 'dev' })
    })

    it('returns to the policy when unpinned', () => {
        const state = demoState()
        const id = find(state, 'api', 418).id
        const moved = repoint(state, id, 'db', { kind: 'environment', environmentId: 'dev', access: 'read-write', namespace: null }, 'ada')
        const back = unpin(moved, id, 'db')
        expect(wiringOf(back, 'api', 418, 'db')).toMatchObject({ pinned: false, resolved: { kind: 'instance', environmentId: 'staging', access: 'namespaced' } })
    })

    it('moves every matching deployment at once, and shows which would move first', () => {
        const state = demoState()
        const filter = { serviceId: 'api', dependencyId: 'cache', when: when('author', 'is', 'grace') }
        expect(matchingDeployments(state, filter).map((deployment) => deployment.ref.prNumber)).toEqual([418])
        const { state: next, moved } = repointWhere(state, filter, { kind: 'stub', stubId: 'fake-cache' }, 'platform')
        expect(moved).toEqual([find(state, 'api', 418).id])
        expect(wiringOf(next, 'api', 418, 'cache').resolved).toEqual({ kind: 'stub', stubId: 'fake-cache' })
        expect(wiringOf(next, 'api', 412, 'cache').resolved).toMatchObject({ kind: 'instance' })
        expect(matchingDeployments(state, { ...filter, dependencyId: 'worker' })).toEqual([])
    })

    it('moves a preview to another baseline, and reports what changed', () => {
        const state = demoState()
        const { state: next, changes } = moveBaseline(state, find(state, 'api', 418).id, 'release')
        expect(find(next, 'api', 418).baselineEnvironmentId).toBe('release')
        expect(wiringOf(next, 'api', 418, 'db').resolved).toMatchObject({ environmentId: 'release' })
        expect(wiringOf(next, 'api', 418, 'payments').resolved.kind).toBe('denied')
        expect(changes.map((change) => change.dependencyId).sort()).toEqual(['cache', 'db', 'payments'])
    })

    it('rewires a preview when a peer appears later', () => {
        let state = emptyState()
        const webCtx = contextFor({ prNumber: 500, branch: 'feature/ui', changedPaths: ['apps/web/a.tsx'] })
        state = applyPlan(state, planEvent(state, webCtx), webCtx, DEMO_OPTIONS)
        const web = state.deployments.find((deployment) => deployment.serviceId === 'web')!
        expect(web.wiring.find((wiring) => wiring.dependencyId === 'api')?.resolved.kind).toBe('instance')
        const apiCtx = contextFor({ prNumber: 500, branch: 'feature/ui', changedPaths: ['apps/api/a.ts'], event: 'pr_updated' })
        state = applyPlan(state, planEvent(state, apiCtx).filter((planned) => planned.serviceId === 'api'), apiCtx, DEMO_OPTIONS)
        const { state: rewired, changes } = reevaluate(state, web.id)
        expect(changes.map((change) => change.dependencyId)).toEqual(['api'])
        expect(rewired.deployments.find((deployment) => deployment.id === web.id)?.wiring.find((wiring) => wiring.dependencyId === 'api')?.resolved.kind).toBe('preview')
    })
})

describe('lifecycle and routing', () => {
    it('expires what is due and extends what is asked', () => {
        const state = demoState()
        const id = find(state, 'api', 412).id
        const old = { ...state, deployments: state.deployments.map((deployment) => (deployment.id === id ? { ...deployment, expiresAt: '2026-11-01T00:00:00.000Z' } : deployment)) }
        const { state: after, expired } = expireDue(old, '2026-11-25T12:00:00.000Z')
        expect(expired.map((deployment) => deployment.id)).toEqual([id])
        expect(after.deployments.some((deployment) => deployment.id === id)).toBe(false)
        const extended = extendPreview(old, id, 48)
        expect(new Date(extended.deployments.find((deployment) => deployment.id === id)!.expiresAt!).getTime()).toBeGreaterThan(Date.now())
    })

    it('routes a request carrying the preview header to that preview, only when the service allows it', () => {
        const state = demoState()
        expect(matchHeaderRouting(state, 'web', { 'X-Preview': 'pr-418' })?.id).toBe(find(state, 'web', 418).id)
        expect(matchHeaderRouting(state, 'web', { 'x-preview': 'pr-999' })).toBeNull()
        expect(matchHeaderRouting(state, 'web', {})).toBeNull()
        // The api has header routing off.
        expect(matchHeaderRouting(state, 'api', { 'x-preview': 'pr-418' })).toBeNull()
    })
})

describe('policies', () => {
    it('catches problems before anything runs', () => {
        const state = demoState()
        const web = state.services.find((service) => service.id === 'web')!
        expect(policyProblems(web.preview!, web, state)).toEqual([])
        const broken: PreviewPolicy = { ...web.preview!, triggers: [], defaultBaselineId: null, baseline: [], group: { by: 'label', labelPrefix: '' }, instance: { ...web.preview!.instance, mode: 'slot', slots: [] }, lifecycle: { ...web.preview!.lifecycle, expiry: { mode: 'absolute', hours: 0 } } }
        const problems = policyProblems(broken, web, state)
        expect(problems.some((problem) => problem.includes('nothing starts a preview'))).toBe(true)
        expect(problems.some((problem) => problem.includes('environment previews are cut from'))).toBe(true)
        expect(problems.some((problem) => problem.includes('at least one slot'))).toBe(true)
        expect(problems.some((problem) => problem.includes('label prefix'))).toBe(true)
        expect(problems.some((problem) => problem.includes('more than zero hours'))).toBe(true)
        const writesProd: PreviewPolicy = { ...web.preview!, dependencies: [{ dependencyId: 'api', rules: [], otherwise: { kind: 'environment', environmentId: 'prod', access: 'read-write', namespace: null } }] }
        expect(policyProblems(writesProd, web, state).some((problem) => problem.includes('write access to production'))).toBe(true)
    })

    it('every preset is complete and passes its own checks', () => {
        const state = demoState()
        const api = state.services.find((service) => service.id === 'api')!
        for (const preset of PRESETS) {
            const policy = preset.apply('staging')
            expect(policy.enabled).toBe(true)
            expect(policyProblems(policy, api, state).filter((problem) => !problem.startsWith('No rule for'))).toEqual([])
        }
        expect(basePolicy('staging').enabled).toBe(false)
    })
})
