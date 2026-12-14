import { describe, expect, it } from 'vitest'

import { sha256HexAsync } from './hash'
import { sha256Hex } from './hash-node'

const EMPTY_SHA256 =
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'

describe('sha256Hex (node)', () => {
    it('hashes the empty string to the well-known empty digest', () => {
        expect(sha256Hex('')).toBe(EMPTY_SHA256)
        expect(sha256Hex(new Uint8Array())).toBe(EMPTY_SHA256)
    })

    it('matches the WebCrypto implementation for strings and bytes', async () => {
        const long = 'deployer-'.repeat(1_000)
        const cases: (string | Uint8Array)[] = [
            '',
            'héllo😀',
            new Uint8Array([0, 255, 1, 2]),
            long,
        ]
        for (const input of cases) {
            expect(sha256Hex(input)).toBe(await sha256HexAsync(input))
        }
    })
})
