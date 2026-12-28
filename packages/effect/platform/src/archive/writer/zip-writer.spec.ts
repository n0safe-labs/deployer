import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

import { FileSystem } from '@deployer/effect-infra'

import { ArchiveExtractor } from '../extractor/archive-extractor'

import { createZip, writeZip } from './zip-writer'

const layer = ArchiveExtractor.layer.pipe(Layer.provideMerge(FileSystem.layer))

type Sandbox = { root: string; archive: string; dest: string }

const withSandbox = <A>(
    body: (sandbox: Sandbox) => Effect.Effect<A, unknown, ArchiveExtractor>
) =>
    Effect.runPromise(
        Effect.scoped(
            Effect.gen(function* () {
                const fs = yield* FileSystem
                const root = yield* fs.makeTempDirectory('zip-writer-')
                return yield* body({
                    root,
                    archive: join(root, 'upload.zip'),
                    dest: join(root, 'out', 'src'),
                })
            })
        ).pipe(Effect.provide(layer))
    )

describe('zip writer', () => {
    it('createZip builds a zip that ArchiveExtractor extracts', async () => {
        const binary = new Uint8Array([0, 1, 2, 255])
        const bytes = await createZip({
            'hello.txt': 'hello',
            'nested/data.bin': binary,
            'blob.txt': new Blob(['from blob']),
        })
        expect(bytes).toBeInstanceOf(Uint8Array)

        const result = await withSandbox((sandbox) =>
            Effect.gen(function* () {
                yield* Effect.promise(() => Bun.write(sandbox.archive, bytes))
                const report = yield* (yield* ArchiveExtractor).extract(
                    sandbox.archive,
                    sandbox.dest
                )
                const contents = yield* Effect.promise(async () => ({
                    hello: await Bun.file(
                        join(sandbox.dest, 'hello.txt')
                    ).text(),
                    binary: new Uint8Array(
                        await Bun.file(
                            join(sandbox.dest, 'nested/data.bin')
                        ).arrayBuffer()
                    ),
                    blob: await Bun.file(join(sandbox.dest, 'blob.txt')).text(),
                }))
                return { report, contents }
            })
        )

        expect(result.report).toMatchObject({
            format: 'zip',
            files: 3,
            directories: 0,
        })
        expect(result.contents.hello).toBe('hello')
        expect(Array.from(result.contents.binary)).toEqual([0, 1, 2, 255])
        expect(result.contents.blob).toBe('from blob')
    })

    it('writeZip writes a zip and resolves with the bytes written', async () => {
        const result = await withSandbox((sandbox) =>
            Effect.gen(function* () {
                const written = yield* Effect.promise(() =>
                    writeZip(sandbox.archive, {
                        'a.txt': 'alpha',
                        'dir/b.txt': 'beta',
                    })
                )
                const report = yield* (yield* ArchiveExtractor).extract(
                    sandbox.archive,
                    sandbox.dest
                )
                const contents = yield* Effect.promise(async () => ({
                    a: await Bun.file(join(sandbox.dest, 'a.txt')).text(),
                    b: await Bun.file(join(sandbox.dest, 'dir/b.txt')).text(),
                    size: Bun.file(sandbox.archive).size,
                }))
                return { written, report, contents }
            })
        )

        expect(result.written).toBe(result.contents.size)
        expect(result.written).toBeGreaterThan(0)
        expect(result.report).toMatchObject({
            format: 'zip',
            files: 2,
            directories: 0,
        })
        expect(result.contents.a).toBe('alpha')
        expect(result.contents.b).toBe('beta')
    })

    it('Bun.Archive normalises hostile entry names before ArchiveExtractor sees them', async () => {
        const bytes = await createZip({
            '../escape.txt': 'traversal',
            'a/../../evil.txt': 'deep traversal',
            '/abs.txt': 'absolute',
            '..\\win.txt': 'backslash',
        })

        const result = await withSandbox((sandbox) =>
            Effect.gen(function* () {
                yield* Effect.promise(() => Bun.write(sandbox.archive, bytes))
                const report = yield* (yield* ArchiveExtractor).extract(
                    sandbox.archive,
                    sandbox.dest
                )
                const contents = yield* Effect.promise(async () => ({
                    escape: await Bun.file(
                        join(sandbox.dest, 'escape.txt')
                    ).text(),
                    evil: await Bun.file(join(sandbox.dest, 'evil.txt')).text(),
                    abs: await Bun.file(join(sandbox.dest, 'abs.txt')).text(),
                    win: await Bun.file(join(sandbox.dest, 'win.txt')).text(),
                }))
                return {
                    report,
                    contents,
                    rootEntries: readdirSync(sandbox.root).sort(),
                    outEntries: readdirSync(join(sandbox.root, 'out')).sort(),
                    escapedOutside:
                        existsSync(join(sandbox.root, 'escape.txt')) ||
                        existsSync(join(sandbox.root, 'evil.txt')),
                }
            })
        )

        expect(result.report).toMatchObject({
            format: 'zip',
            files: 4,
            directories: 0,
        })
        expect(result.contents).toEqual({
            escape: 'traversal',
            evil: 'deep traversal',
            abs: 'absolute',
            win: 'backslash',
        })
        expect(result.rootEntries).toEqual(['out', 'upload.zip'])
        expect(result.outEntries).toEqual(['src'])
        expect(result.escapedOutside).toBe(false)
    })

    it('rejects a NUL byte in an entry name', async () => {
        await expect(createZip({ 'bad\0name.txt': 'x' })).rejects.toThrow(
            'null byte'
        )
    })
})
