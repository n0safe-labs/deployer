import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { groups } from '@deployer/schema/global/project/group'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { GroupStore } from './group.repository'

const ROOT_ID = '11111111-1111-4111-8111-111111111111'

type GroupRow = {
    id: string
    parentId: string | null
    ownerId: string
    organizationId: string
    name: string
    slug: string
    description: string | null
    projectId: string | null
    reserved: boolean
    version: number
    createdAt: Date
    updatedAt: Date
}

function rootRow(version: number): GroupRow {
    const now = new Date('2026-12-15T00:00:00.000Z')
    return {
        id: ROOT_ID,
        parentId: null,
        ownerId: 'owner-1',
        organizationId: '00000000-0000-0000-0000-000000000001',
        name: 'Company',
        slug: 'company',
        description: null,
        projectId: null,
        reserved: false,
        version,
        createdAt: now,
        updatedAt: now,
    }
}

function fakeDatabase(
    initial: GroupRow[],
    options: { stale?: boolean; staleBump?: boolean } = {}
) {
    const state = initial.map((row) => ({ ...row }))
    const updates: { table: unknown; values: Record<string, unknown> }[] = []
    const deletes: unknown[] = []

    function selectBuilder() {
        let rows: unknown[] = []
        const builder = {
            from(table: unknown) {
                rows = table === groups ? state : []
                return builder
            },
            where() {
                return builder
            },
            innerJoin() {
                return builder
            },
            orderBy() {
                return builder
            },
            limit(count: number) {
                rows = rows.slice(0, count)
                return builder
            },
            then(
                resolve: (value: unknown[]) => unknown,
                reject?: (reason: unknown) => unknown
            ) {
                return Promise.resolve(rows).then(resolve, reject)
            },
        }
        return builder
    }

    function makeDb() {
        return {
            select() {
                return selectBuilder()
            },
            update(table: unknown) {
                let values: Record<string, unknown> = {}
                let returning = false
                const builder = {
                    set(next: Record<string, unknown>) {
                        values = next
                        return builder
                    },
                    where() {
                        return builder
                    },
                    returning() {
                        returning = true
                        return builder
                    },
                    then(
                        resolve: (value: unknown[]) => unknown,
                        reject?: (reason: unknown) => unknown
                    ) {
                        updates.push({ table, values })
                        let result: unknown[] = []
                        if (table === groups && 'version' in values) {
                            if (options.stale || options.staleBump) {
                                result = []
                            } else {
                                state[0] = {
                                    ...state[0]!,
                                    version: state[0]!.version + 1,
                                }
                                result = [
                                    { id: ROOT_ID, version: state[0].version },
                                ]
                            }
                        }
                        return Promise.resolve(returning ? result : []).then(
                            resolve,
                            reject
                        )
                    },
                }
                return builder
            },
            insert() {
                const builder = {
                    values() {
                        return builder
                    },
                    onConflictDoNothing() {
                        return builder
                    },
                    onConflictDoUpdate() {
                        return builder
                    },
                    returning() {
                        return builder
                    },
                    then(
                        resolve: (value: unknown[]) => unknown,
                        reject?: (reason: unknown) => unknown
                    ) {
                        return Promise.resolve([]).then(resolve, reject)
                    },
                }
                return builder
            },
            delete(table: unknown) {
                const builder = {
                    where() {
                        deletes.push(table)
                        return builder
                    },
                    then(
                        resolve: (value: unknown[]) => unknown,
                        reject?: (reason: unknown) => unknown
                    ) {
                        return Promise.resolve([]).then(resolve, reject)
                    },
                }
                return builder
            },
            transaction<T>(run: (tx: unknown) => Promise<T>) {
                return run(makeDb())
            },
        }
    }

    return { db: makeDb(), updates, deletes, state }
}

function run<A>(
    effect: Effect.Effect<A, unknown, DatabasePort>,
    db: unknown
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(DatabasePort, { db } as never)
        ) as Effect.Effect<A>
    )
}

describe('GroupStore version guard', () => {
    it('refuses a stale whole-tree apply with ProjectConflict and writes nothing', async () => {
        const fake = fakeDatabase([rootRow(5)], { stale: true })
        const input = {
            expectedVersion: 4,
            groups: [
                {
                    id: ROOT_ID,
                    parentId: null,
                    name: 'Company',
                    slug: 'company',
                    description: null,
                    projectId: null,
                    reserved: false,
                },
            ],
            services: [],
            settings: [],
            allows: [],
            environments: [],
            serviceEnvironments: [],
            blueprints: [],
            ports: [],
            bindings: [],
            policies: [],
        } as never

        await expect(
            run(GroupStore.live.apply('owner-1', input), fake.db)
        ).rejects.toMatchObject({
            _tag: 'ProjectConflict',
            message:
                'The group tree changed since it was read (expected version 4); reload and try again.',
        })
        expect(fake.deletes).toHaveLength(0)
    })

    it('bumps the root version and returns the new tree version on a matching apply', async () => {
        const fake = fakeDatabase([rootRow(5)])
        const input = {
            expectedVersion: 5,
            groups: [
                {
                    id: ROOT_ID,
                    parentId: null,
                    name: 'Company',
                    slug: 'company',
                    description: null,
                    projectId: null,
                    reserved: false,
                },
            ],
            services: [],
            settings: [],
            allows: [],
            environments: [],
            serviceEnvironments: [],
            blueprints: [],
            ports: [],
            bindings: [],
            policies: [],
        } as never

        const tree = await run<{ version: number }>(
            GroupStore.live.apply('owner-1', input),
            fake.db
        )
        expect(tree.version).toBe(6)
        expect(
            fake.updates.some(
                (entry) => entry.table === groups && 'version' in entry.values
            )
        ).toBe(true)
    })

    it('bumps the root version when a single mutation updates a group', async () => {
        const fake = fakeDatabase([rootRow(1)])
        await run(
            GroupStore.live.update('owner-1', ROOT_ID, {
                description: 'changed',
            }),
            fake.db
        )
        expect(
            fake.updates.some(
                (entry) => entry.table === groups && 'version' in entry.values
            )
        ).toBe(true)
    })

    it('rejects a patch with an undeclared key inside its transaction and writes nothing', async () => {
        const fake = fakeDatabase([rootRow(2)])
        await expect(
            run(
                GroupStore.live.patchSettings('owner-1', {
                    groupId: ROOT_ID,
                    set: { 'domains.domian': 'example.com' },
                    unset: [],
                    enforced: false,
                    envKind: null,
                }),
                fake.db
            )
        ).rejects.toMatchObject({ _tag: 'ProjectInvalid' })
        expect(fake.updates).toHaveLength(0)
        expect(fake.deletes).toHaveLength(0)
    })

    it('rejects a widening allow in a whole-tree apply before writing', async () => {
        const fake = fakeDatabase([rootRow(1)])
        const childId = '22222222-2222-4222-8222-222222222222'
        const input = {
            expectedVersion: 1,
            groups: [
                {
                    id: ROOT_ID,
                    parentId: null,
                    name: 'Company',
                    slug: 'company',
                    description: null,
                    projectId: null,
                    reserved: false,
                },
                {
                    id: childId,
                    parentId: ROOT_ID,
                    name: 'Shop',
                    slug: 'shop',
                    description: null,
                    projectId: null,
                    reserved: false,
                },
            ],
            services: [],
            settings: [],
            allows: [
                {
                    id: '11111111-1111-4111-8111-111111111113',
                    groupId: ROOT_ID,
                    key: 'releases.rollout',
                    envKind: null,
                    allow: { kind: 'values', values: ['rolling'] },
                },
                {
                    id: '11111111-1111-4111-8111-111111111114',
                    groupId: childId,
                    key: 'releases.rollout',
                    envKind: null,
                    allow: {
                        kind: 'values',
                        values: ['rolling', 'canary'],
                    },
                },
            ],
            environments: [],
            serviceEnvironments: [],
            blueprints: [],
            ports: [],
            bindings: [],
            policies: [],
        } as never
        await expect(
            run(GroupStore.live.apply('owner-1', input), fake.db)
        ).rejects.toMatchObject({
            _tag: 'GroupSettingAllowViolation',
            violation: { code: 'allow_widen', policyGroupId: ROOT_ID },
        })
        expect(fake.updates).toHaveLength(0)
        expect(fake.deletes).toHaveLength(0)
    })
})
