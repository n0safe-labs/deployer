import { describe, expect, it } from 'vitest'

import { passkeySupport } from './passkey'
import { devicesOf, otherDevicesOf, type DeviceSession } from './sessions'

const session = (
    overrides: Partial<DeviceSession> & Pick<DeviceSession, 'id'>
): DeviceSession => ({
    token: `token-${overrides.id}`,
    createdAt: '2026-01-01T00:00:00.000Z',
    expiresAt: '2026-02-01T00:00:00.000Z',
    ...overrides,
})

describe('devicesOf', () => {
    it('marks the current device by id and sorts newest first', () => {
        const rows = devicesOf(
            [
                session({ id: 'old', createdAt: '2026-01-01T00:00:00.000Z' }),
                session({ id: 'new', createdAt: '2026-03-01T00:00:00.000Z' }),
                session({ id: 'mid', createdAt: '2026-02-01T00:00:00.000Z' }),
            ],
            'mid'
        )
        expect(rows.map((row) => row.id)).toEqual(['new', 'mid', 'old'])
        expect(rows.map((row) => row.current)).toEqual([false, true, false])
    })

    it('puts invalid or missing dates last', () => {
        const rows = devicesOf(
            [
                session({ id: 'bad', createdAt: 'not-a-date' }),
                session({ id: 'good', createdAt: '2026-01-01T00:00:00.000Z' }),
                session({
                    id: 'missing',
                    createdAt: undefined as unknown as string,
                }),
            ],
            null
        )
        expect(rows.map((row) => row.id)).toEqual([
            'good',
            expect.stringMatching(/^(bad|missing)$/),
            expect.stringMatching(/^(bad|missing)$/),
        ])
        expect(rows[0]?.id).toBe('good')
    })

    it('uses updatedAt as lastUsedAt and falls back to createdAt', () => {
        const rows = devicesOf(
            [
                session({
                    id: 'a',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    updatedAt: '2026-01-20T00:00:00.000Z',
                }),
                session({ id: 'b', createdAt: '2026-01-02T00:00:00.000Z' }),
                session({
                    id: 'c',
                    createdAt: '2026-01-03T00:00:00.000Z',
                    updatedAt: null,
                }),
            ],
            undefined
        )
        const byId = new Map(rows.map((row) => [row.id, row]))
        expect(byId.get('a')?.lastUsedAt).toBe('2026-01-20T00:00:00.000Z')
        expect(byId.get('b')?.lastUsedAt).toBe('2026-01-02T00:00:00.000Z')
        expect(byId.get('c')?.lastUsedAt).toBe('2026-01-03T00:00:00.000Z')
        expect(rows.every((row) => !row.current)).toBe(true)
    })

    it('handles Date values and empty input', () => {
        expect(devicesOf([], 'x')).toEqual([])
        const rows = devicesOf(
            [
                session({
                    id: 'a',
                    createdAt: new Date('2026-01-01T00:00:00.000Z'),
                }),
                session({
                    id: 'b',
                    createdAt: new Date('2026-02-01T00:00:00.000Z'),
                }),
            ],
            'a'
        )
        expect(rows.map((row) => row.id)).toEqual(['b', 'a'])
    })

    it('does not mutate the input order', () => {
        const input = [
            session({ id: 'old', createdAt: '2026-01-01T00:00:00.000Z' }),
            session({ id: 'new', createdAt: '2026-03-01T00:00:00.000Z' }),
        ]
        devicesOf(input, null)
        expect(input.map((row) => row.id)).toEqual(['old', 'new'])
    })
})

describe('otherDevicesOf', () => {
    it('excludes the current device', () => {
        const rows = devicesOf(
            [
                session({ id: 'a', createdAt: '2026-01-01T00:00:00.000Z' }),
                session({ id: 'b', createdAt: '2026-02-01T00:00:00.000Z' }),
            ],
            'a'
        )
        expect(otherDevicesOf(rows).map((row) => row.id)).toEqual(['b'])
        expect(otherDevicesOf([])).toEqual([])
    })
})

describe('passkeySupport', () => {
    it('is available when PublicKeyCredential is truthy', () => {
        expect(passkeySupport({ PublicKeyCredential: {} })).toBe('available')
    })

    it('is unsupported when it is absent or falsy', () => {
        expect(passkeySupport({})).toBe('unsupported')
        expect(passkeySupport({ PublicKeyCredential: undefined })).toBe(
            'unsupported'
        )
        expect(passkeySupport({ PublicKeyCredential: null })).toBe(
            'unsupported'
        )
        expect(passkeySupport(null)).toBe('unsupported')
        expect(passkeySupport(undefined)).toBe('unsupported')
    })
})
