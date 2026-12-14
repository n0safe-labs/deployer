import {
    existsSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    realpathSync,
    rmSync,
    utimesSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

const REPO_ROOT = join(__dirname, '..', '..', '..', '..', '..')

/**
 * The cache-key environment must agree between the image build and the runtime.
 *
 * ── WHY THIS IS A TEST AND NOT A COMMENT ────────────────────────────────────
 * `turbo.json` lists `NODE_ENV` and `LOG_LEVEL` in `globalEnv`, so BOTH feed
 * every task's cache key. The Dockerfile builds the cache and the compose
 * service runs the build that should REUSE it — and when the two disagreed by
 * these variables, every lookup missed, permanently and silently:
 *
 *   @n0safe-labs/type-guards:build: cache miss, executing 8e8ad2152680e352   (image)
 *   @n0safe-labs/type-guards:build: cache miss, executing 03d9cabe0b8c28c4   (runtime)
 *
 * Nothing reported that as wrong: the build still succeeded, just without the
 * cache it was built to provide. A silent regression needs an assertion.
 */
describe('cache-key environment', () => {
    /** Variables that are both in `globalEnv` and set for the build. */
    const SHARED = ['NODE_ENV', 'LOG_LEVEL'] as const

    function readEnvOf(relativePath: string): Map<string, string> {
        const found = new Map<string, string>()
        for (const line of readFileSync(
            join(REPO_ROOT, relativePath),
            'utf8'
        ).split('\n')) {
            // Skip comments: a doc line mentioning the variable is not a
            // declaration, and matching one produced a value with a stray
            // character during development of this very test.
            const code = line.split('#')[0] ?? ''
            for (const name of SHARED) {
                // Dockerfile `ENV K=V` and compose `K: V`, anchored at the start
                // of the line so an inline mention cannot match.
                const match = code.match(
                    new RegExp(
                        `^\\s*(?:ENV\\s+)?${name}[:=\\s]+["']?([^"'\\s]+)`
                    )
                )
                if (match?.[1] !== undefined) found.set(name, match[1])
            }
        }
        return found
    }

    it('is set identically in the builder image and the compose service', () => {
        const image = readEnvOf('infra/docker/builder/app/Dockerfile.app.dev')
        const service = readEnvOf(
            'infra/docker/compose/common/dependency-builder/docker-compose.config.dev.yml'
        )

        for (const name of SHARED) {
            expect(
                image.get(name),
                `${name} is missing from the builder image; the runtime cache will never hit`
            ).toBeDefined()
            expect(
                image.get(name),
                `${name} differs between the image and the compose service, so ` +
                    'every task hash differs and the baked cache is dead weight'
            ).toBe(service.get(name))
        }
    })
})

/**
 * The bake must be keyed to the graph the runtime resolves, and to the same
 * global inputs — otherwise the cache in the image is unreachable and the first
 * `turbo watch` pass after `initial_sync` recompiles every package.
 *
 * Both failures are silent: the build succeeds, just without the cache it was
 * built to provide. Hence assertions on the files, in the same spirit as the
 * `cache-key environment` block above.
 */
describe('bake graph parity', () => {
    const DOCKERFILE = 'infra/docker/builder/app/Dockerfile.app.dev'
    const SERVICE =
        'infra/docker/compose/common/dependency-builder/docker-compose.config.dev.yml'

    it('strips the applications before the image bake', () => {
        const lines = readFileSync(join(REPO_ROOT, DOCKERFILE), 'utf8').split(
            '\n'
        )
        const strip = lines.findIndex((line) =>
            line.includes('src/strip-applications.ts /app')
        )
        const bake = lines.findIndex((line) =>
            line.includes('bun x turbo run build')
        )

        expect(
            strip,
            'the image no longer strips apps/** before baking, so its cache is keyed to a different graph than `turbo watch`'
        ).toBeGreaterThan(-1)
        expect(
            bake,
            'no bake found; this assertion is meaningless without it'
        ).toBeGreaterThan(strip)
    })

    it('does not sync the host .env into the builder, which would change the global hash', () => {
        const text = readFileSync(join(REPO_ROOT, SERVICE), 'utf8')

        expect(
            text,
            '`turbo.json` hashes `**/.env`, so syncing the host secret files in misses every baked entry'
        ).toMatch(/^\s*- "?\*\*\/\.env\*"?\s*$/m)

        // ── WHY THIS IS A STRUCTURAL CHECK, NOT A LITERAL `- /package.json` ──
        // The requirement is "the host root manifest must never be synced back
        // over the stripped one", and the guarantee is that NO sync rule targets
        // `/app` from the repo root. An earlier version of this assertion looked
        // for a specific ignore entry (`- /package.json`) that the config no
        // longer needs, because the syncs were narrowed to `packages`, `tooling`
        // and `infra` — so it failed against a config that is in fact correct.
        //
        // Checking the RULE TARGETS is what the guarantee actually rests on, and
        // it keeps holding if the ignore lists change again.
        const syncBlocks = text
            .split(/^\s*- action: sync\s*$/m)
            .slice(1)
            // A block ends at the next `- action:`, so each chunk is one rule.
            .map((block) => block.split(/^\s*- action: /m)[0] ?? '')
        expect(syncBlocks.length, 'no sync rules found').toBeGreaterThan(0)

        const rootSyncs = syncBlocks.filter((block) =>
            /^\s*target:\s*\/app\s*$/m.test(block)
        )
        expect(
            rootSyncs,
            'a sync rule targets /app from the repo root, which would restore the ' +
                'unstripped package.json and re-add apps/** to the graph, missing every baked entry'
        ).toEqual([])
    })

    it('mirrors the .dockerignore exclusions Turbo hashes, or every package misses', () => {
        const compose = readFileSync(join(REPO_ROOT, SERVICE), 'utf8')
        const dockerignore = readFileSync(
            join(REPO_ROOT, '.dockerignore'),
            'utf8'
        )

        // `$TURBO_DEFAULT$` hashes every file in a workspace. A path the image
        // EXCLUDES but the sync BRINGS IN is a path that changes the hash of
        // every package containing one — measured as a cache miss per package
        // on the first run.
        const pairs = [
            ['**/__tests__', '**/__tests__/'],
            ['vitest.config.*', '**/vitest.config.*'],
            ['README.md', '**/README.md'],
            ['docs', '**/docs/'],
        ] as const

        for (const [imagePattern, syncPattern] of pairs) {
            expect(
                dockerignore,
                `${imagePattern} is no longer excluded from the image; the sync ignore list is now wrong`
            ).toContain(imagePattern)
            expect(
                compose,
                `${syncPattern} must be ignored by the sync, or packages holding one miss the baked cache`
            ).toContain(`- "${syncPattern}"`)
        }
    })

    it("keeps build output OUT of every build task's inputs", () => {
        // ── THE DEFECT THIS PINS ────────────────────────────────────────────
        // `$TURBO_DEFAULT$` hashes EVERY file in a workspace when the repo has no
        // `.git` — which is the case in the builder image. Without an exclusion,
        // a task's own `dist/**` is therefore an INPUT to that task, and its hash
        // changes whenever the output differs from the last run.
        //
        // Measured in a container, same sources, wiping `dist/` between two
        // `--dry=json` runs:
        //
        //   before:  25 of 54 task hashes identical, 29 CHANGED
        //   after :  54 of 54 identical, 0 changed
        //
        // and as cache hits, populate-then-wipe-dist:
        //
        //   before:  0 cached, then 23 cached of 52
        //   after :  0 cached, then 52 cached of 52
        //
        // It also made the image bake unreachable: the bake has no `dist` at that
        // moment, the runtime rebuild does, so the two could never share a key
        // (overlap 0 of 52, now 52 of 54 — the 2 misses are `config-tailwind` and
        // `config-typescript`, which have no `build` script at all).
        const turbo = JSON.parse(
            readFileSync(join(REPO_ROOT, 'turbo.json'), 'utf8')
        ) as { tasks: Record<string, { inputs?: string[] }> }

        // Every task that writes `dist/**` and declares `$TURBO_DEFAULT$`.
        const DIST_WRITING = ['build', 'build:types', 'compile'] as const

        for (const task of DIST_WRITING) {
            const inputs = turbo.tasks[task]?.inputs
            expect(inputs, `task "${task}" declares no inputs`).toBeDefined()
            expect(
                inputs,
                `task "${task}" must declare $TURBO_DEFAULT$ for this assertion to mean anything`
            ).toContain('$TURBO_DEFAULT$')
            expect(
                inputs,
                `task "${task}" hashes its own dist/ output. Without this exclusion ` +
                    'the hash changes whenever the output differs, so the cache never ' +
                    'hits and the image bake is unreachable'
            ).toContain('!**/dist/**')
        }
    })
})

import { TurboRunner } from './turbo-runner.service'

import type { UnionMember } from '../../core/schemas'

/**
 * The two failures that made the dev stack unusable, encoded so they cannot come
 * back. Both were diagnosed from a running stack, and both are load-bearing.
 */

/** Build a throwaway repository tree with the given packages. */
function makeRepo(
    packages: Record<string, { name: string; build?: boolean }>
): string {
    const root = mkdtempSync(join(tmpdir(), 'turbo-runner-'))

    writeFileSync(
        join(root, 'package.json'),
        JSON.stringify(
            {
                name: 'root',
                private: true,
                packageManager: 'bun@1.4.2',
                workspaces: {
                    packages: ['apps/**', 'packages/**', 'tooling/**'],
                },
            },
            null,
            4
        )
    )

    for (const [dir, spec] of Object.entries(packages)) {
        const abs = join(root, dir)
        mkdirSync(abs, { recursive: true })
        writeFileSync(
            join(abs, 'package.json'),
            JSON.stringify({
                name: spec.name,
                version: '1.0.0',
                ...(spec.build === false
                    ? {}
                    : { scripts: { build: 'echo built' } }),
            })
        )
        if (spec.build !== false) {
            mkdirSync(join(abs, 'dist'), { recursive: true })
            writeFileSync(
                join(abs, 'dist', 'index.mjs'),
                'export const x = 1\n'
            )
        }
    }

    return root
}

function member(
    name: string,
    dir: string,
    contributors = ['api']
): UnionMember {
    return { name, dir, contributors }
}

describe('TurboRunner', () => {
    const roots: string[] = []

    afterEach(() => {
        for (const root of roots.splice(0))
            rmSync(root, { recursive: true, force: true })
    })

    function repo(
        packages: Record<string, { name: string; build?: boolean }>
    ): string {
        const root = makeRepo(packages)
        roots.push(root)
        return root
    }

    /** Reach the private graph-guard without casting the runner to `any`. */
    function excludeApps(runner: TurboRunner, root: string): void {
        ;(
            runner as unknown as {
                excludeApplicationsFromGraph(r: string): void
            }
        ).excludeApplicationsFromGraph(root)
    }

    describe('excludeApplicationsFromGraph', () => {
        it('removes the app globs and keeps the package and tool globs', () => {
            const root = repo({})
            const runner = new TurboRunner()

            excludeApps(runner, root)

            const manifest = JSON.parse(
                readFileSync(join(root, 'package.json'), 'utf8')
            ) as {
                workspaces: { packages: string[] }
            }

            // Apps must be gone: Turbo rebuilds whoever depends on a changed
            // package, and the applications depend on everything.
            expect(
                manifest.workspaces.packages.some((w) => w.startsWith('apps'))
            ).toBe(false)
            // Packages and tooling must stay: the union is built from them.
            expect(manifest.workspaces.packages).toContain('packages/**')
            expect(manifest.workspaces.packages).toContain('tooling/**')
        })

        it('is idempotent, so buildOnce and watch can each call it', () => {
            const root = repo({})
            const runner = new TurboRunner()

            excludeApps(runner, root)
            const once = readFileSync(join(root, 'package.json'), 'utf8')

            excludeApps(runner, root)
            expect(readFileSync(join(root, 'package.json'), 'utf8')).toBe(once)
        })

        it('leaves a manifest without apps untouched', () => {
            const root = repo({})
            const manifestPath = join(root, 'package.json')
            const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
                workspaces: { packages: string[] }
            }
            manifest.workspaces.packages = ['packages/**']
            writeFileSync(manifestPath, JSON.stringify(manifest, null, 4))

            const runner = new TurboRunner()
            excludeApps(runner, root)

            expect(
                (
                    JSON.parse(readFileSync(manifestPath, 'utf8')) as {
                        workspaces: { packages: string[] }
                    }
                ).workspaces.packages
            ).toEqual(['packages/**'])
        })

        it('survives an unreadable manifest instead of throwing', () => {
            const root = repo({})
            writeFileSync(join(root, 'package.json'), '{ not json')

            const runner = new TurboRunner()
            expect(() => excludeApps(runner, root)).not.toThrow()
        })
    })

    describe('linkOutputs publishes a resolvable tree', () => {
        it('puts package.json next to the published dist, so its exports map applies', () => {
            const root = repo({
                'packages/infrastructure/logger': {
                    name: '@n0safe-labs/logger',
                },
            })
            const out = join(root, 'out')
            const runner = new TurboRunner()

            runner.linkOutputs(
                root,
                [
                    member(
                        '@n0safe-labs/logger',
                        'packages/infrastructure/logger'
                    ),
                ],
                out
            )

            // Without the manifest the published .mjs resolves nothing: the
            // exports map that maps subpaths onto files lives in this file.
            expect(
                existsSync(
                    join(out, 'packages/@n0safe-labs/logger/package.json')
                )
            ).toBe(true)
            // The package's own dist is now a link into the volume. The volume
            // target starts empty — Turbo fills it — so assert the link, not
            // its contents.
            const published = join(out, 'packages/@n0safe-labs/logger/dist')
            expect(existsSync(published)).toBe(true)
            expect(lstatSync(published).isDirectory()).toBe(true)
        })

        it('links the package tree into the volume so bare imports resolve', () => {
            const root = repo({
                'packages/infrastructure/logger': {
                    name: '@n0safe-labs/logger',
                },
            })
            mkdirSync(
                join(root, 'packages/infrastructure/logger/node_modules'),
                {
                    recursive: true,
                }
            )
            const out = join(root, 'out')
            const runner = new TurboRunner()

            runner.linkOutputs(
                root,
                [
                    member(
                        '@n0safe-labs/logger',
                        'packages/infrastructure/logger'
                    ),
                ],
                out
            )

            // A published file importing `rxjs` walks UP from its own directory;
            // this link is what makes that walk find the package's own tree.
            const linked = join(
                out,
                'packages/@n0safe-labs/logger/node_modules'
            )
            expect(existsSync(linked)).toBe(true)
            expect(
                readFileSync(
                    join(root, 'packages/infrastructure/logger/package.json'),
                    'utf8'
                )
            ).toContain('@n0safe-labs/logger')
        })

        it('skips packages with no build script, matching what it links', () => {
            const root = repo({
                'tooling/typescript': {
                    name: '@n0safe-labs/config-typescript',
                    build: false,
                },
            })
            const out = join(root, 'out')
            const runner = new TurboRunner()

            runner.linkOutputs(
                root,
                [
                    member(
                        '@n0safe-labs/config-typescript',
                        'tooling/typescript'
                    ),
                ],
                out
            )

            expect(
                existsSync(
                    join(out, 'packages/@n0safe-labs/config-typescript/dist')
                )
            ).toBe(false)
        })

        it('keeps dist a symlink into the volume across runs', () => {
            const root = repo({
                'packages/infrastructure/logger': {
                    name: '@n0safe-labs/logger',
                },
            })
            const out = join(root, 'out')
            const runner = new TurboRunner()
            const union = [
                member('@n0safe-labs/logger', 'packages/infrastructure/logger'),
            ]
            const link = join(root, 'packages/infrastructure/logger/dist')

            runner.linkOutputs(root, union, out)
            expect(lstatSync(link).isSymbolicLink()).toBe(true)

            runner.linkOutputs(root, union, out)

            // A real directory here is the failure mode: it detaches the package
            // from the volume and every later write lands in the repo instead.
            expect(lstatSync(link).isSymbolicLink()).toBe(true)
            expect(realpathSync(link)).toBe(
                realpathSync(join(out, 'packages/@n0safe-labs/logger/dist'))
            )
        })
    })

    describe('adopting the image-built output', () => {
        it('copies a real dist into the volume instead of discarding it', () => {
            const root = repo({
                'packages/infrastructure/logger': {
                    name: '@n0safe-labs/logger',
                },
            })
            const out = join(root, 'out')
            const runner = new TurboRunner()

            // The fixture writes a real `dist/index.mjs`, which is exactly the
            // state the Dockerfile leaves behind. Deleting it would throw away a
            // finished build and force the operator's first run to redo it.
            runner.linkOutputs(
                root,
                [
                    member(
                        '@n0safe-labs/logger',
                        'packages/infrastructure/logger'
                    ),
                ],
                out
            )

            expect(
                readFileSync(
                    join(out, 'packages/@n0safe-labs/logger/dist/index.mjs'),
                    'utf8'
                )
            ).toContain('export const x = 1')
        })

        it('reports COMPLETE when the image built every package', () => {
            const root = repo({
                'packages/a': { name: '@deployer/a' },
                'packages/b': { name: '@deployer/b' },
            })
            const runner = new TurboRunner()

            const published = runner.linkOutputs(
                root,
                [
                    member('@deployer/a', 'packages/a'),
                    member('@deployer/b', 'packages/b'),
                ],
                join(root, 'out')
            )

            // This is what lets the command skip its build entirely on a first run.
            expect(published).toBe(true)
        })

        it('reports INCOMPLETE when a package has not been built', () => {
            // The fixture omits `dist/` for a package with a build script only
            // when told to; shaping that here means removing it after creation.
            const root = repo({ 'packages/a': { name: '@deployer/a' } })
            rmSync(join(root, 'packages/a/dist'), {
                recursive: true,
                force: true,
            })
            const runner = new TurboRunner()

            const published = runner.linkOutputs(
                root,
                [member('@deployer/a', 'packages/a')],
                join(root, 'out')
            )

            // Something is missing, so the caller must still build.
            expect(published).toBe(false)
        })

        it('does NOT overwrite artifacts a previous run already published', () => {
            const root = repo({
                'packages/a': { name: '@deployer/a' },
            })
            const out = join(root, 'out')
            const runner = new TurboRunner()
            const union = [member('@deployer/a', 'packages/a')]

            // A previous run published a newer artifact into the surviving volume.
            mkdirSync(join(out, 'packages/@deployer/a/dist'), {
                recursive: true,
            })
            writeFileSync(
                join(out, 'packages/@deployer/a/dist/index.mjs'),
                'export const NEWER = 1\n'
            )

            runner.linkOutputs(root, union, out)

            // The volume outlives the container, so its content must win over the
            // older image output — otherwise a restart would silently roll back.
            expect(
                readFileSync(
                    join(out, 'packages/@deployer/a/dist/index.mjs'),
                    'utf8'
                )
            ).toContain('NEWER')
        })
    })

    /**
     * A Turbo cache hit restores `outputs` by replacing a symlinked `dist/`
     * with a real directory, detaching the package from the volume. Measured on
     * the dev stack: 40 of 40 packages were detached and the volume stopped
     * changing while builds kept succeeding. These are the repairs.
     */
    describe('relinkOutputs', () => {
        it('re-publishes a real dist and restores the symlink', () => {
            const root = repo({
                'packages/a': { name: '@deployer/a' },
            })
            const out = join(root, 'out')
            const runner = new TurboRunner()
            const union = [member('@deployer/a', 'packages/a')]
            const link = join(root, 'packages/a/dist')

            runner.linkOutputs(root, union, out)

            // Replay the detach: the link is gone and a build wrote a fresh tree.
            rmSync(link, { recursive: true, force: true })
            mkdirSync(join(link, 'esm'), { recursive: true })
            const built = join(link, 'esm', 'index.mjs')
            writeFileSync(built, 'export const NEWER = 1\n')
            // The adopted copy in the volume was written after the fixture; make
            // the detached build unambiguously newer, as a real rebuild is.
            const newer = new Date(Date.now() + 60_000)
            utimesSync(built, newer, newer)
            // And let the directory look settled, as a finished build does —
            // the reconciliation skips one that may still be mid-write.
            const settled = new Date(Date.now() - 5_000)
            utimesSync(link, settled, settled)

            const report = runner.relinkOutputs(root, union, out)

            expect(report.relinked).toEqual(['@deployer/a'])
            expect(lstatSync(link).isSymbolicLink()).toBe(true)
            expect(
                readFileSync(
                    join(out, 'packages/@deployer/a/dist/esm/index.mjs'),
                    'utf8'
                )
            ).toContain('NEWER')
        })

        it('leaves a correct link alone', () => {
            const root = repo({
                'packages/a': { name: '@deployer/a' },
            })
            const out = join(root, 'out')
            const runner = new TurboRunner()
            const union = [member('@deployer/a', 'packages/a')]

            runner.linkOutputs(root, union, out)
            const report = runner.relinkOutputs(root, union, out)

            expect(report.relinked).toEqual([])
            expect(report.unchanged).toBe(1)
        })

        it('creates the link when dist is missing', () => {
            const root = repo({
                'packages/a': { name: '@deployer/a' },
            })
            rmSync(join(root, 'packages/a/dist'), {
                recursive: true,
                force: true,
            })
            const out = join(root, 'out')
            const runner = new TurboRunner()

            const report = runner.relinkOutputs(
                root,
                [member('@deployer/a', 'packages/a')],
                out
            )

            expect(report.created).toEqual(['@deployer/a'])
            expect(
                lstatSync(join(root, 'packages/a/dist')).isSymbolicLink()
            ).toBe(true)
        })

        it('refreshes a manifest that changed after the link was created', () => {
            const root = repo({
                'packages/a': { name: '@deployer/a' },
            })
            const out = join(root, 'out')
            const runner = new TurboRunner()
            const union = [member('@deployer/a', 'packages/a')]

            runner.linkOutputs(root, union, out)
            writeFileSync(
                join(root, 'packages/a/package.json'),
                JSON.stringify({
                    name: '@deployer/a',
                    version: '2.0.0',
                    scripts: { build: 'echo built' },
                })
            )

            runner.relinkOutputs(root, union, out)

            // The exports map lives in this copy, so a build that adds a subpath
            // must not leave the volume advertising the old one.
            expect(
                readFileSync(
                    join(out, 'packages/@deployer/a/package.json'),
                    'utf8'
                )
            ).toContain('2.0.0')
        })
    })

    describe('assertFreshness', () => {
        it('names a package whose sources are newer than the volume', () => {
            const root = repo({
                'packages/a': { name: '@deployer/a' },
            })
            const out = join(root, 'out')
            const runner = new TurboRunner()
            const union = [member('@deployer/a', 'packages/a')]

            mkdirSync(join(root, 'packages/a/src'), { recursive: true })
            const source = join(root, 'packages/a/src/index.ts')
            writeFileSync(source, 'export const a = 1\n')

            runner.linkOutputs(root, union, out)

            const newer = new Date(Date.now() + 60_000)
            utimesSync(source, newer, newer)

            const stale = runner.assertFreshness(root, union, out)

            expect(stale.map((entry) => entry.name)).toEqual(['@deployer/a'])
        })

        it('reports nothing when the published output is current', () => {
            const root = repo({
                'packages/a': { name: '@deployer/a' },
            })
            const out = join(root, 'out')
            const runner = new TurboRunner()
            const union = [member('@deployer/a', 'packages/a')]

            mkdirSync(join(root, 'packages/a/src'), { recursive: true })
            const source = join(root, 'packages/a/src/index.ts')
            writeFileSync(source, 'export const a = 1\n')

            runner.linkOutputs(root, union, out)

            const future = new Date(Date.now() + 120_000)
            utimesSync(
                join(out, 'packages/@deployer/a/dist/index.mjs'),
                future,
                future
            )

            expect(runner.assertFreshness(root, union, out)).toEqual([])
        })
    })
})
