import { createHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import {
    derivePurposeKey,
    derivePurposeKeyRing,
    derivePurposeKeys,
    LEGACY_V2_PURPOSE_NAMES,
    legacyPurposeKeyRing,
    PURPOSE_KEY_VERSION,
    PURPOSE_NAMES,
    type PurposeName,
    type RootSecretRing,
} from './purpose-keys'

const ROOT_ONE = 'root-one-secret-0123456789abcdef'
const ROOT_TWO = 'root-two-secret-fedcba9876543210'
const ROOT_THREE = 'root-three-secret-0011223344556677'
const HEX_64 = /^[0-9a-f]{64}$/

describe('per-purpose key derivation', () => {
    it('is deterministic and returns 64 lowercase hex characters', () => {
        const first = derivePurposeKey(ROOT_ONE, 'column', 1)
        const second = derivePurposeKey(ROOT_ONE, 'column', 1)
        expect(first).toBe(second)
        expect(first).toMatch(HEX_64)
        expect(PURPOSE_KEY_VERSION).toBe('v1')
    })

    it('separates every purpose for the same root and generation', () => {
        const keys = PURPOSE_NAMES.map((purpose) =>
            derivePurposeKey(ROOT_ONE, purpose, 1)
        )
        expect(new Set(keys).size).toBe(PURPOSE_NAMES.length)
        for (let i = 0; i < keys.length; i += 1) {
            for (let j = i + 1; j < keys.length; j += 1) {
                expect(keys[i]).not.toBe(keys[j])
            }
        }
    })

    it('separates every distinct purpose/generation key', () => {
        const keys = PURPOSE_NAMES.flatMap((purpose) =>
            (purpose === 'sso-legacy' ? [1] : [1, 2, 3]).map((generation) => ({
                purpose,
                generation,
                key: derivePurposeKey(ROOT_ONE, purpose, generation),
            }))
        )
        expect(new Set(keys.map((entry) => entry.key)).size).toBe(keys.length)
    })

    it('separates generations for the same root and purpose', () => {
        for (const purpose of PURPOSE_NAMES) {
            if (purpose === 'sso-legacy') continue
            const gen1 = derivePurposeKey(ROOT_ONE, purpose, 1)
            const gen2 = derivePurposeKey(ROOT_ONE, purpose, 2)
            expect(gen1).not.toBe(gen2)
        }
    })

    it('never embeds the root in derived output', () => {
        for (const purpose of PURPOSE_NAMES) {
            const key = derivePurposeKey(ROOT_ONE, purpose, 1)
            expect(key).not.toContain(ROOT_ONE)
            expect(JSON.stringify({ key })).not.toContain(ROOT_ONE)
        }
    })

    it('derives sso-legacy with the exact legacy SSO hash and differs from other purposes', () => {
        const expected = createHash('sha256')
            .update(`${ROOT_ONE}:deployer:sso-secret:v1`)
            .digest('hex')
        const legacy = derivePurposeKey(ROOT_ONE, 'sso-legacy', 3)
        expect(legacy).toBe(expected)
        expect(derivePurposeKey(ROOT_ONE, 'sso-legacy', 1)).toBe(expected)
        for (const purpose of PURPOSE_NAMES) {
            if (purpose === 'sso-legacy') continue
            expect(derivePurposeKey(ROOT_ONE, purpose, 3)).not.toBe(legacy)
        }
        const ring = derivePurposeKeyRing(
            {
                generation: 2,
                value: ROOT_TWO,
                previous: [{ generation: 1, value: ROOT_ONE }],
            },
            'sso-legacy'
        )
        expect(ring.current).toBe(
            createHash('sha256')
                .update(`${ROOT_TWO}:deployer:sso-secret:v1`)
                .digest('hex')
        )
        expect(ring.previous).toEqual([
            {
                generation: 1,
                key: createHash('sha256')
                    .update(`${ROOT_ONE}:deployer:sso-secret:v1`)
                    .digest('hex'),
            },
        ])
    })

    it('keeps the legacy v2 purpose names as the original five purposes', () => {
        expect(LEGACY_V2_PURPOSE_NAMES).toEqual([
            'session',
            'column',
            'claim',
            'ingress',
            'workload',
        ])
        expect(PURPOSE_NAMES).toContain('backup')
        expect(PURPOSE_NAMES).toContain('sso')
        expect(PURPOSE_NAMES).toContain('sso-legacy')
    })

    it('derives previous generations from each previous root and preserves order', () => {
        const rootRing: RootSecretRing = {
            generation: 3,
            value: ROOT_THREE,
            previous: [
                { generation: 2, value: ROOT_TWO },
                { generation: 1, value: ROOT_ONE },
            ],
        }

        const ring = derivePurposeKeyRing(rootRing, 'column')
        expect(ring).toEqual({
            generation: 3,
            current: derivePurposeKey(ROOT_THREE, 'column', 3),
            previous: [
                {
                    generation: 2,
                    key: derivePurposeKey(ROOT_TWO, 'column', 2),
                },
                {
                    generation: 1,
                    key: derivePurposeKey(ROOT_ONE, 'column', 1),
                },
            ],
        })
        expect(
            derivePurposeKeyRing(
                {
                    generation: 2,
                    value: ROOT_TWO,
                    previous: [{ generation: 1, value: ROOT_ONE }],
                },
                'column'
            ).current
        ).toBe(ring.previous[0]?.key)
        expect(
            derivePurposeKeyRing(
                { generation: 1, value: ROOT_ONE, previous: [] },
                'column'
            ).current
        ).toBe(ring.previous[1]?.key)
    })

    it('derivePurposeKeys fills every purpose with a distinct ring', () => {
        const rootRing: RootSecretRing = {
            generation: 1,
            value: ROOT_ONE,
            previous: [],
        }
        const keys = derivePurposeKeys(rootRing)
        expect(Object.keys(keys).sort()).toEqual([...PURPOSE_NAMES].sort())
        const current = new Set<string>()
        for (const purpose of PURPOSE_NAMES) {
            expect(keys[purpose]).toEqual(
                derivePurposeKeyRing(rootRing, purpose)
            )
            current.add(keys[purpose].current)
        }
        expect(current.size).toBe(PURPOSE_NAMES.length)
    })

    it('rotation changes the current key and keeps the previous key deterministic', () => {
        const before: RootSecretRing = {
            generation: 1,
            value: ROOT_ONE,
            previous: [],
        }
        const after: RootSecretRing = {
            generation: 2,
            value: ROOT_TWO,
            previous: [{ generation: 1, value: ROOT_ONE }],
        }
        const first = derivePurposeKeyRing(before, 'claim')
        const rotated = derivePurposeKeyRing(after, 'claim')
        expect(rotated.current).not.toBe(first.current)
        expect(rotated.current).toBe(derivePurposeKey(ROOT_TWO, 'claim', 2))
        expect(rotated.previous).toEqual([
            { generation: 1, key: first.current },
        ])
    })

    it('legacyPurposeKeyRing keeps the raw root ring values as keys', () => {
        const rootRing: RootSecretRing = {
            generation: 2,
            value: ROOT_TWO,
            previous: [{ generation: 1, value: ROOT_ONE }],
        }
        expect(legacyPurposeKeyRing(rootRing)).toEqual({
            generation: 2,
            current: ROOT_TWO,
            previous: [{ generation: 1, key: ROOT_ONE }],
        })
    })

    it('rejects invalid generations and empty roots without echoing values', () => {
        const secret = 'do-not-echo-this-root'
        for (const generation of [0, -1, 1.5, Number.NaN]) {
            expect(() =>
                derivePurposeKey(secret, 'claim', generation)
            ).toThrowError(/generation/)
        }
        for (const root of ['', '   ']) {
            expect(() => derivePurposeKey(root, 'claim', 1)).toThrowError(
                /root/
            )
        }
        try {
            derivePurposeKey(secret, 'claim', 0)
            throw new Error('expected derivePurposeKey to fail')
        } catch (error) {
            expect(String(error)).not.toContain(secret)
        }

        const badRing: RootSecretRing = {
            generation: 0,
            value: secret,
            previous: [],
        }
        try {
            derivePurposeKeyRing(badRing, 'column')
            throw new Error('expected derivePurposeKeyRing to fail')
        } catch (error) {
            expect(String(error)).not.toContain(secret)
        }
        expect(() =>
            derivePurposeKeyRing(
                {
                    generation: 1,
                    value: ROOT_ONE,
                    previous: [{ generation: 0, value: ROOT_TWO }],
                },
                'column'
            )
        ).toThrowError(/generation/)
        expect(() =>
            legacyPurposeKeyRing({ generation: 1, value: '', previous: [] })
        ).toThrowError(/root/)
        expect(() =>
            derivePurposeKey('x', 'not-a-purpose' as PurposeName, 1)
        ).toThrowError(/purpose/)
    })
})
