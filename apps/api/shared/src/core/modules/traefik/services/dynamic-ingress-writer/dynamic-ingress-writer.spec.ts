import {
    mkdir,
    mkdtemp,
    readdir,
    readFile,
    stat,
    utimes,
    writeFile,
} from 'node:fs/promises'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { writeDynamicIngressConfig } from './dynamic-ingress-writer'

const tempDir = () =>
    mkdtemp(join(process.env.TMPDIR ?? '/tmp', 'dynamic-ingress-'))

describe('writeDynamicIngressConfig', () => {
    it('writes a missing file once and treats identical content as a no-op without touching mtime', async () => {
        const directory = await tempDir()
        const target = join(directory, 'dynamic-api.yml')
        const contents = 'http:\n  routers: {}\n  services: {}\n'

        const first = await writeDynamicIngressConfig({
            directory,
            file: 'dynamic-api.yml',
            contents,
            owner: 'writer-spec',
        })
        expect(first).toEqual({ file: target, changed: true })
        expect(await readFile(target, 'utf8')).toBe(contents)

        const marker = new Date(1_700_000_000_000)
        await utimes(target, marker, marker)
        const before = await stat(target)

        const second = await writeDynamicIngressConfig({
            directory,
            file: 'dynamic-api.yml',
            contents,
            owner: 'writer-spec',
        })
        expect(second).toEqual({ file: target, changed: false })
        const after = await stat(target)
        expect(after.mtimeMs).toBe(before.mtimeMs)
        expect(await readFile(target, 'utf8')).toBe(contents)
        expect(await readdir(directory)).toEqual(['dynamic-api.yml'])
    })

    it('rewrites a file when the content differs', async () => {
        const directory = await tempDir()
        const target = join(directory, 'dynamic-api.yml')

        await writeDynamicIngressConfig({
            directory,
            file: 'dynamic-api.yml',
            contents: 'version: 1\n',
            owner: 'writer-spec',
        })
        const changed = await writeDynamicIngressConfig({
            directory,
            file: 'dynamic-api.yml',
            contents: 'version: 2\n',
            owner: 'writer-spec',
        })

        expect(changed).toEqual({ file: target, changed: true })
        expect(await readFile(target, 'utf8')).toBe('version: 2\n')
        expect(await readdir(directory)).toEqual(['dynamic-api.yml'])
    })

    it('serializes concurrent identical writes: one write, the rest are no-ops', async () => {
        const directory = await tempDir()
        const target = join(directory, 'same.yml')
        const contents = 'route: same\n'

        const results = await Promise.all(
            Array.from({ length: 20 }, () =>
                writeDynamicIngressConfig({
                    directory,
                    file: 'same.yml',
                    contents,
                    owner: 'writer-spec',
                })
            )
        )

        expect(results.filter((result) => result.changed)).toHaveLength(1)
        expect(results.every((result) => result.file === target)).toBe(true)
        expect(await readFile(target, 'utf8')).toBe(contents)
        expect(await readdir(directory)).toEqual(['same.yml'])
    })

    it('serializes concurrent writes with different content and leaves one valid document', async () => {
        const directory = await tempDir()
        const target = join(directory, 'mixed.yml')
        const contents = Array.from(
            { length: 16 },
            (_, index) => `version: ${String(index)}\n`
        )

        const results = await Promise.all(
            contents.map((content) =>
                writeDynamicIngressConfig({
                    directory,
                    file: 'mixed.yml',
                    contents: content,
                    owner: 'writer-spec',
                })
            )
        )

        const final = await readFile(target, 'utf8')
        expect(contents).toContain(final)
        expect(results.some((result) => result.changed)).toBe(true)
        expect(await readdir(directory)).toEqual(['mixed.yml'])
    })

    it('serializes writes to two different files in the same directory', async () => {
        const directory = await tempDir()

        const results = await Promise.all([
            writeDynamicIngressConfig({
                directory,
                file: 'dynamic-api.yml',
                contents: 'api: 1\n',
                owner: 'writer-a',
            }),
            writeDynamicIngressConfig({
                directory,
                file: 'dynamic-web.yml',
                contents: 'web: 2\n',
                owner: 'writer-b',
            }),
        ])

        expect(results.every((result) => result.changed)).toBe(true)
        expect(await readFile(join(directory, 'dynamic-api.yml'), 'utf8')).toBe(
            'api: 1\n'
        )
        expect(await readFile(join(directory, 'dynamic-web.yml'), 'utf8')).toBe(
            'web: 2\n'
        )
        expect((await readdir(directory)).sort()).toEqual([
            'dynamic-api.yml',
            'dynamic-web.yml',
        ])
    })

    it('never writes the owner into the target file', async () => {
        const directory = await tempDir()
        const contents = 'http:\n  routers: {}\n  services: {}\n'

        const result = await writeDynamicIngressConfig({
            directory,
            file: 'owner.yml',
            contents,
            owner: 'owner-must-stay-out-of-content',
        })

        expect(result.changed).toBe(true)
        const written = await readFile(join(directory, 'owner.yml'), 'utf8')
        expect(written).toBe(contents)
        expect(written).not.toContain('owner-must-stay-out-of-content')
    })

    it('cleans up a stale lock before writing', async () => {
        const directory = await tempDir()
        const lock = join(directory, '.traefik-config.lock')
        await writeFile(lock, 'stale-lock')
        const stale = new Date(Date.now() - 60_000)
        await utimes(lock, stale, stale)

        const result = await writeDynamicIngressConfig({
            directory,
            file: 'stale.yml',
            contents: 'ok\n',
            owner: 'writer-spec',
        })

        expect(result.changed).toBe(true)
        expect(await readdir(directory)).toEqual(['stale.yml'])
    })

    it('releases the lock and temp file when a write fails', async () => {
        const directory = await tempDir()
        await mkdir(join(directory, 'blocked.yml'))

        await expect(
            writeDynamicIngressConfig({
                directory,
                file: 'blocked.yml',
                contents: 'cannot replace a directory\n',
                owner: 'writer-spec',
            })
        ).rejects.toThrow()

        expect(await readdir(directory)).toEqual(['blocked.yml'])
    })
})
