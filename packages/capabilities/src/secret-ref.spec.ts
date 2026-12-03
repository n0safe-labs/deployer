import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import {
    envSecretProvider,
    fileSecretProvider,
    parseSecretRef,
    resolveSecretRefs,
} from './secret-ref'

const roots: string[] = []

async function temporaryRoot(): Promise<string> {
    const root = await mkdtemp(path.join(tmpdir(), 'capabilities-secret-'))
    roots.push(root)
    return root
}

afterEach(async () => {
    await Promise.all(
        roots
            .splice(0)
            .map((root) => rm(root, { recursive: true, force: true }))
    )
})

describe('parseSecretRef', () => {
    it('parses a provider and key', () => {
        expect(parseSecretRef('secret://env/API_TOKEN')).toEqual({
            provider: 'env',
            key: 'API_TOKEN',
            version: null,
        })
    })

    it('parses a nested key and an explicit version', () => {
        expect(parseSecretRef('secret://gcp/prod/db#3')).toEqual({
            provider: 'gcp',
            key: 'prod/db',
            version: '3',
        })
    })

    it('keeps @ in a provider-defined label', () => {
        expect(parseSecretRef('secret://vault/prod/db#password@3')).toEqual({
            provider: 'vault',
            key: 'prod/db',
            version: 'password@3',
        })
    })

    it.each([
        'plain-value',
        '',
        'secret:/env/KEY',
        'secret:///KEY',
        'secret://env/',
        'secret://env/KEY#',
        'secret://-env/KEY',
        'secret://env/KEY\n',
        42,
        null,
        undefined,
    ])('returns null for %p', (value) => {
        expect(parseSecretRef(value)).toBeNull()
    })
})

describe('envSecretProvider', () => {
    const provider = envSecretProvider({
        source: { API_TOKEN: 'token-value' },
    })

    it('resolves a key from the environment and ignores the version', async () => {
        expect(
            await provider.resolve({
                provider: 'env',
                key: 'API_TOKEN',
                version: '7',
            })
        ).toBe('token-value')
    })

    it('returns null for a key that is not set', async () => {
        expect(
            await provider.resolve({
                provider: 'env',
                key: 'MISSING',
                version: null,
            })
        ).toBeNull()
        expect(
            await provider.exists?.({
                provider: 'env',
                key: 'MISSING',
                version: null,
            })
        ).toBe(false)
    })
})

describe('fileSecretProvider', () => {
    it('reads a file under the root and strips its trailing newline', async () => {
        const root = await temporaryRoot()
        await writeFile(path.join(root, 'db-password'), 's3cret\n', 'utf8')

        const provider = fileSecretProvider({ root })
        await expect(
            provider.resolve({
                provider: 'file',
                key: 'db-password',
                version: null,
            })
        ).resolves.toBe('s3cret')
    })

    it('reads a nested key', async () => {
        const root = await temporaryRoot()
        await mkdir(path.join(root, 'prod'), { recursive: true })
        await writeFile(path.join(root, 'prod', 'db'), 'nested', 'utf8')

        const provider = fileSecretProvider({ root })
        await expect(
            provider.resolve({
                provider: 'file',
                key: 'prod/db',
                version: null,
            })
        ).resolves.toBe('nested')
    })

    it.each(['../outside', 'prod/../../outside', '/etc/passwd', '..', '.'])(
        'refuses %p instead of reading above the root',
        async (key) => {
            const root = await temporaryRoot()
            const provider = fileSecretProvider({ root })
            await expect(
                provider.resolve({ provider: 'file', key, version: null })
            ).resolves.toBeNull()
        }
    )

    it('returns null when the file is missing', async () => {
        const root = await temporaryRoot()
        const provider = fileSecretProvider({ root })
        await expect(
            provider.resolve({ provider: 'file', key: 'absent', version: null })
        ).resolves.toBeNull()
    })
})

describe('resolveSecretRefs', () => {
    it('replaces only values that are references', async () => {
        const resolved = await resolveSecretRefs(
            { API_TOKEN: 'secret://env/TOKEN', PORT: '8080' },
            [envSecretProvider({ source: { TOKEN: 'resolved-token' } })]
        )

        expect(resolved.issues).toEqual([])
        expect(resolved.values).toEqual({
            API_TOKEN: 'resolved-token',
            PORT: '8080',
        })
    })

    it('reports a missing secret and never substitutes an empty string', async () => {
        const resolved = await resolveSecretRefs(
            { API_TOKEN: 'secret://env/TOKEN' },
            [envSecretProvider({ source: {} })]
        )

        expect(resolved.values).toEqual({})
        expect(resolved.issues).toHaveLength(1)
        expect(resolved.issues[0]).toMatchObject({
            key: 'API_TOKEN',
            reason: 'missing',
            ref: { provider: 'env', key: 'TOKEN', version: null },
        })
        expect(resolved.issues[0]?.message).toContain("provider 'env'")
        expect(resolved.issues[0]?.message).toContain("'TOKEN'")
    })

    it('reports an unknown provider', async () => {
        const resolved = await resolveSecretRefs(
            { API_TOKEN: 'secret://gcp/prod/token#4' },
            [envSecretProvider({ source: {} })]
        )

        expect(resolved.values).toEqual({})
        expect(resolved.issues[0]?.reason).toBe('unknown-provider')
        expect(resolved.issues[0]?.message).toContain("no provider 'gcp'")
    })

    it('reports a provider failure without leaking anything', async () => {
        const resolved = await resolveSecretRefs(
            { API_TOKEN: 'secret://vault/token' },
            [
                {
                    id: 'vault',
                    resolve: () => {
                        throw new Error('permission denied')
                    },
                },
            ]
        )

        expect(resolved.issues[0]?.reason).toBe('error')
        expect(resolved.issues[0]?.message).toContain('permission denied')
        expect(resolved.values).toEqual({})
    })
})
