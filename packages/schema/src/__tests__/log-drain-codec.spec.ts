import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The drain's secret columns must be sealed by the SAME application codec as every
 * other encrypted column, not by a second implementation in the feature module.
 *
 * The registry is module-level state, so each case starts from a fresh module graph.
 */

const sealer = {
    seal: (plaintext: string) =>
        `enc:v1:${Buffer.from(plaintext).toString('base64')}`,
    open: (stored: string) =>
        Buffer.from(stored.slice('enc:v1:'.length), 'base64').toString('utf8'),
}

type Codec = {
    dataType: () => string
    toDriver: (value: unknown) => string
    fromDriver: (value: unknown) => unknown
}

const codecOf = (column: unknown): Codec =>
    (column as { config: { customTypeParams: Codec } }).config.customTypeParams

describe('log drain encrypted columns', () => {
    beforeEach(() => {
        vi.resetModules()
    })

    it('seals and opens custom headers as one jsonb envelope', async () => {
        const codec = await import('../codecs/codec-registry')
        codec.configureSchemaCodecs({ sealing: sealer })
        const schema = await import('../global/runtime/log-drain')
        const column = codecOf(schema.logDrains.headers)
        expect(column.dataType()).toBe('jsonb')

        const driver = column.toDriver({
            'X-Api-Key': 'super-secret-value',
        })
        const stored = JSON.parse(driver) as string
        expect(stored).toContain('enc:v1:')
        expect(driver).not.toContain('super-secret-value')
        expect(column.fromDriver(stored)).toEqual({
            'X-Api-Key': 'super-secret-value',
        })
    })

    it('seals and opens the bearer token', async () => {
        const codec = await import('../codecs/codec-registry')
        codec.configureSchemaCodecs({ sealing: sealer })
        const schema = await import('../global/runtime/log-drain')
        const column = codecOf(schema.logDrains.token)
        expect(column.dataType()).toBe('text')

        const stored = column.toDriver('token-value')
        expect(stored).toContain('enc:v1:')
        expect(stored).not.toContain('token-value')
        expect(column.fromDriver(stored)).toBe('token-value')
    })
})
