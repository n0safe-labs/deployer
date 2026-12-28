import {
    existsSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { PublicationError } from '../core/errors'
import { ApplicationDetector } from '../services/application-detector/application-detector.service'
import {
    BUILD_MARKER,
    TurboRunner,
} from '../services/turbo-runner/turbo-runner.service'
import { UnionPlanner } from '../services/union-planner/union-planner.service'
import { WorkspaceScanner } from '../services/workspace-scanner/workspace-scanner.service'

import { BuildCommand } from './build.command'

interface FixturePackage {
    readonly name: string
    readonly build?: string
    readonly dist?: boolean
    readonly dependencies?: Record<string, string>
}

function makeRemediationFixture(): {
    root: string
    out: string
} {
    const root = mkdtempSync(join(tmpdir(), 'build-command-'))
    const out = join(root, 'out')

    writeFileSync(
        join(root, 'package.json'),
        JSON.stringify({
            name: 'root',
            private: true,
            workspaces: {
                packages: ['apps/**', 'packages/**', 'tooling/**'],
            },
        })
    )

    const packages: Record<string, FixturePackage> = {
        'apps/api': {
            name: 'api',
            build: 'echo api',
            dist: false,
            dependencies: {
                '@deployer/a': '*',
                '@deployer/setup-ui': '*',
            },
        },
        // Application workspace member with a build script — must be skipped by
        // publication/verification, otherwise its empty target blocks the gate.
        'apps/setup/ui': {
            name: '@deployer/setup-ui',
            build: 'vite build',
            dist: false,
        },
        'packages/a': {
            name: '@deployer/a',
            build: 'echo built',
        },
    }

    for (const [dir, spec] of Object.entries(packages)) {
        const abs = join(root, dir)
        mkdirSync(abs, { recursive: true })
        writeFileSync(
            join(abs, 'package.json'),
            JSON.stringify({
                name: spec.name,
                version: '1.0.0',
                ...(spec.build !== undefined
                    ? { scripts: { build: spec.build } }
                    : {}),
                ...(spec.dependencies !== undefined
                    ? { dependencies: spec.dependencies }
                    : {}),
            })
        )
        if (spec.dist === true) {
            mkdirSync(join(abs, 'dist'), { recursive: true })
            writeFileSync(join(abs, 'dist/index.mjs'), 'export const x = 1\n')
        }
    }

    return { root, out }
}

function commandWith(runner: TurboRunner): BuildCommand {
    const detector = {
        detect: async () => ['api'],
    } as unknown as ApplicationDetector
    return new BuildCommand(
        new UnionPlanner(new WorkspaceScanner()),
        runner,
        detector
    )
}

describe('BuildCommand', () => {
    const roots: string[] = []

    afterEach(() => {
        for (const root of roots.splice(0))
            rmSync(root, { recursive: true, force: true })
    })

    function fixture(): { root: string; out: string } {
        const created = makeRemediationFixture()
        roots.push(created.root)
        return created
    }

    it('adopts a seeded image-baked volume and opens the gate without building', async () => {
        const { root, out } = fixture()
        // Seed the image-baked real dist for the eligible package.
        mkdirSync(join(root, 'packages/a/dist'), { recursive: true })
        writeFileSync(
            join(root, 'packages/a/dist/index.mjs'),
            'export const seeded = 1\n'
        )

        const runner = new TurboRunner()
        let built = false
        let watched = false
        let excluded = false
        const stop = new Error('watch stub stop')
        runner.buildOnce = async () => {
            built = true
        }
        runner.watch = async () => {
            watched = true
            throw stop
        }
        runner.excludeApplicationsFromGraph = () => {
            excluded = true
        }

        const command = commandWith(runner)
        await expect(
            command.run([], {
                root,
                output: out,
                application: ['api'],
            })
        ).rejects.toBe(stop)

        expect(built).toBe(false)
        expect(watched).toBe(true)
        expect(excluded).toBe(true)
        expect(existsSync(join(out, BUILD_MARKER))).toBe(true)
        expect(
            readFileSync(
                join(out, 'packages/@deployer/a/dist/index.mjs'),
                'utf8'
            )
        ).toContain('seeded')
        expect(
            lstatSync(join(root, 'packages/a/dist')).isSymbolicLink()
        ).toBe(true)
        // The application workspace member is never published.
        expect(
            existsSync(join(out, 'packages/@deployer/setup-ui/dist'))
        ).toBe(false)
    })

    it('builds once when the volume is incomplete, then verifies and opens the gate', async () => {
        const { root, out } = fixture()
        const runner = new TurboRunner()
        let built = false
        const stop = new Error('watch stub stop')
        runner.buildOnce = async (
            _cwd,
            union,
            _cacheDir,
            outputRoot
        ) => {
            built = true
            expect(union.map((entry) => entry.name)).toContain('@deployer/a')
            const target = join(
                outputRoot,
                'packages/@deployer/a/dist/index.mjs'
            )
            mkdirSync(join(outputRoot, 'packages/@deployer/a/dist'), {
                recursive: true,
            })
            writeFileSync(target, 'export const built = 1\n')
        }
        runner.watch = async () => {
            throw stop
        }
        runner.excludeApplicationsFromGraph = () => {}

        const command = commandWith(runner)
        await expect(
            command.run([], {
                root,
                output: out,
                application: ['api'],
            })
        ).rejects.toBe(stop)

        expect(built).toBe(true)
        expect(existsSync(join(out, BUILD_MARKER))).toBe(true)
        expect(
            readFileSync(
                join(out, 'packages/@deployer/a/dist/index.mjs'),
                'utf8'
            )
        ).toContain('built')
    })

    it('keeps the marker absent and fails when published output is still empty', async () => {
        const { root, out } = fixture()
        // Stale marker from an earlier run must be invalidated even when the
        // replacement run fails verification.
        mkdirSync(out, { recursive: true })
        writeFileSync(join(out, BUILD_MARKER), 'stale\n')

        const runner = new TurboRunner()
        runner.buildOnce = async () => {
            // Simulate a build that exited 0 without actually publishing.
        }
        runner.watch = async () => {
            throw new Error('watch must not run after failed verification')
        }
        runner.excludeApplicationsFromGraph = () => {}

        const command = commandWith(runner)
        await expect(
            command.run([], {
                root,
                output: out,
                application: ['api'],
            })
        ).rejects.toBeInstanceOf(PublicationError)

        expect(existsSync(join(out, BUILD_MARKER))).toBe(false)
    })

    it('forces a build and exits on --once after verification', async () => {
        const { root, out } = fixture()
        mkdirSync(join(root, 'packages/a/dist'), { recursive: true })
        writeFileSync(join(root, 'packages/a/dist/index.mjs'), 'seeded\n')

        const runner = new TurboRunner()
        let built = false
        let watched = false
        runner.buildOnce = async () => {
            built = true
        }
        runner.watch = async () => {
            watched = true
            throw new Error('watch must not run with --once')
        }
        runner.excludeApplicationsFromGraph = () => {}

        const command = commandWith(runner)
        await command.run([], {
            root,
            output: out,
            application: ['api'],
            once: true,
        })

        expect(built).toBe(true)
        expect(watched).toBe(false)
        expect(existsSync(join(out, BUILD_MARKER))).toBe(true)
    })
})
