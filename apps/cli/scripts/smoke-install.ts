#!/usr/bin/env bun
/**
 * Install the packed artifact the way a user does, then run it.
 *
 * This is the gate the publish workflow runs before `npm publish`: it proves
 * the tarball contains the built bin, that npm/bun install a `deployer`
 * executable from it, and that the installed binary answers `--version` and
 * `--help` without a repository checkout or private workspace packages.
 *
 * Run locally with `bun run test:install`.
 */
import { spawnSync } from 'node:child_process'
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')

type RunResult = {
    readonly stdout: string
    readonly stderr: string
    readonly status: number | null
}

function run(command: string, args: readonly string[], cwd: string): RunResult {
    const result = spawnSync(command, [...args], {
        cwd,
        encoding: 'utf8',
        env: process.env,
    })
    if (result.error !== undefined) throw result.error
    return {
        stdout: result.stdout ?? '',
        stderr: result.stderr ?? '',
        status: result.status,
    }
}

function expect(command: string, args: readonly string[], cwd: string): void {
    const result = run(command, args, cwd)
    if (result.status !== 0) {
        throw new Error(
            `${command} ${args.join(' ')} exited ${String(result.status)} in ${cwd}\n${result.stderr}${result.stdout}`
        )
    }
}

const work = mkdtempSync(join(tmpdir(), 'deployer-cli-smoke-'))
try {
    expect('bun', ['run', 'build'], packageRoot)
    expect('bun', ['run', 'pack:prepare'], packageRoot)

    const packed = run(
        'bun',
        ['pm', 'pack', '--quiet', '--destination', work],
        join(packageRoot, 'dist')
    )
    if (packed.status !== 0) {
        throw new Error(`bun pm pack failed:\n${packed.stderr}${packed.stdout}`)
    }
    const tarball = packed.stdout.trim().split(/\r?\n/).at(-1) ?? ''
    if (tarball.length === 0) {
        throw new Error('bun pm pack printed no tarball name')
    }

    const installDir = join(work, 'install')
    mkdirSync(installDir, { recursive: true })
    writeFileSync(
        join(installDir, 'package.json'),
        `${JSON.stringify({ name: 'deployer-cli-smoke', private: true }, null, 4)}\n`
    )
    expect('bun', ['add', tarball], installDir)

    const bin = join(installDir, 'node_modules', '.bin', 'deployer')
    const version = run(bin, ['--version'], installDir)
    if (version.status !== 0) {
        throw new Error(
            `installed deployer --version exited ${String(version.status)}\n${version.stderr}${version.stdout}`
        )
    }
    const expected = (
        JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')) as {
            version: string
        }
    ).version
    if (version.stdout.trim() !== expected) {
        throw new Error(
            `installed deployer reports '${version.stdout.trim()}', expected '${expected}'`
        )
    }

    const help = run(bin, ['--help'], installDir)
    if (help.status !== 0 || !help.stdout.includes('upgrade')) {
        throw new Error(
            `installed deployer --help did not list the upgrade command\n${help.stderr}${help.stdout}`
        )
    }

    process.stdout.write(
        `Installed ${tarball} and ran deployer ${expected} from node_modules/.bin.\n`
    )
} finally {
    rmSync(work, { recursive: true, force: true })
}
