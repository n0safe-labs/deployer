import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    defaultReleasePolicy,
    releasePolicySchema,
} from '@deployer/project-contracts'
import { services } from '@deployer/schema/global/project/deployment'
import { serviceReleasePolicies } from '@deployer/schema/global/project/release-policy'
import { serviceSettings } from '@deployer/schema/global/project/service-settings'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { RELEASE_POLICY_SETTING_KEYS } from '../domain/release-policy-mirror'

import { ReleasePolicyRepository } from './release-policy.repository'

type Write = { table: unknown; values: Record<string, unknown> }
type Update = { table: unknown; values: Record<string, unknown> }

const SERVICE_ID = '11111111-1111-4111-8111-111111111111'
const NOW = new Date('2026-12-09T20:00:00.000Z')

/** The order the mirror writes its settings, which the fake select replays. */
const SETTING_ORDER = Object.values(RELEASE_POLICY_SETTING_KEYS)

function harness(options: {
    service?: {
        id: string
        builderConfig: Record<string, unknown> | null
        providerConfig: Record<string, unknown> | null
    } | null
    policyVersion?: number | null
    settingVersions?: Partial<Record<string, number>>
}) {
    const writes: Write[] = []
    const updates: Update[] = []
    const policyVersion = options.policyVersion ?? null
    let settingSelect = 0

    const tx = {
        select: () => ({
            from: (table: unknown) => ({
                where: () => ({
                    limit: () => {
                        if (table === services) {
                            return Promise.resolve(
                                options.service ? [options.service] : []
                            )
                        }
                        if (table === serviceReleasePolicies) {
                            return Promise.resolve(
                                policyVersion === null
                                    ? []
                                    : [
                                          {
                                              id: 'policy-1',
                                              version: policyVersion,
                                          },
                                      ]
                            )
                        }
                        if (table === serviceSettings) {
                            const key = SETTING_ORDER[settingSelect]
                            settingSelect += 1
                            const version =
                                key === undefined
                                    ? undefined
                                    : options.settingVersions?.[key]
                            return Promise.resolve(
                                key === undefined || version === undefined
                                    ? []
                                    : [{ id: `setting-${key}`, version }]
                            )
                        }
                        return Promise.resolve([])
                    },
                }),
            }),
        }),
        insert: (table: unknown) => ({
            values: (values: Record<string, unknown>) => {
                writes.push({ table, values })
                return Object.assign(Promise.resolve(undefined), {
                    returning: () =>
                        Promise.resolve([
                            {
                                serviceId: values.serviceId,
                                policy: values.policy,
                                version: values.version,
                                updatedAt: NOW,
                                updatedBy: values.updatedBy,
                            },
                        ]),
                })
            },
        }),
        update: (table: unknown) => ({
            set: (values: Record<string, unknown>) => ({
                where: () => {
                    updates.push({ table, values })
                    return Object.assign(Promise.resolve(undefined), {
                        returning: () =>
                            Promise.resolve([
                                {
                                    serviceId: SERVICE_ID,
                                    policy: values.policy,
                                    version: values.version,
                                    updatedAt: NOW,
                                    updatedBy: values.updatedBy,
                                },
                            ]),
                    })
                },
            }),
        }),
    }

    const db = {
        transaction: <A>(run: (transaction: unknown) => Promise<A>) => run(tx),
    }

    const write = (policy: unknown, expectedVersion: number | null = null) =>
        Effect.runPromise(
            new ReleasePolicyRepository.live()
                .write(SERVICE_ID, policy, expectedVersion, 'user-1')
                .pipe(
                    Effect.provideService(DatabasePort, { db } as never)
                ) as Effect.Effect<unknown>
        )

    return { writes, updates, write }
}

const serviceRow = {
    id: SERVICE_ID,
    builderConfig: { dockerfile: 'Dockerfile', preDeployCommand: 'stale' },
    providerConfig: { sourceUrl: 'https://github.com/acme/app' },
}

describe('ReleasePolicyRepository mirror', () => {
    it('writes every release-policy setting row on insert', async () => {
        const harnessed = harness({ service: serviceRow })
        const policy = releasePolicySchema.parse({
            mode: 'push',
            branch: 'main',
            requireApproval: true,
            approvalsRequired: 2,
            scripts: { before: ' bun run migrate ' },
            windows: [
                {
                    id: 'freeze',
                    name: 'Night',
                    days: [],
                    from: '22:00',
                    to: '06:00',
                    timezone: 'UTC',
                    action: 'block',
                },
            ],
        })

        await harnessed.write(policy)

        const inserts = harnessed.writes.filter(
            (entry) => entry.table === serviceSettings
        )
        expect(inserts).toHaveLength(SETTING_ORDER.length)
        const byKey = new Map(
            inserts.map((entry) => [entry.values.key, entry.values])
        )
        expect(byKey.get(RELEASE_POLICY_SETTING_KEYS.mode)).toMatchObject({
            envKind: null,
            value: 'push',
            version: 1,
        })
        expect(byKey.get(RELEASE_POLICY_SETTING_KEYS.approvals)).toMatchObject({
            value: true,
        })
        expect(byKey.get(RELEASE_POLICY_SETTING_KEYS.approvers)).toMatchObject({
            value: 2,
        })
        expect(
            JSON.parse(
                String(
                    byKey.get(RELEASE_POLICY_SETTING_KEYS.freezeWindows)?.value
                )
            )
        ).toEqual(policy.windows)
        expect(byKey.get(RELEASE_POLICY_SETTING_KEYS.rollback)).toMatchObject({
            value: policy.rollback,
        })
        expect(
            byKey.get(RELEASE_POLICY_SETTING_KEYS.concurrency)
        ).toMatchObject({
            value: policy.concurrency,
        })

        const serviceUpdate = harnessed.updates.find(
            (entry) => entry.table === services
        )
        expect(serviceUpdate?.values.providerConfig).toMatchObject({
            sourceUrl: 'https://github.com/acme/app',
            releaseMode: 'push',
            releaseBranch: 'main',
            tagPattern: null,
            releasePattern: null,
        })
        expect(serviceUpdate?.values.builderConfig).toMatchObject({
            dockerfile: 'Dockerfile',
            preDeployCommand: 'bun run migrate',
            postDeployCommand: null,
        })
    })

    it('updates an existing setting and bumps its version instead of inserting', async () => {
        const harnessed = harness({
            service: serviceRow,
            policyVersion: 1,
            settingVersions: {
                [RELEASE_POLICY_SETTING_KEYS.mode]: 3,
                [RELEASE_POLICY_SETTING_KEYS.approvals]: 2,
            },
        })

        await harnessed.write(defaultReleasePolicy())

        const settingInserts = harnessed.writes.filter(
            (entry) => entry.table === serviceSettings
        )
        expect(settingInserts).toHaveLength(SETTING_ORDER.length - 2)
        const settingUpdates = harnessed.updates.filter(
            (entry) => entry.table === serviceSettings
        )
        expect(settingUpdates).toHaveLength(2)
        expect(
            settingUpdates.map((entry) => [
                entry.values.version,
                entry.values.value,
            ])
        ).toEqual(
            expect.arrayContaining([
                [4, 'manual'],
                [3, false],
            ])
        )

        const policyUpdate = harnessed.updates.find(
            (entry) => entry.table === serviceReleasePolicies
        )
        expect(policyUpdate?.values.version).toBe(2)
    })

    it('refuses a stale expected version without writing anything', async () => {
        const harnessed = harness({ service: serviceRow, policyVersion: 4 })

        await expect(
            harnessed.write(defaultReleasePolicy(), 2)
        ).rejects.toBeDefined()
        expect(harnessed.updates).toHaveLength(0)
    })

    it('refuses a policy that does not parse instead of mirroring a partial document', async () => {
        const harnessed = harness({ service: serviceRow })

        await expect(
            harnessed.write({ mode: 'not-a-mode' })
        ).rejects.toBeDefined()
        expect(harnessed.updates).toHaveLength(0)
    })
})
