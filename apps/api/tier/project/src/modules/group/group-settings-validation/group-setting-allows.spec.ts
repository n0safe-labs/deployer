import { describe, expect, it } from 'vitest'

import {
    checkAllowWrite,
    checkSettingValueAllow,
    constraintFor,
    groupSettingViolations,
    valueMatchesAllow,
} from './group-setting-allows'

const groups = [
    { id: 'root', name: 'Company', parentId: null },
    { id: 'shop', name: 'Shop', parentId: 'root' },
]

const allow = (
    groupId: string,
    key: string,
    value: unknown,
    envKind: string | null = null
) => ({ groupId, key, allow: value, envKind })

describe('group setting allows', () => {
    it('intersects values order-preserving and ranges by max(min)/min(max)', () => {
        const values = constraintFor({
            lineage: groups,
            allows: [
                allow('root', 'releases.rollout', {
                    kind: 'values',
                    values: ['rolling', 'canary', 'recreate'],
                }),
                allow('shop', 'releases.rollout', {
                    kind: 'values',
                    values: ['canary', 'rolling'],
                }),
            ],
            key: 'releases.rollout',
            envKind: null,
        })
        expect(values.values).toEqual(['rolling', 'canary'])
        expect(valueMatchesAllow(values, 'rolling')).toBe(true)
        expect(valueMatchesAllow(values, 'recreate')).toBe(false)

        const ranges = constraintFor({
            lineage: groups,
            allows: [
                allow('root', 'previews.maxConcurrent', {
                    kind: 'range',
                    min: 1,
                    max: 20,
                }),
                allow('shop', 'previews.maxConcurrent', {
                    kind: 'range',
                    min: 3,
                    max: 10,
                }),
            ],
            key: 'previews.maxConcurrent',
            envKind: null,
        })
        expect(ranges.range).toEqual({ min: 3, max: 10 })
        expect(valueMatchesAllow(ranges, 11)).toBe(false)
        expect(valueMatchesAllow(ranges, 5)).toBe(true)
        expect(valueMatchesAllow(ranges, '5m')).toBe(true)
    })

    it('intersects unscoped allows with matching scoped ones; no target env uses unscoped only', () => {
        const allows = [
            allow('root', 'releases.rollout', {
                kind: 'values',
                values: ['rolling', 'canary'],
            }),
            allow(
                'shop',
                'releases.rollout',
                { kind: 'values', values: ['canary'] },
                'production'
            ),
        ]
        expect(
            constraintFor({
                lineage: groups,
                allows,
                key: 'releases.rollout',
                envKind: 'production',
            }).values
        ).toEqual(['canary'])
        expect(
            constraintFor({
                lineage: groups,
                allows,
                key: 'releases.rollout',
                envKind: 'staging',
            }).values
        ).toEqual(['rolling', 'canary'])
        expect(
            constraintFor({
                lineage: groups,
                allows,
                key: 'releases.rollout',
                envKind: null,
            }).values
        ).toEqual(['rolling', 'canary'])
    })

    it('refuses widening, empty, unsupported and enforced-excluding allows', () => {
        const parent = [
            allow('root', 'releases.rollout', {
                kind: 'values',
                values: ['rolling', 'canary'],
            }),
        ]
        expect(
            checkAllowWrite({
                groups,
                allows: parent,
                settings: [],
                groupId: 'shop',
                groupName: 'Shop',
                key: 'releases.rollout',
                envKind: null,
                allow: {
                    kind: 'values',
                    values: ['rolling', 'canary', 'recreate'],
                },
            })
        ).toMatchObject({
            code: 'allow_widen',
            policyGroupId: 'root',
        })
        expect(
            checkAllowWrite({
                groups,
                allows: parent,
                settings: [],
                groupId: 'shop',
                groupName: 'Shop',
                key: 'releases.rollout',
                envKind: null,
                allow: { kind: 'values', values: [] },
            })
        ).toMatchObject({ code: 'allow_empty' })
        expect(
            checkAllowWrite({
                groups,
                allows: parent,
                settings: [],
                groupId: 'shop',
                groupName: 'Shop',
                key: 'releases.approvals',
                envKind: null,
                allow: { kind: 'values', values: ['true'] },
            })
        ).toMatchObject({ code: 'not_narrowable' })
        expect(
            checkAllowWrite({
                groups,
                allows: parent,
                settings: [
                    {
                        groupId: 'root',
                        key: 'releases.rollout',
                        value: 'rolling',
                        enforced: true,
                        envKind: null,
                    },
                ],
                groupId: 'shop',
                groupName: 'Shop',
                key: 'releases.rollout',
                envKind: null,
                allow: { kind: 'values', values: ['canary'] },
            })
        ).toMatchObject({ code: 'allow_excludes_enforced' })
        expect(
            checkAllowWrite({
                groups,
                allows: [],
                settings: [],
                groupId: 'shop',
                groupName: 'Shop',
                key: 'previews.maxConcurrent',
                envKind: null,
                allow: { kind: 'range', min: 1, max: 10 },
            })
        ).toBeNull()
        expect(
            checkAllowWrite({
                groups,
                allows: [],
                settings: [],
                groupId: 'shop',
                groupName: 'Shop',
                key: 'previews.maxConcurrent',
                envKind: null,
                allow: { kind: 'range', min: 5, max: 2 },
            })
        ).toMatchObject({ code: 'allow_kind_unsupported' })
    })

    it('refuses values outside the effective allow and attributes the policy group', () => {
        const allows = [
            allow('root', 'runtime.replicas', { kind: 'range', max: 2 }),
        ]
        const violation = checkSettingValueAllow({
            lineage: groups,
            allows,
            settings: [],
            groupId: 'shop',
            groupName: 'Shop',
            key: 'runtime.replicas',
            envKind: null,
            value: 4,
        })
        expect(violation).toMatchObject({
            code: 'not_allowed',
            groupId: 'shop',
            policyGroupId: 'root',
            policyGroupName: 'Company',
            value: 4,
        })
        expect(
            groupSettingViolations({
                groups,
                settings: [
                    {
                        groupId: 'shop',
                        key: 'runtime.replicas',
                        value: 4,
                        enforced: false,
                        envKind: null,
                    },
                ],
                allows,
                targetGroupId: 'shop',
            })
        ).toEqual([violation])
    })
})
