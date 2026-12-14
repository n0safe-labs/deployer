import { describe, expect, it } from 'vitest'

import { sha256HexAsync } from './hash'

const EMPTY_SHA256 =
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'

describe('sha256HexAsync', () => {
    it('hashes the empty string to the well-known empty digest', async () => {
        await expect(sha256HexAsync('')).resolves.toBe(EMPTY_SHA256)
        await expect(sha256HexAsync(new Uint8Array())).resolves.toBe(
            EMPTY_SHA256
        )
    })

    it('accepts the same string and byte inputs with lowercase hex output', async () => {
        const text = await sha256HexAsync('héllo😀')
        const bytes = await sha256HexAsync(
            new TextEncoder().encode('héllo😀')
        )
        expect(text).toBe(bytes)
        expect(text).toMatch(/^[0-9a-f]{64}$/)
    })
})
