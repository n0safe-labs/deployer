import { describe, expect, it } from 'vitest'

import {
    resolveGroupSettingSeed,
    type GroupSettingAllowSeedRow,
    type GroupSettingSeedRow,
    type ServiceSettingSeedRow,
} from './group-setting-seed'

const groupRow = (
    groupId: string,
    key: string,
    value: unknown,
    options: { enforced?: boolean; envKind?: string | null } = {}
): GroupSettingSeedRow => ({
    groupId,
    key,
    value,
    enforced: options.enforced ?? false,
    envKind: options.envKind ?? null,
})

const allowRow = (
    groupId: string,
    key: string,
    allow: unknown,
    envKind: string | null = null
): GroupSettingAllowSeedRow => ({
    groupId,
    key,
    allow,
    envKind,
})

const serviceRow = (
    key: string,
    value: unknown,
    envKind: string | null = null
): ServiceSettingSeedRow => ({ key, value, envKind })

describe('resolveGroupSettingSeed', () => {
    it('intersects value allows order-preserving across the lineage', () => {
        const result = resolveGroupSettingSeed({
            lineage: ['root', 'shop'],
            groupRows: [
                groupRow('root', 'releases.rollout', 'recreate'),
                groupRow('shop', 'releases.rollout', 'canary'),
            ],
            allowRows: [
                allowRow('root', 'releases.rollout', {
                    kind: 'values',
                    values: ['rolling', 'canary', 'recreate'],
                }),
                allowRow('shop', 'releases.rollout', {
                    kind: 'values',
                    values: ['canary', 'rolling'],
                }),
            ],
            envKind: null,
        })
        expect(result.settings).toEqual({ 'releases.rollout': 'canary' })
        expect(result.excluded).toEqual([
            expect.objectContaining({
                groupId: 'root',
                value: 'recreate',
                reason: 'not-allowed',
            }),
        ])
    })

    it('intersects numeric ranges as max(min) and min(max)', () => {
        const result = resolveGroupSettingSeed({
            lineage: ['root', 'shop'],
            groupRows: [groupRow('root', 'previews.maxConcurrent', 5)],
            allowRows: [
                allowRow('root', 'previews.maxConcurrent', {
                    kind: 'range',
                    min: 1,
                    max: 10,
                }),
                allowRow('shop', 'previews.maxConcurrent', {
                    kind: 'range',
                    max: 4,
                }),
            ],
            envKind: null,
        })
        expect(result.settings).toEqual({})
        expect(result.excluded[0]).toMatchObject({
            key: 'previews.maxConcurrent',
            reason: 'not-allowed',
        })
        expect(
            resolveGroupSettingSeed({
                lineage: ['root', 'shop'],
                groupRows: [groupRow('root', 'previews.maxConcurrent', 3)],
                allowRows: [
                    allowRow('root', 'previews.maxConcurrent', {
                        kind: 'range',
                        min: 1,
                        max: 10,
                    }),
                    allowRow('shop', 'previews.maxConcurrent', {
                        kind: 'range',
                        max: 4,
                    }),
                ],
                envKind: null,
            }).settings
        ).toEqual({ 'previews.maxConcurrent': 3 })
    })

    it('intersects unscoped allows with the matching environment-scoped allows', () => {
        const allow = [
            allowRow('root', 'releases.rollout', {
                kind: 'values',
                values: ['rolling', 'canary'],
            }),
            allowRow(
                'root',
                'releases.rollout',
                { kind: 'values', values: ['canary'] },
                'production'
            ),
        ]
        const production = resolveGroupSettingSeed({
            lineage: ['root'],
            groupRows: [
                groupRow('root', 'releases.rollout', 'rolling', {
                    envKind: 'production',
                }),
            ],
            allowRows: allow,
            envKind: 'production',
        })
        expect(production.settings).toEqual({})
        expect(production.excluded[0]).toMatchObject({
            reason: 'not-allowed',
            value: 'rolling',
        })
        expect(
            resolveGroupSettingSeed({
                lineage: ['root'],
                groupRows: [
                    groupRow('root', 'releases.rollout', 'rolling', {
                        envKind: 'production',
                    }),
                ],
                allowRows: [
                    allowRow('root', 'releases.rollout', {
                        kind: 'values',
                        values: ['rolling', 'canary'],
                    }),
                ],
                envKind: 'production',
            }).settings
        ).toEqual({ 'releases.rollout': 'rolling' })
    })

    it('omits the key when intersection leaves no permitted value', () => {
        const result = resolveGroupSettingSeed({
            lineage: ['root', 'shop'],
            groupRows: [
                groupRow('root', 'releases.rollout', 'rolling'),
                groupRow('shop', 'releases.rollout', 'canary'),
            ],
            allowRows: [
                allowRow('root', 'releases.rollout', {
                    kind: 'values',
                    values: ['rolling'],
                }),
                allowRow('shop', 'releases.rollout', {
                    kind: 'values',
                    values: ['canary'],
                }),
            ],
            envKind: null,
        })
        expect(result.settings).toEqual({})
        expect(
            result.excluded.every((entry) => entry.reason === 'empty-allow')
        ).toBe(true)
    })

    it('picks the nearest permitted group value, not the root', () => {
        const result = resolveGroupSettingSeed({
            lineage: ['root', 'pay', 'shop'],
            groupRows: [
                groupRow('root', 'runtime.replicas', 1),
                groupRow('pay', 'runtime.replicas', 2),
                groupRow('shop', 'runtime.replicas', 3),
            ],
            allowRows: [],
            envKind: null,
        })
        expect(result.settings).toEqual({ 'runtime.replicas': 3 })
    })

    it('lets nearest group beat an ancestor and a scoped row beat unscoped at the same group', () => {
        expect(
            resolveGroupSettingSeed({
                lineage: ['root', 'shop'],
                groupRows: [
                    groupRow('root', 'runtime.replicas', 1, {
                        envKind: 'production',
                    }),
                    groupRow('shop', 'runtime.replicas', 2),
                ],
                allowRows: [],
                envKind: 'production',
            }).settings
        ).toEqual({ 'runtime.replicas': 2 })
        expect(
            resolveGroupSettingSeed({
                lineage: ['root', 'shop'],
                groupRows: [
                    groupRow('root', 'runtime.replicas', 1),
                    groupRow('shop', 'runtime.replicas', 2),
                    groupRow('shop', 'runtime.replicas', 4, {
                        envKind: 'production',
                    }),
                ],
                allowRows: [],
                envKind: 'production',
            }).settings
        ).toEqual({ 'runtime.replicas': 4 })
    })

    it('skips an inherited excluded value and tries the next permitted candidate', () => {
        const result = resolveGroupSettingSeed({
            lineage: ['root', 'pay', 'shop'],
            groupRows: [
                groupRow('root', 'runtime.replicas', 1),
                groupRow('pay', 'runtime.replicas', 2),
                groupRow('shop', 'runtime.replicas', 9),
            ],
            allowRows: [
                allowRow('pay', 'runtime.replicas', {
                    kind: 'range',
                    max: 2,
                }),
            ],
            envKind: null,
        })
        expect(result.settings).toEqual({ 'runtime.replicas': 2 })
        expect(result.excluded).toEqual([
            expect.objectContaining({
                groupId: 'shop',
                value: 9,
                reason: 'not-allowed',
            }),
        ])
    })

    it('lets a permitted enforced value win over a nearer value; an excluded enforced value is skipped', () => {
        expect(
            resolveGroupSettingSeed({
                lineage: ['root', 'shop'],
                groupRows: [
                    groupRow('root', 'runtime.replicas', 2, {
                        enforced: true,
                    }),
                    groupRow('shop', 'runtime.replicas', 4),
                ],
                allowRows: [
                    allowRow('root', 'runtime.replicas', {
                        kind: 'range',
                        min: 1,
                        max: 5,
                    }),
                ],
                envKind: null,
            }).settings
        ).toEqual({ 'runtime.replicas': 2 })

        expect(
            resolveGroupSettingSeed({
                lineage: ['root', 'shop'],
                groupRows: [
                    groupRow('root', 'runtime.replicas', 2, {
                        enforced: true,
                    }),
                    groupRow('shop', 'runtime.replicas', 4),
                ],
                allowRows: [
                    allowRow('root', 'runtime.replicas', {
                        kind: 'range',
                        min: 3,
                        max: 4,
                    }),
                ],
                envKind: null,
            }).settings
        ).toEqual({ 'runtime.replicas': 4 })
    })

    it('lets a permitted service value override a non-enforced group value and omits a disallowed service value', () => {
        expect(
            resolveGroupSettingSeed({
                lineage: ['root'],
                groupRows: [groupRow('root', 'runtime.replicas', 2)],
                allowRows: [
                    allowRow('root', 'runtime.replicas', {
                        kind: 'range',
                        min: 1,
                        max: 5,
                    }),
                ],
                serviceRows: [serviceRow('runtime.replicas', 3)],
                envKind: null,
            }).settings
        ).toEqual({ 'runtime.replicas': 3 })

        const excluded = resolveGroupSettingSeed({
            lineage: ['root'],
            groupRows: [groupRow('root', 'runtime.replicas', 2)],
            allowRows: [
                allowRow('root', 'runtime.replicas', {
                    kind: 'range',
                    max: 5,
                }),
            ],
            serviceRows: [serviceRow('runtime.replicas', 9)],
            envKind: null,
        })
        expect(excluded.settings).toEqual({ 'runtime.replicas': 2 })
        expect(excluded.excluded).toContainEqual(
            expect.objectContaining({
                groupId: null,
                value: 9,
                reason: 'not-allowed',
            })
        )

        // An enforced group value excludes the service value entirely, even when disallowed by a later allow.
        expect(
            resolveGroupSettingSeed({
                lineage: ['root'],
                groupRows: [
                    groupRow('root', 'runtime.replicas', 2, { enforced: true }),
                ],
                allowRows: [
                    allowRow('root', 'runtime.replicas', {
                        kind: 'range',
                        max: 1,
                    }),
                ],
                serviceRows: [serviceRow('runtime.replicas', 1)],
                envKind: null,
            }).settings
        ).toEqual({})
    })
})
