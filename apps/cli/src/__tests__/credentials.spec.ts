import { mkdtemp, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { readCredentials, writeCredentials } from '../credentials'

describe('credentials file', () => {
    it('round-trips and is private (0600)', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'deployer-cli-'))
        const path = join(dir, 'deployer', 'credentials.json')
        await writeCredentials(
            {
                apiUrl: 'https://deployer.example',
                token: 'tok',
                loggedInAt: '2026-11-17T00:00:00.000Z',
            },
            path
        )

        expect(await readCredentials(path)).toEqual({
            apiUrl: 'https://deployer.example',
            token: 'tok',
            cookie: undefined,
            loggedInAt: '2026-11-17T00:00:00.000Z',
        })
        expect((await stat(path)).mode & 0o777).toBe(0o600)
        expect((await readFile(path, 'utf8')).startsWith('{')).toBe(true)
    })

    it('returns null for a missing file', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'deployer-cli-'))
        expect(await readCredentials(join(dir, 'nothing.json'))).toBeNull()
    })
})
