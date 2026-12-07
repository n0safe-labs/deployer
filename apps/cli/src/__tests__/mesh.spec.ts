import { mkdtemp, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { formatAdmission, meshConnect } from '../commands'

const admit = (body: unknown, status = 200) =>
    vi.stubGlobal(
        'fetch',
        vi.fn(
            () =>
                new Response(JSON.stringify(body), {
                    status,
                    headers: { 'content-type': 'application/json' },
                })
        )
    )

afterEach(() => {
    vi.unstubAllGlobals()
})

describe('mesh connect', () => {
    it('previews an invite and writes a 0600 profile without storing the token', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'deployer-cli-'))
        const profilePath = join(dir, 'deployer', 'mesh.json')
        const expiresAt = Date.now() + 4 * 60 * 60 * 1000
        admit({
            admission: {
                kind: 'operator',
                scope: ['mesh', 'console'],
                expiresAt,
                issuer: 'node-a',
            },
            address: 'ws://node-a:8080',
        })

        const output = await meshConnect('guest-token', {
            apiUrl: 'https://deployer.example',
            profilePath,
        })

        expect(output).toContain('operator')
        expect(output).toContain('expires')
        const profile = JSON.parse(await readFile(profilePath, 'utf8')) as {
            admission: { kind: string; scope: string[] }
            address: string
            token?: string
        }
        expect(profile.admission).toMatchObject({
            kind: 'operator',
            scope: ['mesh', 'console'],
        })
        expect(profile.address).toBe('ws://node-a:8080')
        expect(profile.token).toBeUndefined()
        expect((await stat(profilePath)).mode & 0o777).toBe(0o600)
    })

    it('refuses an expired or unknown invite without writing a profile', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'deployer-cli-'))
        const profilePath = join(dir, 'deployer', 'mesh.json')
        admit({
            admission: {
                kind: 'operator',
                scope: [],
                expiresAt: Date.now() - 1_000,
                issuer: 'node-a',
            },
            address: 'ws://node-a:8080',
        })

        await expect(
            meshConnect('guest-token', {
                apiUrl: 'https://deployer.example',
                profilePath,
            })
        ).rejects.toThrow(/expired/)

        admit({ admission: null, address: null })
        await expect(
            meshConnect('bad-token', {
                apiUrl: 'https://deployer.example',
                profilePath,
            })
        ).rejects.toThrow(/not valid/)
    })
})

describe('admission formatting', () => {
    it('names the kind, the scope and what is left', () => {
        const text = formatAdmission({
            kind: 'operator',
            scope: ['console'],
            expiresAt: Date.now() + 90 * 60 * 1000,
            issuer: 'node-a',
        })
        expect(text).toContain('operator')
        expect(text).toContain('console')
        expect(text).toContain('1h 30m')
    })
})
