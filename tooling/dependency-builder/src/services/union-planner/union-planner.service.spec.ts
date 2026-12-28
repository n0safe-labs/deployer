import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { UnionPlanner } from './union-planner.service'
import { WorkspaceScanner } from '../workspace-scanner/workspace-scanner.service'

/**
 * The closure rule and its two non-obvious halves, encoded as a test.
 *
 * The rule was derived by measuring `turbo prune` for all four applications in
 * this repository (api 31, setup 29, web 21, doc 8). Both halves below were
 * found by a mismatched run first, so they are exactly the parts a future edit
 * is most likely to break:
 *
 *  - a nested workspace (a package that is itself a workspace AND contains one)
 *    must be discovered, or it silently disappears from every union
 *  - the ROOT manifest's internal devDependencies belong to every union, which
 *    is why `doc` needs `@deployer/env` although nothing it declares depends on it
 */

/** Build a throwaway workspace tree and return its root. */
function makeRepo(manifests: Record<string, Record<string, unknown>>): string {
    const root = mkdtempSync(join(tmpdir(), 'dep-builder-'))

    for (const [dir, manifest] of Object.entries(manifests)) {
        const abs = dir === '.' ? root : join(root, dir)
        mkdirSync(abs, { recursive: true })
        writeFileSync(
            join(abs, 'package.json'),
            JSON.stringify(manifest, null, 2)
        )
    }

    return root
}

function plan(root: string, apps: string[], scanner = new WorkspaceScanner()) {
    return new UnionPlanner(scanner).plan(root, apps)
}

describe('UnionPlanner', () => {
    const roots: string[] = []

    afterEach(() => {
        for (const root of roots.splice(0))
            rmSync(root, { recursive: true, force: true })
    })

    function repo(manifests: Record<string, Record<string, unknown>>): string {
        const root = makeRepo(manifests)
        roots.push(root)
        return root
    }

    it('omits the application itself and the packages it does not use', () => {
        const root = repo({
            '.': {
                name: 'root',
                private: true,
                devDependencies: { '@deployer/tooling': '*' },
            },
            'apps/api': {
                name: 'api',
                dependencies: { '@deployer/shared': '*' },
            },
            'apps/web': {
                name: 'web',
                dependencies: { '@deployer/widget': '*' },
            },
            'packages/shared': { name: '@deployer/shared' },
            'packages/widget': { name: '@deployer/widget' },
            'packages/tooling': { name: '@deployer/tooling' },
        })

        const union = plan(root, ['api']).map((m) => m.name)

        // The application runs its own dev server, so it is not in its closure.
        expect(union).not.toContain('api')
        // A package only `web` needs must not leak in.
        expect(union).not.toContain('@deployer/widget')
        expect(union).toEqual(['@deployer/shared', '@deployer/tooling'])
    })

    it('descends into a package that is itself a workspace', () => {
        const root = repo({
            '.': { name: 'root', private: true },
            'apps/api': {
                name: 'api',
                dependencies: { '@deployer/nested-parent': '*' },
            },
            // A workspace, AND the parent of another workspace. This mirrors
            // `tooling/eslint`, which is a workspace and also contains
            // `plugins/progress`. The nested workspace is declared as a
            // dependency, exactly as the real one is.
            'packages/nested-parent': {
                name: '@deployer/nested-parent',
                dependencies: { '@deployer/nested-child': '*' },
            },
            'packages/nested-parent/plugins/child': {
                name: '@deployer/nested-child',
                dependencies: { '@deployer/deep': '*' },
            },
            'packages/deep': { name: '@deployer/deep' },
        })

        const union = plan(root, ['api']).map((m) => m.name)

        // Reached by descending THROUGH nested-parent rather than stopping at it.
        expect(union).toContain('@deployer/nested-child')
        expect(union).toContain('@deployer/deep')
    })

    it("includes the root manifest's internal devDependencies for every application", () => {
        const root = repo({
            '.': {
                name: 'root',
                private: true,
                devDependencies: { '@deployer/env': '*', typescript: '^5' },
            },
            'apps/doc': {
                name: 'doc',
                dependencies: { '@n0safe-labs/type-guards': '*' },
            },
            'packages/type-guards': { name: '@n0safe-labs/type-guards' },
            'packages/env': { name: '@deployer/env' },
        })

        const union = plan(root, ['doc']).map((m) => m.name)

        // Nothing doc declares depends on @deployer/env; only the root does.
        expect(union).toContain('@deployer/env')
        expect(union).toContain('@n0safe-labs/type-guards')
        // An external root devDependency is not a workspace, so it is excluded.
        expect(union).not.toContain('typescript')
    })

    it('lists a shared package once, naming every application that pulled it in', () => {
        const root = repo({
            '.': { name: 'root', private: true },
            'apps/api': {
                name: 'api',
                dependencies: { '@deployer/shared': '*' },
            },
            'apps/web': {
                name: 'web',
                dependencies: {
                    '@deployer/shared': '*',
                    '@deployer/only-web': '*',
                },
            },
            'packages/shared': { name: '@deployer/shared' },
            'packages/only-web': { name: '@deployer/only-web' },
        })

        const union = plan(root, ['api', 'web'])
        const shared = union.filter((m) => m.name === '@deployer/shared')

        expect(shared).toHaveLength(1)
        expect(shared[0]?.contributors).toEqual(['api', 'web'])
        expect(
            union.find((m) => m.name === '@deployer/only-web')?.contributors
        ).toEqual(['web'])
    })

    it('rejects an application that is not a workspace, and names the known ones', () => {
        const root = repo({
            '.': { name: 'root', private: true },
            'apps/api': { name: 'api' },
        })

        expect(() => plan(root, ['nope'])).toThrow(
            /"nope" is not part of the repository/
        )
    })

    it("includes the tool's own internal dependencies", () => {
        const root = repo({
            '.': { name: 'root', private: true },
            'apps/api': {
                name: 'api',
                dependencies: { '@deployer/shared': '*' },
            },
            'packages/shared': { name: '@deployer/shared' },
            'packages/logger': { name: '@n0safe-labs/logger' },
            'tooling/dependency-builder': {
                name: '@deployer/dependency-builder',
                dependencies: { '@n0safe-labs/logger': '*' },
            },
        })

        const union = plan(root, ['api'])

        // The tool resolves @deployer/* at runtime, so its deps must be built too.
        const logger = union.find((m) => m.name === '@n0safe-labs/logger')
        expect(logger).toBeDefined()
        expect(logger?.contributors).toEqual(['dependency-builder'])
        // It is not itself part of the union: it runs from source.
        expect(union.map((m) => m.name)).not.toContain(
            '@deployer/dependency-builder'
        )
    })

    it('marks a package shared by an application and the tool', () => {
        const root = repo({
            '.': { name: 'root', private: true },
            'apps/api': {
                name: 'api',
                dependencies: { '@n0safe-labs/logger': '*' },
            },
            'packages/logger': { name: '@n0safe-labs/logger' },
            'tooling/dependency-builder': {
                name: '@deployer/dependency-builder',
                dependencies: { '@n0safe-labs/logger': '*' },
            },
        })

        const union = plan(root, ['api'])
        const logger = union.filter((m) => m.name === '@n0safe-labs/logger')

        expect(logger).toHaveLength(1)
        expect(logger[0]?.contributors).toEqual(['api', 'dependency-builder'])
    })

    it('logs only the union summary at info and per-member contributors at debug', () => {
        const root = repo({
            '.': { name: 'root', private: true },
            'apps/api': {
                name: 'api',
                dependencies: { '@deployer/shared': '*' },
            },
            'apps/web': {
                name: 'web',
                dependencies: { '@deployer/shared': '*' },
            },
            'packages/shared': { name: '@deployer/shared' },
        })
        const info: string[] = []
        const debug: string[] = []
        const planner = new UnionPlanner(new WorkspaceScanner())
        ;(
            planner as unknown as {
                logger: {
                    info: (message: string) => void
                    debug: (message: string) => void
                }
            }
        ).logger = {
            info: (message) => {
                info.push(message)
            },
            debug: (message) => {
                debug.push(message)
            },
        }

        const union = planner.plan(root, ['api', 'web'])

        expect(union.map((member) => member.name)).toContain(
            '@deployer/shared'
        )
        expect(info).toHaveLength(1)
        expect(info[0]).toContain('Union of')
        expect(info.some((message) => message.includes('<-'))).toBe(false)
        expect(
            debug.some(
                (message) =>
                    message.includes('@deployer/shared') &&
                    message.includes('<- api, web')
            )
        ).toBe(true)
    })
})
