import { describe, expect, it } from 'vitest'

import {
    backupChecksum,
    cronMatches,
    nextCronRun,
    openBackup,
    openBackupWithKeys,
    planRetention,
    sealBackup,
    sealBackupWithKeys,
} from './backup.rules'

const SECRET = 'a-test-secret-long-enough'

describe('backup encryption', () => {
    it('round-trips the artifact', () => {
        const plaintext = Buffer.from('dump-bytes')
        const sealed = sealBackup(plaintext, SECRET)
        expect(sealed.subarray(0, 4).toString('ascii')).toBe('DBK1')
        expect(openBackup(sealed, SECRET)).toEqual(plaintext)
    })

    it('refuses a tampered artifact', () => {
        const sealed = sealBackup(Buffer.from('dump-bytes'), SECRET)
        const last = sealed.length - 1
        sealed.writeUInt8(sealed.readUInt8(last) ^ 0xff, last)
        expect(() => openBackup(sealed, SECRET)).toThrow()
    })

    it('refuses a wrong key', () => {
        const sealed = sealBackup(Buffer.from('dump-bytes'), SECRET)
        expect(() => openBackup(sealed, 'another-secret-long-enough')).toThrow()
    })

    it('refuses a short secret', () => {
        expect(() => sealBackup(Buffer.from('x'), 'short')).toThrow(/too short/)
    })

    it('checksums the sealed artifact, not the plaintext', () => {
        const plaintext = Buffer.from('dump-bytes')
        const first = sealBackup(plaintext, SECRET)
        const second = sealBackup(plaintext, SECRET)
        expect(backupChecksum(first)).toMatch(/^[0-9a-f]{64}$/)
        // A fresh salt/iv each time, so two seals of the same dump differ.
        expect(backupChecksum(first)).not.toBe(backupChecksum(second))
        expect(backupChecksum(first)).toBe(backupChecksum(first))
    })

    it('seals with the first purpose key and opens old raw-root artifacts through the fallback list', () => {
        const plaintext = Buffer.from('dump-bytes')
        const backupKey = 'b'.repeat(64)
        const legacyRoot = 'a-legacy-root-secret-long-enough'
        const oldArtifact = sealBackup(plaintext, legacyRoot)

        expect(
            openBackupWithKeys(oldArtifact, [backupKey, legacyRoot])
        ).toEqual(plaintext)

        const sealed = sealBackupWithKeys(plaintext, [backupKey, legacyRoot])
        expect(openBackupWithKeys(sealed, [backupKey])).toEqual(plaintext)
        expect(
            openBackupWithKeys(sealed, ['wrong-key-long-enough', backupKey])
        ).toEqual(plaintext)
    })

    it('prefers the purpose key when an artifact happens to be openable by both', () => {
        const plaintext = Buffer.from('dump-bytes')
        const chosen = 'purpose-key-long-enough'
        const other = 'a-legacy-root-secret-long-enough'
        const sealed = sealBackupWithKeys(plaintext, [chosen, other])
        // First candidate opens it; the fallback is never needed.
        expect(openBackupWithKeys(sealed, [chosen, other])).toEqual(plaintext)
        expect(() => openBackupWithKeys(sealed, [other])).toThrow()
    })

    it('fails closed when no keys are available', () => {
        expect(() => sealBackupWithKeys(Buffer.from('dump-bytes'), [])).toThrow(
            /No backup encryption key/
        )
        expect(() => openBackupWithKeys(Buffer.from('dump-bytes'), [])).toThrow(
            /No backup decryption key/
        )
    })

    it('never leaks key material in open or seal errors', () => {
        const key = 'super-secret-key-material-long-enough'
        const sealed = sealBackup(Buffer.from('dump-bytes'), key)
        try {
            openBackupWithKeys(sealed, ['another-secret-key-long-enough'])
            throw new Error('expected openBackupWithKeys to throw')
        } catch (error) {
            expect(String(error)).not.toContain(key)
            expect(String(error)).not.toContain(
                'another-secret-key-long-enough'
            )
        }
        try {
            sealBackupWithKeys(Buffer.from('dump-bytes'), [])
            throw new Error('expected sealBackupWithKeys to throw')
        } catch (error) {
            expect(String(error)).not.toContain(key)
        }
    })
})

describe('cronMatches', () => {
    it('matches a fixed time and rejects another', () => {
        const at = new Date('2026-11-17T03:30:00.000Z')
        expect(cronMatches(at, '30 3 * * *')).toBe(true)
        expect(cronMatches(at, '31 3 * * *')).toBe(false)
    })

    it('supports steps, lists and ranges', () => {
        const at = new Date('2026-11-17T03:30:00.000Z')
        expect(cronMatches(at, '*/10 * * * *')).toBe(true)
        expect(cronMatches(at, '0,30 * * * *')).toBe(true)
        expect(cronMatches(at, '0-40/30 * * * *')).toBe(true)
    })

    it('rejects an invalid expression', () => {
        expect(() => cronMatches(new Date(), '* * *')).toThrow(/5 fields/)
        expect(() => cronMatches(new Date(), '99 * * * *')).toThrow(/range/)
    })

    it('finds the next run strictly after the instant', () => {
        const next = nextCronRun(
            new Date('2026-11-17T03:30:00.000Z'),
            '0 4 * * *'
        )
        expect(next?.toISOString()).toBe('2026-11-17T04:00:00.000Z')
    })
})

describe('planRetention', () => {
    const now = new Date('2026-11-17T12:00:00.000Z')
    const artifact = (id: string, hoursAgo: number, sizeBytes: number) => ({
        id,
        storageKey: `${id}.dbk`,
        startedAt: new Date(now.getTime() - hoursAgo * 3_600_000),
        sizeBytes,
    })

    it('keeps only the newest N by count', () => {
        const doomed = planRetention(
            [artifact('a', 1, 10), artifact('b', 2, 10), artifact('c', 3, 10)],
            { count: 2, days: 0, maxStorageBytes: 0 },
            now
        )
        expect(doomed.map((entry) => entry.id)).toEqual(['c'])
    })

    it('prunes by age', () => {
        const doomed = planRetention(
            [artifact('old', 24 * 10, 10), artifact('new', 1, 10)],
            { count: 0, days: 7, maxStorageBytes: 0 },
            now
        )
        expect(doomed.map((entry) => entry.id)).toEqual(['old'])
    })

    it('prunes when the total exceeds the storage cap', () => {
        const doomed = planRetention(
            [artifact('a', 1, 60), artifact('b', 2, 50), artifact('c', 3, 40)],
            { count: 0, days: 0, maxStorageBytes: 100 },
            now
        )
        expect(doomed.map((entry) => entry.id)).toEqual(['b'])
    })
})
