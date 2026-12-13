import { describe, expect, it } from 'vitest'

import {
    ANY_SERVICE,
    advice,
    blockers,
    CATALOGUE,
    isReady,
    needsBadge,
    progressOf,
    readiness,
    serviceIntent,
    type Intent,
    type ReadinessContext,
    type Requirement,
} from './readiness'
import { EMPTY_CONTEXT } from '../schema/types'
import {
    ROOT_ID,
    type GroupNode,
    type SettingEntry,
    type TreeState,
} from '../core/types'

function group(
    id: string,
    parentId: string | null,
    slug: string,
    extra: Partial<GroupNode> = {}
): GroupNode {
    return {
        id,
        parentId,
        slug,
        name: slug,
        description: '',
        projectId: null,
        reserved: false,
        ...extra,
    }
}

function setting(
    nodeId: string,
    key: string,
    value: SettingEntry['value'],
    enforced = false
): SettingEntry {
    return {
        id: `${nodeId}:${key}`,
        nodeId,
        key,
        value,
        enforced,
        envKind: null,
    }
}

/**
 * northwind (company, declares production)
 *   storefront (real project p1)
 *     eu
 *   lab        (browser only, no project)
 */
function tree(extra: Partial<TreeState> = {}): TreeState {
    return {
        groups: [
            group(ROOT_ID, null, 'northwind'),
            group('sf', ROOT_ID, 'storefront', { projectId: 'p1' }),
            group('eu', 'sf', 'eu'),
            group('lab', ROOT_ID, 'lab'),
        ],
        services: [],
        settings: [],
        environments: [
            {
                id: 'e1',
                nodeId: ROOT_ID,
                name: 'production',
                kind: 'production',
                order: 0,
                enforced: false,
            },
        ],
        serviceEnvironments: {},
        blueprints: [],
        ports: [],
        bindings: [],
        policies: [],
        ...extra,
    }
}

function context(extra: Partial<ReadinessContext> = {}): ReadinessContext {
    return {
        ...EMPTY_CONTEXT,
        owners: [{ value: 'team-a', label: 'Team A' }],
        ...extra,
    }
}

const GITHUB = { value: 'gh', label: 'GitHub (acme)' }

function withProviders(
    providers: Partial<ReadinessContext['providers']>,
    extra: Partial<ReadinessContext> = {}
): ReadinessContext {
    return context({
        providers: { ...EMPTY_CONTEXT.providers, ...providers },
        ...extra,
    })
}

const fromCode: Intent = serviceIntent({ source: 'git' })
const database: Intent = serviceIntent({
    primitive: 'database',
    source: 'none',
})

function row(list: readonly Requirement[], id: string): Requirement {
    const found = list.find((entry) => entry.id === id)
    if (found === undefined) throw new Error(`No requirement ${id}`)
    return found
}

describe('readiness', () => {
    it('gives one entry per catalogue row, always in catalogue order, and nothing for an unknown node', () => {
        expect(
            readiness(tree(), 'eu', context(), fromCode).map(
                (entry) => entry.id
            )
        ).toEqual(CATALOGUE.map((entry) => entry.id))
        expect(readiness(tree(), 'nowhere', context(), fromCode)).toEqual([])
    })

    it('is pure: the same inputs give the same answer and the tree is untouched', () => {
        const state = tree()
        const snapshot = JSON.stringify(state)
        const ctx = withProviders({ git: [GITHUB] })
        expect(readiness(state, 'eu', ctx, fromCode)).toEqual(
            readiness(state, 'eu', ctx, fromCode)
        )
        expect(JSON.stringify(state)).toBe(snapshot)
    })

    it('needs no git host and no registry for a database, and is ready on a fresh install', () => {
        const list = readiness(tree(), 'eu', context(), database)
        expect(row(list, 'source.git').state).toBe('not-applicable')
        expect(row(list, 'source.registry').state).toBe('not-applicable')
        expect(row(list, 'net.domain').state).toBe('not-applicable')
        expect(blockers(list)).toEqual([])
        expect(isReady(list)).toBe(true)
        expect(needsBadge(list)).toBe('ready')
    })

    it('blocks an app from code when no git host is connected, and offers to connect one', () => {
        const list = readiness(tree(), 'eu', context(), fromCode)
        const git = row(list, 'source.git')
        expect(git.state).toBe('unmet')
        expect(git.blocking).toBe(true)
        expect(git.why).toContain('None is connected yet.')
        expect(git.fix).toMatchObject({
            kind: 'connect-provider',
            provider: 'git',
            target: ROOT_ID,
            href: '/settings/integrations',
        })
        expect(needsBadge(list)).toBe('needs a git host')
    })

    it('offers a choice when a git host is connected but none is chosen, set at the root by default', () => {
        const git = row(
            readiness(tree(), 'eu', withProviders({ git: [GITHUB] }), fromCode),
            'source.git'
        )
        expect(git.state).toBe('unmet')
        expect(git.fix).toMatchObject({
            kind: 'choose-provider',
            settingKey: 'providers.gitHost',
            target: ROOT_ID,
        })
    })

    it('is met when the node or an ancestor resolves a connected, allowed git host', () => {
        const state = tree({
            settings: [setting(ROOT_ID, 'providers.gitHost', 'gh')],
        })
        const git = row(
            readiness(state, 'eu', withProviders({ git: [GITHUB] }), fromCode),
            'source.git'
        )
        expect(git.state).toBe('met')
        expect(git.satisfiedBy).toEqual({ nodeId: ROOT_ID, value: 'gh' })
        expect(git.fix).toBeNull()
    })

    it('counts a disconnected provider as unmet drift that blocks', () => {
        const state = tree({
            settings: [setting(ROOT_ID, 'providers.gitHost', 'gone')],
        })
        const git = row(
            readiness(state, 'eu', withProviders({ git: [GITHUB] }), fromCode),
            'source.git'
        )
        expect(git.state).toBe('unmet')
        expect(git.drift).toBe(true)
        expect(git.blocking).toBe(true)
        expect(git.why).toBe(
            'Git host "gone" is disconnected. Choose another one.'
        )
        expect(git.fix).toMatchObject({ kind: 'choose-provider' })
    })

    it('says to ask someone when the allow-lists leave no usable git host', () => {
        const state = tree({
            settings: [setting(ROOT_ID, 'providers.allow.git', ['other'])],
        })
        const git = row(
            readiness(state, 'eu', withProviders({ git: [GITHUB] }), fromCode),
            'source.git'
        )
        expect(git.state).toBe('unmet')
        expect(git.why).toContain('allow none of the ones that are connected')
        expect(git.fix).toEqual({
            kind: 'ask',
            target: ROOT_ID,
            who: 'an administrator',
        })
    })

    it('never offers an inline edit for an enforced value that is invalid', () => {
        const state = tree({
            settings: [setting(ROOT_ID, 'providers.gitHost', 'gone', true)],
        })
        const git = row(
            readiness(state, 'eu', withProviders({ git: [GITHUB] }), fromCode),
            'source.git'
        )
        expect(git.state).toBe('unmet')
        expect(git.drift).toBe(true)
        expect(git.why).toContain('enforces it')
        expect(git.fix?.kind).toBe('ask')
    })

    it('needs a registry only for a private image, never for a public one', () => {
        const publicImage = readiness(
            tree(),
            'eu',
            context(),
            serviceIntent({ source: 'image' })
        )
        expect(row(publicImage, 'source.registry').state).toBe('not-applicable')
        expect(row(publicImage, 'source.git').state).toBe('not-applicable')
        const privateImage = readiness(
            tree(),
            'eu',
            context(),
            serviceIntent({ source: 'image', privateImage: true })
        )
        expect(row(privateImage, 'source.registry')).toMatchObject({
            state: 'unmet',
            blocking: true,
        })
        expect(row(privateImage, 'source.registry').fix?.kind).toBe(
            'connect-provider'
        )
    })

    it('asks for a domain on a public port, and for a DNS provider only once the domain is set', () => {
        const intent = serviceIntent({ source: 'none', publicPorts: true })
        const noDomain = readiness(tree(), 'eu', context(), intent)
        expect(row(noDomain, 'net.domain')).toMatchObject({
            state: 'unmet',
            blocking: true,
        })
        expect(row(noDomain, 'net.domain').fix).toMatchObject({
            kind: 'set-setting',
            settingKey: 'domains.domain',
            target: ROOT_ID,
        })
        expect(row(noDomain, 'net.dns').state).toBe('not-applicable')

        const withDomain = readiness(
            tree({
                settings: [setting(ROOT_ID, 'domains.domain', 'example.com')],
            }),
            'eu',
            context(),
            intent
        )
        expect(row(withDomain, 'net.domain').state).toBe('met')
        expect(row(withDomain, 'net.dns')).toMatchObject({
            state: 'unmet',
            blocking: true,
        })
    })

    it('stops blocking a public port on a domain when the platform offers a generated address', () => {
        const list = readiness(
            tree(),
            'eu',
            context({ platformHost: 'deployer.run' }),
            serviceIntent({ source: 'none', publicPorts: true })
        )
        expect(row(list, 'net.domain')).toMatchObject({
            state: 'unmet',
            blocking: false,
        })
        expect(row(list, 'net.generated').state).toBe('met')
        expect(isReady(list)).toBe(true)
    })

    it('blocks a group with no project behind it with a sentence, but only for a service', () => {
        const list = readiness(tree(), 'lab', context(), database)
        const backed = row(list, 'group.backed')
        expect(backed).toMatchObject({ state: 'unmet', blocking: true })
        expect(backed.why).toContain('only in your browser')
        expect(backed.fix).toEqual({ kind: 'open', target: 'lab' })
        expect(
            row(
                readiness(tree(), 'lab', context(), ANY_SERVICE),
                'group.backed'
            ).state
        ).toBe('not-applicable')
        expect(
            row(readiness(tree(), 'eu', context(), database), 'group.backed')
                .satisfiedBy?.nodeId
        ).toBe('sf')
    })

    it('blocks when no environment is visible, and fixes it by declaring one at the root', () => {
        const state = tree({ environments: [] })
        for (const intent of [database, ANY_SERVICE]) {
            const env = row(
                readiness(state, 'eu', context(), intent),
                'env.declared'
            )
            expect(env).toMatchObject({ state: 'unmet', blocking: true })
            expect(env.fix).toEqual({
                kind: 'declare-environment',
                target: ROOT_ID,
                section: 'environments',
            })
        }
        const inherited = row(
            readiness(
                tree({
                    environments: [
                        {
                            id: 'e2',
                            nodeId: 'sf',
                            name: 'staging',
                            kind: 'staging',
                            order: 0,
                            enforced: false,
                        },
                    ],
                }),
                'eu',
                context(),
                database
            ),
            'env.declared'
        )
        expect(inherited.state).toBe('met')
        expect(inherited.satisfiedBy?.nodeId).toBe('sf')
    })

    it('treats the root production environment of a fresh install as met everywhere', () => {
        for (const id of ['eu', 'sf', 'lab', ROOT_ID])
            expect(
                row(readiness(tree(), id, context(), database), 'env.declared')
                    .state
            ).toBe('met')
    })

    it('never blocks on a recommended requirement, whatever the intent', () => {
        const recommended = [
            'owner.set',
            'access.owner',
            'secrets.manager',
            'ops.alerts',
            'source.registry.advice',
        ]
        const intents: Intent[] = [
            ANY_SERVICE,
            database,
            fromCode,
            serviceIntent({ source: 'git', publicPorts: true, secrets: true }),
            serviceIntent({ source: 'image', privateImage: true }),
        ]
        for (const intent of intents) {
            const list = readiness(
                tree(),
                'eu',
                context({ hasAccessOwner: () => false }),
                intent
            )
            for (const id of recommended)
                expect(row(list, id).blocking).toBe(false)
        }
        expect(
            advice(readiness(tree(), 'eu', context(), fromCode)).map(
                (entry) => entry.id
            )
        ).toEqual(
            expect.arrayContaining([
                'source.registry.advice',
                'owner.set',
                'ops.alerts',
            ])
        )
    })

    it('asks for an alert channel only where there is a production environment and the tier is not best effort', () => {
        const staging = tree({
            environments: [
                {
                    id: 'e2',
                    nodeId: ROOT_ID,
                    name: 'staging',
                    kind: 'staging',
                    order: 0,
                    enforced: false,
                },
            ],
        })
        expect(
            row(readiness(staging, 'eu', context(), ANY_SERVICE), 'ops.alerts')
                .state
        ).toBe('not-applicable')
        expect(
            row(readiness(tree(), 'eu', context(), ANY_SERVICE), 'ops.alerts')
                .state
        ).toBe('unmet')
        const relaxed = tree({
            settings: [setting(ROOT_ID, 'ownership.tier', 'best-effort')],
        })
        expect(
            row(readiness(relaxed, 'eu', context(), ANY_SERVICE), 'ops.alerts')
                .state
        ).toBe('not-applicable')
    })

    it('reads the owner from the cascade and shows where it comes from', () => {
        const state = tree({
            settings: [setting(ROOT_ID, 'ownership.owner', 'team-a')],
        })
        const owner = row(
            readiness(state, 'eu', context(), ANY_SERVICE),
            'owner.set'
        )
        expect(owner).toMatchObject({ state: 'met', why: 'Owned by Team A.' })
        expect(owner.satisfiedBy?.nodeId).toBe(ROOT_ID)
        expect(
            row(readiness(tree(), 'eu', context(), ANY_SERVICE), 'owner.set')
                .fix
        ).toMatchObject({
            kind: 'set-setting',
            settingKey: 'ownership.owner',
            target: ROOT_ID,
        })
    })

    it('gives someone who cannot edit the target only who to ask, never an inline control', () => {
        const state = tree({
            settings: [setting(ROOT_ID, 'ownership.owner', 'team-a')],
        })
        const ctx = withProviders({ git: [GITHUB] }, { canEdit: () => false })
        const git = row(readiness(state, 'eu', ctx, fromCode), 'source.git')
        expect(git.fix).toMatchObject({
            kind: 'ask',
            target: ROOT_ID,
            who: 'Team A',
        })
        const own = withProviders(
            { git: [GITHUB] },
            { canEdit: (id) => id === ROOT_ID }
        )
        expect(
            row(readiness(state, 'eu', own, fromCode), 'source.git').fix?.kind
        ).toBe('choose-provider')
    })

    it('says it could not check, instead of claiming nothing is connected, when providers are unknown', () => {
        const git = row(
            readiness(
                tree(),
                'eu',
                context({ providersChecked: false }),
                fromCode
            ),
            'source.git'
        )
        expect(git.state).toBe('unmet')
        expect(git.why).toMatch(/^Could not check/)
        expect(git.fix?.kind).toBe('open')
    })

    it('blocks a function when the platform has no function runner, and not a container', () => {
        const ctx = context({ runners: ['container'] })
        const fn = row(
            readiness(
                tree(),
                'eu',
                ctx,
                serviceIntent({ source: 'none', runner: 'function' })
            ),
            'runner.available'
        )
        expect(fn).toMatchObject({ state: 'unmet', blocking: true })
        expect(fn.fix?.kind).toBe('ask')
        expect(
            row(readiness(tree(), 'eu', ctx, database), 'runner.available')
                .state
        ).toBe('met')
    })

    it('summarises a group for any service: a missing git host is advice, a disconnected one blocks', () => {
        const unset = readiness(tree(), 'eu', context(), ANY_SERVICE)
        expect(row(unset, 'source.git')).toMatchObject({
            state: 'unmet',
            blocking: false,
        })
        expect(row(unset, 'net.domain').state).toBe('not-applicable')
        expect(blockers(unset)).toEqual([])
        const drift = readiness(
            tree({ settings: [setting(ROOT_ID, 'providers.gitHost', 'gone')] }),
            'eu',
            context(),
            ANY_SERVICE
        )
        expect(row(drift, 'source.git')).toMatchObject({
            state: 'unmet',
            blocking: true,
            drift: true,
        })
    })

    it('counts progress over the applicable requirements only', () => {
        // Any service on eu: environment (met), git host, owner and alert channel (unmet). Access does not apply.
        expect(
            progressOf(readiness(tree(), 'eu', context(), ANY_SERVICE))
        ).toEqual({ met: 1, total: 4 })
    })

    it('recomputes for the group it is asked about: a sibling with a git host is ready, another is not', () => {
        const state = tree({
            settings: [setting('sf', 'providers.gitHost', 'gh')],
        })
        const ctx = withProviders({ git: [GITHUB] })
        expect(
            row(readiness(state, 'eu', ctx, fromCode), 'source.git').state
        ).toBe('met')
        expect(
            row(readiness(state, 'lab', ctx, fromCode), 'source.git').state
        ).toBe('unmet')
    })
})
