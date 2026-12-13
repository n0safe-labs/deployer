import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { ServicePatch } from '@deployer/contracts-entities'

import { RuntimeInvalid } from '../../../../core/runtime.errors'

import { applyServicePatches, summarizeServicePatch } from './service-patches'

/** A disposable build context; each test owns one. */
function context(): string {
    return mkdtempSync(path.join(os.tmpdir(), 'deployer-patches-'))
}

const patch = (pathValue: string, content: string): ServicePatch => ({
    path: pathValue,
    content,
})

const apply = (root: string, patches: readonly ServicePatch[]) =>
    Effect.runPromise(applyServicePatches({ buildContextPath: root, patches }))

const reject = (root: string, patches: readonly ServicePatch[]) =>
    Effect.runPromise(
        Effect.flip(applyServicePatches({ buildContextPath: root, patches }))
    )

describe('service file patches (FEAT-046)', () => {
    it('adds a file and replaces an existing one', async () => {
        const root = context()
        writeFileSync(path.join(root, 'nginx.conf'), 'old\n')

        const applied = await apply(root, [
            patch('nginx.conf', 'new\n'),
            patch('conf.d/site.conf', 'server {}\n'),
        ])

        expect(readFileSync(path.join(root, 'nginx.conf'), 'utf8')).toBe(
            'new\n'
        )
        expect(readFileSync(path.join(root, 'conf.d/site.conf'), 'utf8')).toBe(
            'server {}\n'
        )
        expect(applied).toEqual([
            summarizeServicePatch(patch('nginx.conf', 'new\n')),
            summarizeServicePatch(patch('conf.d/site.conf', 'server {}\n')),
        ])
    })

    it('creates parent directories and allows an empty file', async () => {
        const root = context()

        await apply(root, [patch('a/b/c/empty.txt', '')])

        expect(readFileSync(path.join(root, 'a/b/c/empty.txt'), 'utf8')).toBe(
            ''
        )
    })

    it.each([
        ['/etc/passwd', 'must be relative to the build context'],
        ['../escape.txt', 'must not contain a ".." segment'],
        ['a/../../escape.txt', 'must not contain a ".." segment'],
        ['C:/Windows/file', 'must not start with a drive letter'],
        ['C:file', 'must not start with a drive letter'],
        ['file\0.txt', 'must not contain a NUL or a line break'],
        ['file\n.txt', 'must not contain a NUL or a line break'],
        ['file\r.txt', 'must not contain a NUL or a line break'],
        ['dir\\file.txt', 'must use "/" separators'],
        ['dir//file.txt', 'must not contain an empty segment'],
        ['dir/', 'must not contain an empty segment'],
        ['./', 'must not contain an empty segment'],
    ])('refuses the unsafe path %s', async (unsafe, reason) => {
        const root = context()

        const failure = await reject(root, [patch(unsafe, 'x')])

        expect(failure).toBeInstanceOf(RuntimeInvalid)
        expect(failure.reason).toContain(reason)
    })

    it('does not write through a symlinked directory outside the context', async () => {
        const root = context()
        const outside = context()
        symlinkSync(outside, path.join(root, 'link'))

        const failure = await reject(root, [
            patch('link/escaped.txt', 'escaped'),
        ])

        expect(failure).toBeInstanceOf(RuntimeInvalid)
        expect(failure.reason).toContain('symlink outside the build context')
        expect(() =>
            readFileSync(path.join(outside, 'escaped.txt'), 'utf8')
        ).toThrow()
    })

    it('does not replace a symlink that points outside the context', async () => {
        const root = context()
        const outside = context()
        const target = path.join(outside, 'target.txt')
        writeFileSync(target, 'original')
        symlinkSync(target, path.join(root, 'link.txt'))

        const failure = await reject(root, [patch('link.txt', 'changed')])

        expect(failure).toBeInstanceOf(RuntimeInvalid)
        expect(readFileSync(target, 'utf8')).toBe('original')
    })

    it('refuses to overwrite a directory', async () => {
        const root = context()
        mkdirSync(path.join(root, 'public'))

        const failure = await reject(root, [patch('public', 'file')])

        expect(failure).toBeInstanceOf(RuntimeInvalid)
        expect(failure.reason).toContain('cannot overwrite a directory')
    })

    it('refuses a path component that is a file', async () => {
        const root = context()
        writeFileSync(path.join(root, 'file'), 'x')

        const failure = await reject(root, [patch('file/child.txt', 'x')])

        expect(failure).toBeInstanceOf(RuntimeInvalid)
        expect(failure.reason).toContain('is not a directory')
    })

    it('enforces the per-service count, per-file and total bounds', async () => {
        const root = context()

        const tooMany = Array.from({ length: 51 }, (_, index) =>
            patch(`file-${String(index)}.txt`, 'x')
        )
        expect(await reject(root, tooMany)).toBeInstanceOf(RuntimeInvalid)

        const tooLarge = await reject(root, [
            patch('big.txt', 'x'.repeat(256 * 1024 + 1)),
        ])
        expect(tooLarge).toBeInstanceOf(RuntimeInvalid)

        const total = await reject(
            root,
            Array.from({ length: 5 }, (_, index) =>
                patch(`big-${String(index)}.txt`, 'x'.repeat(256 * 1024))
            )
        )
        expect(total).toBeInstanceOf(RuntimeInvalid)
        expect(total.reason).toContain('over the 1048576 byte service limit')
    })

    it('refuses duplicate normalized paths', async () => {
        const root = context()

        const failure = await reject(root, [
            patch('a/b.txt', 'one'),
            patch('./a/b.txt', 'two'),
        ])

        expect(failure).toBeInstanceOf(RuntimeInvalid)
        expect(failure.reason).toContain('is applied twice')
    })

    it('never includes file content in an issue or a summary', () => {
        const root = context()
        const secret = 'super-secret-content'

        const summary = summarizeServicePatch(patch('config.txt', secret))
        expect(summary).toEqual({
            path: 'config.txt',
            sizeBytes: Buffer.byteLength(secret),
            sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
        })
        expect(JSON.stringify(summary)).not.toContain(secret)

        rmSync(root, { recursive: true, force: true })
    })
})
