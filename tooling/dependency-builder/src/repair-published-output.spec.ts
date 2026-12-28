import {
    existsSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    readlinkSync,
    rmSync,
    symlinkSync,
    utimesSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import {
    discoverBuildPackages,
    isApplicationDir,
    mergeDistInto,
    repairPublishedOutput,
} from './repair-published-output'

function writePackage(
    root: string,
    dir: string,
    name: string,
    options: { build?: boolean; dist?: Record<string, string> } = {}
): void {
    const abs = join(root, dir)
    mkdirSync(abs, { recursive: true })
    writeFileSync(
        join(abs, 'package.json'),
        JSON.stringify({
            name,
            version: '1.0.0',
            ...(options.build === false ? {} : { scripts: { build: 'echo' } }),
        })
    )
    for (const [relative, content] of Object.entries(options.dist ?? {})) {
        const file = join(abs, 'dist', relative)
        mkdirSync(join(file, '..'), { recursive: true })
        writeFileSync(file, content)
    }
}

describe('repair-published-output', () => {
    const roots: string[] = []

    afterEach(() => {
        for (const root of roots.splice(0))
            rmSync(root, { recursive: true, force: true })
    })

    function tempRoot(): string {
        const root = mkdtempSync(join(tmpdir(), 'repair-output-'))
        roots.push(root)
        return root
    }

    it('recognizes application paths', () => {
        expect(isApplicationDir('apps/setup/ui')).toBe(true)
        expect(
            isApplicationDir('products/internal/deployer/apps/setup/ui')
        ).toBe(true)
        expect(isApplicationDir('packages/errors')).toBe(false)
    })

    it('discovers build-script packages and skips non-build and app dirs', () => {
        const root = tempRoot()
        writePackage(root, 'vendor/packages/errors', '@n0safe-labs/errors')
        writePackage(root, 'tooling/types', '@n0safe-labs/types', {
            build: false,
        })
        writePackage(root, 'vendor/apps/ui', '@n0safe-labs/ui-app')
        writePackage(root, 'packages/nested/deep', '@deployer/deep')
        mkdirSync(join(root, 'packages/a/node_modules/x'), {
            recursive: true,
        })
        writePackage(
            root,
            'packages/a/node_modules/x',
            '@deployer/skipped-node-modules'
        )

        const found = discoverBuildPackages(root).map((entry) => entry.name)
        expect(found).toEqual(['@deployer/deep', '@n0safe-labs/errors'])
    })

    it('merges a detached types-only dist, keeps volume esm/cjs, and relinks', () => {
        const root = tempRoot()
        const out = join(root, 'dep-output')
        writePackage(root, 'vendor/packages/type-guards', '@n0safe-labs/type-guards', {
            dist: {
                'types/index.d.ts': 'export type A = 1\n',
            },
        })
        const volumeDist = join(
            out,
            'packages/@n0safe-labs/type-guards/dist'
        )
        mkdirSync(join(volumeDist, 'esm'), { recursive: true })
        writeFileSync(
            join(volumeDist, 'esm/index.mjs'),
            'export const ESM = 1\n'
        )

        const report = repairPublishedOutput(root, out)

        expect(report.merged).toEqual(['@n0safe-labs/type-guards'])
        expect(report.copiedFiles).toBe(1)
        const link = join(root, 'vendor/packages/type-guards/dist')
        expect(lstatSync(link).isSymbolicLink()).toBe(true)
        expect(readlinkSync(link)).toBe(volumeDist)
        expect(
            readFileSync(join(volumeDist, 'types/index.d.ts'), 'utf8')
        ).toContain('export type A = 1')
        expect(
            readFileSync(join(volumeDist, 'esm/index.mjs'), 'utf8')
        ).toContain('ESM')
        expect(
            readdirSync(volumeDist).some((name) =>
                name.includes('.repair-tmp')
            )
        ).toBe(false)
    })

    it('keeps newer-mounted files and overwrites older ones atomically', () => {
        const root = tempRoot()
        const from = join(root, 'from')
        const to = join(root, 'to')
        mkdirSync(from, { recursive: true })
        mkdirSync(to, { recursive: true })
        writeFileSync(join(from, 'older.mjs'), 'SOURCE\n')
        writeFileSync(join(to, 'older.mjs'), 'VOLUME\n')
        const future = new Date(Date.now() + 60_000)
        const past = new Date(Date.now() - 60_000)
        utimesSync(join(from, 'older.mjs'), past, past)
        utimesSync(join(to, 'older.mjs'), future, future)

        writeFileSync(join(from, 'newer.mjs'), 'NEW\n')
        writeFileSync(join(to, 'newer.mjs'), 'OLD\n')
        utimesSync(join(from, 'newer.mjs'), future, future)
        utimesSync(join(to, 'newer.mjs'), past, past)

        const { copiedFiles } = mergeDistInto(from, to)

        expect(copiedFiles).toBe(1)
        expect(readFileSync(join(to, 'older.mjs'), 'utf8')).toContain('VOLUME')
        expect(readFileSync(join(to, 'newer.mjs'), 'utf8')).toContain('NEW')
        expect(
            readdirSync(to).some((name) => name.includes('.repair-tmp'))
        ).toBe(false)
    })

    it('replaces a wrong symlink and creates a missing link', () => {
        const root = tempRoot()
        const out = join(root, 'dep-output')
        writePackage(root, 'packages/a', '@deployer/a')
        writePackage(root, 'packages/b', '@deployer/b')

        const wrongTarget = join(root, 'elsewhere')
        mkdirSync(wrongTarget, { recursive: true })
        symlinkSync(wrongTarget, join(root, 'packages/a/dist'))

        const report = repairPublishedOutput(root, out)

        expect(report.relinked).toEqual(['@deployer/a'])
        expect(report.created).toEqual(['@deployer/b'])
        const aLink = join(root, 'packages/a/dist')
        expect(readlinkSync(aLink)).toBe(
            join(out, 'packages/@deployer/a/dist')
        )
        const bLink = join(root, 'packages/b/dist')
        expect(lstatSync(bLink).isSymbolicLink()).toBe(true)
        expect(existsSync(join(out, 'packages/@deployer/b/dist'))).toBe(true)
    })

    it('throws a clear error when the root does not exist', () => {
        expect(() =>
            repairPublishedOutput(join(tmpdir(), 'does-not-exist-xyz'), '/tmp/out')
        ).toThrow(/repository root does not exist/)
    })
})
