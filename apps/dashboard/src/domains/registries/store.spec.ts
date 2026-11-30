import { describe, expect, it } from 'vitest'

import { normalizeUrl } from './mock-data'
import { REGISTRY_STORAGE_VERSION, parseRegistries } from './store'

const ROW = {
    id: 'reg-ecr',
    type: 'custom',
    name: 'Production ECR',
    url: 'https://123.dkr.ecr.eu-west-1.amazonaws.com',
    username: 'AWS',
    credential: 'valid',
    status: 'reachable',
    lastCheckedAt: null,
    lastUsedAt: null,
}

const saved = (rows: unknown) => JSON.stringify({ version: REGISTRY_STORAGE_VERSION, rows })

describe('registry persistence', () => {
    it('reads back a saved list, including an empty one', () => {
        expect(parseRegistries(saved([ROW]))).toHaveLength(1)
        expect(parseRegistries(saved([]))).toEqual([])
    })

    it('rejects a missing, corrupt or stale record instead of half-trusting it', () => {
        expect(parseRegistries(null)).toBeNull()
        expect(parseRegistries('not json')).toBeNull()
        expect(parseRegistries(JSON.stringify({ version: REGISTRY_STORAGE_VERSION, rows: [{ id: 'x' }] }))).toBeNull()
        expect(parseRegistries(JSON.stringify({ version: 999, rows: [ROW] }))).toBeNull()
    })

    it('stores a bare host as https', () => {
        expect(normalizeUrl('123.dkr.ecr.eu-west-1.amazonaws.com')).toBe('https://123.dkr.ecr.eu-west-1.amazonaws.com')
        expect(normalizeUrl('https://ghcr.io')).toBe('https://ghcr.io')
        expect(normalizeUrl('')).toBe('')
    })
})
