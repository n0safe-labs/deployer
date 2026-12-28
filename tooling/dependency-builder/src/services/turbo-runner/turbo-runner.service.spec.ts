import {
    existsSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    readlinkSync,
    realpathSync,
    rmSync,
    utimesSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { BuildFailedError } from '../../core/errors'

import {
    BUILD_MARKER,
    TurboOutputCollector,
    TurboRunner,
    isApplicationWorkspaceDir,
} from './turbo-runner.service'

import type { TurboLogSink } from './turbo-runner.service'
import type { UnionMember } from '../../core/schemas'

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

describe('runtime parity with the image bake and compose health gate', () => {
    const DOCKERFILES = [
        'infra/docker/builder/app/Dockerfile.app.dev',
        'infra/docker/builder/Dockerfile.base',
    ] as const
    const SERVICE =
        'infra/docker/compose/common/dependency-builder/docker-compose.config.dev.yml'

    it('uses the same Turbo filters as the bake, including pkg-build exclusion', () => {
        const flags = (
            new TurboRunner() as unknown as { scopeFlags(): string[] }
        ).scopeFlags()

        expect(flags).toEqual([
            '--filter=!./apps/**',
            '--filter=!@n0safe-labs/pkg-build',
        ])

        for (const file of DOCKERFILES) {
            const lines = readFileSync(join(REPO_ROOT, file), 'utf8').split('\n')
            const bake = lines.find((line) => line.includes('turbo run build'))
            expect(bake, `no bake command in ${file}`).toBeDefined()
            for (const flag of flags) {
                const pattern = flag.slice('--filter='.length)
                expect(
                    bake,
                    `${file} bake filters differ from TurboRunner.scopeFlags(), so the baked cache cannot be reused`
                ).toContain(`--filter='${pattern}'`)
            }
        }
    })

    it('gates health on the build marker and bounds restarts', () => {
        const text = readFileSync(join(REPO_ROOT, SERVICE), 'utf8')

        expect(text).toContain(
            `test -f /app/dep-output/${BUILD_MARKER}`
        )
        expect(text).toMatch(/^\s*restart:\s*on-failure:5\s*$/m)
    })

    it('runs the startup output repair before main', () => {
        const text = readFileSync(join(REPO_ROOT, SERVICE), 'utf8')
        const repair = text.indexOf('src/repair-published-output.ts')
        const main = text.indexOf('src/main.ts')

        expect(repair).toBeGreaterThan(-1)
        expect(main).toBeGreaterThan(repair)
    })
})

/**
 * The two failures that made the dev stack unusable, encoded so they cannot come
 * back. Both were diagnosed from a running stack, and both are load-bearing.
 */

/** Build a throwaway repository tree with the given packages. */
function makeRepo(
    packages: Record<string, { name: string; build?: boolean; dist?: boolean }>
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
        if (spec.build !== false && spec.dist !== false) {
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
        packages: Record<
            string,
            { name: string; build?: boolean; dist?: boolean }
        >
    ): string {
        const root = makeRepo(packages)
        roots.push(root)
        return root
    }

    /** Replace the private `run` with a deterministic stub. */
    function stubRun(
        runner: TurboRunner,
        run: (
            cwd: string,
            args: readonly string[]
        ) => Promise<{
            exitCode: number
            outputTail: string
            failedTask?: string
        }>
    ): void {
        ;(
            runner as unknown as {
                run: typeof run
            }
        ).run = run
    }

    /** Replace private relinkOutputs when testing error precedence. */
    function stubRelink(
        runner: TurboRunner,
        relink: (...args: unknown[]) => unknown
    ): void {
        ;(
            runner as unknown as {
                relinkOutputs: typeof relink
            }
        ).relinkOutputs = relink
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

        it('skips application workspaces under apps/** and products/*/*/apps/**', () => {
            const root = repo({
                'packages/a': { name: '@deployer/a' },
                'apps/setup/ui': {
                    name: '@deployer/setup-ui',
                    dist: false,
                },
                'products/internal/deployer/apps/foo': {
                    name: '@deployer/foo',
                    dist: false,
                },
            })
            const out = join(root, 'out')
            const runner = new TurboRunner()
            const union = [
                member('@deployer/a', 'packages/a'),
                member('@deployer/setup-ui', 'apps/setup/ui'),
                member(
                    '@deployer/foo',
                    'products/internal/deployer/apps/foo'
                ),
            ]

            const published = runner.linkOutputs(root, union, out)

            // App workspaces are not in Turbo's build graph, so their target
            // can never fill; they must not make the volume look incomplete.
            expect(published).toBe(true)
            expect(
                existsSync(join(out, 'packages/@deployer/setup-ui/dist'))
            ).toBe(false)
            expect(existsSync(join(out, 'packages/@deployer/foo/dist'))).toBe(
                false
            )
            expect(runner.verifyPublished(root, union, out)).toEqual([])

            // Also skipped by freshness checks and relinking.
            mkdirSync(join(root, 'apps/setup/ui/src'), { recursive: true })
            const future = new Date(Date.now() + 60_000)
            const source = join(root, 'apps/setup/ui/src/x.ts')
            writeFileSync(source, 'export const x = 1\n')
            utimesSync(source, future, future)
            expect(runner.assertFreshness(root, union, out)).toEqual([])
            const report = runner.relinkOutputs(root, union, out, 0)
            expect(report.created).toEqual([])
            expect(existsSync(join(root, 'apps/setup/ui/dist'))).toBe(false)
        })

        it('recognizes application workspace paths regardless of separators', () => {
            expect(isApplicationWorkspaceDir('apps/setup/ui')).toBe(true)
            expect(isApplicationWorkspaceDir('./apps\\setup\\ui')).toBe(true)
            expect(
                isApplicationWorkspaceDir(
                    'products/internal/deployer/apps/setup/ui'
                )
            ).toBe(true)
            expect(isApplicationWorkspaceDir('packages/apps/ui')).toBe(false)
            expect(isApplicationWorkspaceDir('apps-api/x')).toBe(false)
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

        it('merges a detached types-only dist and keeps volume esm/cjs intact', () => {
            const root = repo({
                'packages/a': { name: '@deployer/a' },
            })
            const out = join(root, 'out')
            const runner = new TurboRunner()
            const union = [member('@deployer/a', 'packages/a')]
            const link = join(root, 'packages/a/dist')
            const volumeDist = join(out, 'packages/@deployer/a/dist')

            runner.linkOutputs(root, union, out)
            mkdirSync(join(volumeDist, 'esm'), { recursive: true })
            mkdirSync(join(volumeDist, 'cjs'), { recursive: true })
            writeFileSync(
                join(volumeDist, 'esm/index.mjs'),
                'export const ESM = 1\n'
            )
            writeFileSync(
                join(volumeDist, 'cjs/index.js'),
                'exports.CJS = 1\n'
            )

            // Cache replay: dist/ becomes a real dir holding ONLY types.
            rmSync(link, { recursive: true, force: true })
            mkdirSync(join(link, 'types'), { recursive: true })
            const typesFile = join(link, 'types/index.d.ts')
            writeFileSync(typesFile, 'export type A = 1\n')
            const newer = new Date(Date.now() + 60_000)
            utimesSync(typesFile, newer, newer)

            const report = runner.relinkOutputs(root, union, out, 0)

            expect(report.relinked).toEqual(['@deployer/a'])
            expect(lstatSync(link).isSymbolicLink()).toBe(true)
            expect(readlinkSync(link)).toBe(volumeDist)
            expect(
                readFileSync(join(volumeDist, 'types/index.d.ts'), 'utf8')
            ).toContain('export type A = 1')
            expect(
                readFileSync(join(volumeDist, 'esm/index.mjs'), 'utf8')
            ).toContain('ESM')
            expect(
                readFileSync(join(volumeDist, 'cjs/index.js'), 'utf8')
            ).toContain('CJS')
            expect(
                readdirSync(join(root, 'packages/a')).some((name) =>
                    name.includes('.relink-')
                )
            ).toBe(false)
        })

        it('uses newer-file-wins on conflict and leaves no temporary files', () => {
            const root = repo({
                'packages/a': { name: '@deployer/a' },
            })
            const out = join(root, 'out')
            const runner = new TurboRunner()
            const union = [member('@deployer/a', 'packages/a')]
            const link = join(root, 'packages/a/dist')
            const volumeDist = join(out, 'packages/@deployer/a/dist')

            runner.linkOutputs(root, union, out)
            const newer = new Date(Date.now() + 60_000)
            const older = new Date(Date.now() - 60_000)

            // Volume copy is newer -> it must win over the older detached build.
            mkdirSync(join(volumeDist, 'esm'), { recursive: true })
            writeFileSync(
                join(volumeDist, 'esm/index.mjs'),
                'export const VOLUME_NEWER = 1\n'
            )
            utimesSync(join(volumeDist, 'esm/index.mjs'), newer, newer)

            rmSync(link, { recursive: true, force: true })
            mkdirSync(join(link, 'esm'), { recursive: true })
            writeFileSync(
                join(link, 'esm/index.mjs'),
                'export const STALE_DETACHED = 1\n'
            )
            utimesSync(join(link, 'esm/index.mjs'), older, older)
            // A file only the detached build has is still added.
            writeFileSync(join(link, 'new.mjs'), 'export const NEW = 1\n')
            utimesSync(join(link, 'new.mjs'), newer, newer)

            runner.relinkOutputs(root, union, out, 0)

            expect(
                readFileSync(join(volumeDist, 'esm/index.mjs'), 'utf8')
            ).toContain('VOLUME_NEWER')
            expect(
                readFileSync(join(volumeDist, 'new.mjs'), 'utf8')
            ).toContain('NEW')
            expect(
                readdirSync(volumeDist).some(
                    (name) =>
                        name.includes('.relink-tmp') ||
                        name.includes('.relink-old')
                )
            ).toBe(false)
            expect(lstatSync(link).isSymbolicLink()).toBe(true)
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

    describe('verifyPublished', () => {
        it('passes for a seeded image-built volume after adoption', () => {
            const root = repo({
                'packages/a': { name: '@deployer/a' },
                'packages/b': { name: '@deployer/b' },
            })
            const out = join(root, 'out')
            const runner = new TurboRunner()
            const union = [
                member('@deployer/a', 'packages/a'),
                member('@deployer/b', 'packages/b'),
            ]

            expect(runner.linkOutputs(root, union, out)).toBe(true)
            expect(runner.verifyPublished(root, union, out)).toEqual([])
        })

        it('reports empty/missing targets and detached symlinks', () => {
            const root = repo({
                'packages/a': { name: '@deployer/a' },
                'packages/b': { name: '@deployer/b' },
            })
            const out = join(root, 'out')
            const runner = new TurboRunner()
            const union = [
                member('@deployer/a', 'packages/a'),
                member('@deployer/b', 'packages/b'),
            ]
            runner.linkOutputs(root, union, out)

            // Empty target for a.
            rmSync(join(out, 'packages/@deployer/a/dist/index.mjs'))
            // Detached real dir for b.
            const bLink = join(root, 'packages/b/dist')
            rmSync(bLink, { recursive: true, force: true })
            mkdirSync(join(bLink, 'types'), { recursive: true })
            writeFileSync(join(bLink, 'types/index.d.ts'), 'export {}\n')

            expect(runner.verifyPublished(root, union, out)).toEqual([
                '@deployer/a',
                '@deployer/b',
            ])
        })
    })

    describe('buildOnce and watch relink safety', () => {
        it('relinks on a failed build and carries task + output tail into BuildFailedError', async () => {
            const root = repo({
                'packages/a': { name: '@deployer/a' },
            })
            const out = join(root, 'out')
            const cacheDir = join(root, 'cache')
            const runner = new TurboRunner()
            const union = [member('@deployer/a', 'packages/a')]
            const link = join(root, 'packages/a/dist')
            const volumeDist = join(out, 'packages/@deployer/a/dist')

            runner.linkOutputs(root, union, out)
            mkdirSync(join(volumeDist, 'esm'), { recursive: true })
            writeFileSync(
                join(volumeDist, 'esm/index.mjs'),
                'export const ESM = 1\n'
            )

            stubRun(runner, async () => {
                // A replay detaches the link before the build exits non-zero.
                rmSync(link, { recursive: true, force: true })
                mkdirSync(join(link, 'types'), { recursive: true })
                writeFileSync(
                    join(link, 'types/index.d.ts'),
                    'export type A = 1\n'
                )
                return {
                    exitCode: 1,
                    outputTail:
                        ' ERROR  @deployer/a#build:types: command exited (1)\n',
                    failedTask: '@deployer/a#build:types',
                }
            })

            try {
                await runner.buildOnce(root, union, cacheDir, out)
                throw new Error('expected buildOnce to reject')
            } catch (error: unknown) {
                expect(error).toBeInstanceOf(BuildFailedError)
                const failed = error as BuildFailedError
                expect(failed.exitCode).toBe(1)
                expect(failed.task).toBe('@deployer/a#build:types')
                expect(failed.stderrTail).toContain(
                    '@deployer/a#build:types'
                )
                expect(failed.message).toContain('Failed task:')
                expect(failed.message).toContain('Output tail:')
            }

            expect(lstatSync(link).isSymbolicLink()).toBe(true)
            expect(
                readFileSync(join(volumeDist, 'esm/index.mjs'), 'utf8')
            ).toContain('ESM')
            expect(
                readFileSync(join(volumeDist, 'types/index.d.ts'), 'utf8')
            ).toContain('export type A = 1')
        })

        it('relinks on a spawn rejection without masking the original error', async () => {
            const root = repo({
                'packages/a': { name: '@deployer/a' },
            })
            const out = join(root, 'out')
            const runner = new TurboRunner()
            const union = [member('@deployer/a', 'packages/a')]
            const link = join(root, 'packages/a/dist')
            runner.linkOutputs(root, union, out)

            const spawnError = new Error('spawn turbo ENOENT')
            stubRun(runner, async () => {
                rmSync(link, { recursive: true, force: true })
                mkdirSync(join(link, 'types'), { recursive: true })
                writeFileSync(join(link, 'types/x.d.ts'), 'export {}\n')
                throw spawnError
            })

            await expect(
                runner.buildOnce(root, union, join(root, 'cache'), out)
            ).rejects.toBe(spawnError)
            expect(lstatSync(link).isSymbolicLink()).toBe(true)
        })

        it('does not let a relink failure mask BuildFailedError', async () => {
            const root = repo({
                'packages/a': { name: '@deployer/a' },
            })
            const out = join(root, 'out')
            const runner = new TurboRunner()
            const union = [member('@deployer/a', 'packages/a')]

            stubRun(runner, async () => ({
                exitCode: 1,
                outputTail: 'Failed:    @deployer/a#build:types\n',
                failedTask: '@deployer/a#build:types',
            }))
            stubRelink(runner, () => {
                throw new Error('relink exploded')
            })

            try {
                await runner.buildOnce(
                    root,
                    union,
                    join(root, 'cache'),
                    out
                )
                throw new Error('expected buildOnce to reject')
            } catch (error: unknown) {
                expect(error).toBeInstanceOf(BuildFailedError)
                expect((error as BuildFailedError).task).toBe(
                    '@deployer/a#build:types'
                )
            }
        })

        it('relinks in watch finally and preserves failure details', async () => {
            const root = repo({
                'packages/a': { name: '@deployer/a' },
            })
            const out = join(root, 'out')
            const runner = new TurboRunner()
            const union = [member('@deployer/a', 'packages/a')]
            const link = join(root, 'packages/a/dist')
            const volumeDist = join(out, 'packages/@deployer/a/dist')
            runner.linkOutputs(root, union, out)

            stubRun(runner, async () => {
                rmSync(link, { recursive: true, force: true })
                mkdirSync(join(link, 'types'), { recursive: true })
                writeFileSync(
                    join(link, 'types/index.d.ts'),
                    'export type W = 1\n'
                )
                return {
                    exitCode: 1,
                    outputTail:
                        ' ERROR  @deployer/a#build:types: exited (1)\n',
                    failedTask: '@deployer/a#build:types',
                }
            })

            try {
                await runner.watch(root, union, out, join(root, 'cache'))
                throw new Error('expected watch to reject')
            } catch (error: unknown) {
                expect(error).toBeInstanceOf(BuildFailedError)
                expect((error as BuildFailedError).task).toBe(
                    '@deployer/a#build:types'
                )
                expect((error as BuildFailedError).stderrTail).toContain(
                    'exited (1)'
                )
            }
            expect(lstatSync(link).isSymbolicLink()).toBe(true)
            expect(
                readFileSync(join(volumeDist, 'types/index.d.ts'), 'utf8')
            ).toContain('export type W = 1')
        })

        it('does not let a watch relink failure mask BuildFailedError', async () => {
            const root = repo({
                'packages/a': { name: '@deployer/a' },
            })
            const out = join(root, 'out')
            const runner = new TurboRunner()
            const union = [member('@deployer/a', 'packages/a')]

            stubRun(runner, async () => ({
                exitCode: 2,
                outputTail: 'Failed:    @deployer/a#build\n',
                failedTask: '@deployer/a#build',
            }))
            stubRelink(runner, () => {
                throw new Error('watch relink exploded')
            })

            try {
                await runner.watch(root, union, out, join(root, 'cache'))
                throw new Error('expected watch to reject')
            } catch (error: unknown) {
                expect(error).toBeInstanceOf(BuildFailedError)
                expect((error as BuildFailedError).exitCode).toBe(2)
                expect((error as BuildFailedError).task).toBe(
                    '@deployer/a#build'
                )
            }
        })
    })
})

interface CapturedLog {
    readonly level: 'info' | 'debug' | 'warn' | 'error'
    readonly message: string
}

function captureLogs(): {
    readonly sink: TurboLogSink
    readonly entries: CapturedLog[]
} {
    const entries: CapturedLog[] = []
    return {
        entries,
        sink: {
            info: (message) => {
                entries.push({ level: 'info', message })
            },
            debug: (message) => {
                entries.push({ level: 'debug', message })
            },
            warn: (message) => {
                entries.push({ level: 'warn', message })
            },
            error: (message) => {
                entries.push({ level: 'error', message })
            },
        },
    }
}

function splitChunks(text: string, size: number): string[] {
    const chunks: string[] = []
    for (let index = 0; index < text.length; index += size) {
        chunks.push(text.slice(index, index + size))
    }
    return chunks
}

function goldenTurboOutput(packageCount = 40): string {
    const packages = Array.from(
        { length: packageCount },
        (_, index) => `@deployer/pkg-${String(index).padStart(2, '0')}`
    )
    const lines = [
        `• Packages in scope: ${packages.join(', ')}`,
        `• Running build in ${String(packageCount)} packages`,
        '• Remote caching disabled',
    ]
    let hits = 0

    for (const [index, pkg] of packages.entries()) {
        const hit = index % 3 === 0
        if (hit) hits += 1
        lines.push(
            `${pkg}:build: cache ${hit ? 'hit, replaying logs' : 'miss, executing'} hash-${String(index)}`
        )
        lines.push(`${pkg}:build: $ bun --bun pkg-build --types`)
        for (let step = 0; step < 13; step += 1) {
            lines.push(
                `${pkg}:build: pkg-build: compiling src/module-${String(step)}.ts -> dist/esm/module-${String(step)}.js`
            )
        }
    }

    lines.push(
        ` Tasks:    ${String(packageCount)} successful, ${String(packageCount)} total`
    )
    lines.push(
        `Cached:    ${String(hits)} cached, ${String(packageCount)} total`
    )
    lines.push('  Time:    12.345s')
    return `${lines.join('\n')}\n`
}

describe('TurboOutputCollector', () => {
    it('summarizes a 40-package build, keeps task lines at debug, and emits <20% of raw bytes/lines', () => {
        const raw = goldenTurboOutput()
        const { sink, entries } = captureLogs()
        const collector = new TurboOutputCollector(sink, { now: () => 0 })

        for (const chunk of splitChunks(raw, 113)) {
            collector.push(chunk)
        }
        collector.finish({ exitCode: 0, elapsedMs: 4321 })

        const info = entries
            .filter((entry) => entry.level === 'info')
            .map((entry) => entry.message)
        const debug = entries
            .filter((entry) => entry.level === 'debug')
            .map((entry) => entry.message)
        const warningsAndErrors = entries.filter(
            (entry) => entry.level === 'warn' || entry.level === 'error'
        )
        const summary = info.find((line) =>
            line.startsWith('turbo summary:')
        )

        expect(summary).toBeDefined()
        expect(summary).toContain('tasks=40')
        expect(summary).toContain('packages=40')
        expect(summary).toContain('cacheHits=14')
        expect(summary).toContain('cacheMisses=26')
        expect(summary).toContain('elapsedMs=4321')
        expect(summary).toContain('turboTasks="40 successful, 40 total"')
        expect(summary).toContain('turboCached="14 cached, 40 total"')
        expect(summary).toContain('turboTime="12.345s"')
        expect(summary).toContain('failed=0')
        expect(summary).toContain('result=ok')
        expect(summary).not.toContain('failedIds=')

        expect(warningsAndErrors).toEqual([])
        expect(info.some((line) => line.includes(':build:'))).toBe(false)
        expect(debug).toHaveLength(40 * 15)
        expect(debug).toContain(
            '@deployer/pkg-00:build: $ bun --bun pkg-build --types'
        )

        const infoText = `${info.join('\n')}\n`
        const rawBytes = Buffer.byteLength(raw, 'utf8')
        const emittedBytes = Buffer.byteLength(infoText, 'utf8')
        expect(emittedBytes / rawBytes).toBeLessThan(0.2)
        expect(info.length).toBeLessThanOrEqual(7)
    })

    it('does not classify timestamps, URLs, paths or status lines as task lines', () => {
        const lines = [
            '2026-12-18T12:34:56.789Z: build step marker',
            'https://example.com/docs/build: ready',
            'packages/auth/dist/index.mjs: built',
            '• Running build in 1 packages',
            ' Tasks:    1 successful, 1 total',
            'Cached:    0 cached, 1 total',
            '  Time:    10ms',
        ]
        const { sink, entries } = captureLogs()
        const collector = new TurboOutputCollector(sink, { now: () => 0 })

        collector.write(`${lines.join('\n')}\n`)
        collector.finish({ exitCode: 0, elapsedMs: 10 })

        const debug = entries.filter((entry) => entry.level === 'debug')
        const info = entries
            .filter((entry) => entry.level === 'info')
            .map((entry) => entry.message)
        expect(debug).toEqual([])
        for (const line of lines) {
            expect(info).toContain(line)
        }
    })

    it('flushes a failed task buffer at error/warn and preserves ERROR/WARNING lines', () => {
        const stderrLine =
            '\t@deployer/b:build:types: src/foo.ts(1,2): error TS2322: Type string is not assignable to number.  '
        const lines = [
            '• Packages in scope: @deployer/a, @deployer/b',
            '• Running build in 2 packages',
            '@deployer/a:build: cache hit, replaying logs aaa',
            '@deployer/a:build: chatter from successful task',
            '@deployer/a:build: WARNING deprecation warning from successful task',
            '@deployer/b:build:types: cache miss, executing bbb',
            '@deployer/b:build:types: $ bun --bun pkg-build --types',
            stderrLine,
            '@deployer/b:build:types: error: "pkg-build" exited with code 1',
            ' WARNING  turbo warning line',
            ' ERROR  @deployer/b#build:types: command (/app/packages/b) /usr/local/bin/bun run build:types exited (1)',
            ' Tasks:    1 successful, 2 total',
            'Cached:    1 cached, 2 total',
            '  Time:    1.23s',
            'Failed:    @deployer/b#build:types',
        ]
        const { sink, entries } = captureLogs()
        const collector = new TurboOutputCollector(sink, { now: () => 0 })

        for (const chunk of splitChunks(`${lines.join('\r\n')}\r\n`, 53)) {
            collector.write(chunk)
        }

        // A failed task is flushed as soon as Turbo names it, before exit.
        const errorsBeforeExit = entries
            .filter((entry) => entry.level === 'error')
            .map((entry) => entry.message)
        expect(errorsBeforeExit).toContain(stderrLine)

        collector.finish({
            exitCode: 1,
            elapsedMs: 1500,
            failedTask: '@deployer/b#build:types',
        })

        const errors = entries
            .filter((entry) => entry.level === 'error')
            .map((entry) => entry.message)
        const warns = entries
            .filter((entry) => entry.level === 'warn')
            .map((entry) => entry.message)
        const info = entries
            .filter((entry) => entry.level === 'info')
            .map((entry) => entry.message)
        const debug = entries
            .filter((entry) => entry.level === 'debug')
            .map((entry) => entry.message)

        expect(errors.filter((line) => line === stderrLine)).toHaveLength(1)
        expect(errors).toContain(
            '@deployer/b:build:types: $ bun --bun pkg-build --types'
        )
        expect(errors).toContain(
            '@deployer/b:build:types: cache miss, executing bbb'
        )
        expect(
            errors.some((line) =>
                line.includes(' ERROR  @deployer/b#build:types: ')
            )
        ).toBe(true)
        expect(
            errors.some((line) =>
                line.includes('Failed:    @deployer/b#build:types')
            )
        ).toBe(true)
        expect(errors.some((line) => line.endsWith('\r'))).toBe(false)
        expect(warns).toContain(' WARNING  turbo warning line')
        expect(warns).toContain(
            '@deployer/a:build: WARNING deprecation warning from successful task'
        )
        expect(errors.some((line) => line.includes('@deployer/a:build:'))).toBe(
            false
        )
        expect(info.some((line) => line.includes('@deployer/a:build:'))).toBe(
            false
        )
        expect(info.some((line) => line.includes('@deployer/b:build:types:'))).toBe(
            false
        )
        expect(debug).toContain(stderrLine)
        expect(debug).toContain('@deployer/a:build: chatter from successful task')

        const summary = info.find((line) =>
            line.startsWith('turbo summary:')
        )
        expect(summary).toBeDefined()
        expect(summary).toContain('failed=1')
        expect(summary).toContain('failedIds=@deployer/b#build:types')
        expect(summary).toContain('exitCode=1')
        expect(summary).toContain('result=failed')
        expect(summary).toContain('cacheHits=1')
        expect(summary).toContain('cacheMisses=1')
    })

    it('emits one summary per watch batch and resets counters', () => {
        let clock = 0
        const { sink, entries } = captureLogs()
        const collector = new TurboOutputCollector(sink, {
            watch: true,
            now: () => clock,
        })

        collector.write(
            [
                '• Packages in scope: @deployer/a',
                '• Running build in 1 packages',
                '@deployer/a:build: cache miss, executing aaaa',
                '@deployer/a:build: $ bun --bun pkg-build',
                '',
            ].join('\n')
        )
        clock = 5000
        collector.write(
            [
                ' Tasks:    1 successful, 1 total',
                'Cached:    0 cached, 1 total',
                '  Time:    100ms',
                '',
            ].join('\n')
        )

        const first = entries
            .filter(
                (entry) =>
                    entry.level === 'info' &&
                    entry.message.startsWith('turbo summary:')
            )
            .map((entry) => entry.message)
        expect(first).toHaveLength(1)
        expect(first[0]).toContain('batch=1')
        expect(first[0]).toContain('tasks=1')
        expect(first[0]).toContain('packages=1')
        expect(first[0]).toContain('cacheHits=0')
        expect(first[0]).toContain('cacheMisses=1')
        expect(first[0]).toContain('elapsedMs=5000')
        expect(first[0]).toContain('result=ok')

        clock = 8000
        collector.write(
            [
                '• Running build in 1 packages',
                '@deployer/a:build: cache hit, replaying logs aaaa',
                '',
            ].join('\n')
        )
        clock = 12000
        collector.write(
            [
                ' Tasks:    1 successful, 1 total',
                'Cached:    1 cached, 1 total',
                '  Time:    250ms',
                '',
            ].join('\n')
        )
        collector.finish({ exitCode: 0, elapsedMs: 12000 })

        const summaries = entries
            .filter(
                (entry) =>
                    entry.level === 'info' &&
                    entry.message.startsWith('turbo summary:')
            )
            .map((entry) => entry.message)
        expect(summaries).toHaveLength(2)
        expect(summaries[1]).toContain('batch=2')
        expect(summaries[1]).toContain('tasks=1')
        expect(summaries[1]).toContain('cacheHits=1')
        expect(summaries[1]).toContain('cacheMisses=0')
        expect(summaries[1]).toContain('elapsedMs=4000')
    })

    it('flushes the previous watch batch when the next batch starts without Time', () => {
        let clock = 0
        const { sink, entries } = captureLogs()
        const collector = new TurboOutputCollector(sink, {
            watch: true,
            now: () => clock,
        })

        clock = 1000
        collector.write(
            [
                '• Running build in 1 packages',
                '@deployer/a:build: cache miss, executing aaaa',
                ' Tasks:    1 successful, 1 total',
                'Cached:    0 cached, 1 total',
                '',
            ].join('\n')
        )
        expect(
            entries.filter((entry) => entry.message.startsWith('turbo summary:'))
        ).toHaveLength(0)

        clock = 2000
        collector.write(
            [
                '• Running build in 1 packages',
                '@deployer/a:build: cache hit, replaying logs aaaa',
                '',
            ].join('\n')
        )
        clock = 3000
        collector.write(
            [
                ' Tasks:    1 successful, 1 total',
                'Cached:    1 cached, 1 total',
                '  Time:    1s',
                '',
            ].join('\n')
        )
        collector.finish({ exitCode: 0, elapsedMs: 3000 })

        const summaries = entries
            .filter(
                (entry) =>
                    entry.level === 'info' &&
                    entry.message.startsWith('turbo summary:')
            )
            .map((entry) => entry.message)
        expect(summaries).toHaveLength(2)
        expect(summaries[0]).toContain('cacheMisses=1')
        expect(summaries[0]).toContain('cacheHits=0')
        expect(summaries[1]).toContain('cacheHits=1')
        expect(summaries[1]).toContain('cacheMisses=0')
    })
})
