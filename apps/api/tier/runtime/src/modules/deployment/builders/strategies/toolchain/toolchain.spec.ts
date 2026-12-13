import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { isBuilderToolFailed } from '../../builder-tool-failed.error'
import { isBuilderUnavailable } from '../../builder-unavailable.error'

import {
    TOOLCHAIN_LOG_TAIL_CHARS,
    TOOLCHAIN_LOG_TAIL_LINES,
    cacheImageRefOf,
    findToolchain,
    normalizeBuildPlatform,
    NIXPACKS,
    PACK,
    RAILPACK,
    runToolchain,
    toolchainCacheRefusal,
    type Toolchain,
} from './toolchain'

const toolchain: Toolchain = {
    binary: 'fake-builder',
    envVar: 'DEPLOYER_TEST_FAKE_BIN',
    installHint: 'install fake-builder',
    buildArgs: () => ['build'],
}

/** A directory with one executable named `binary`, so a PATH lookup finds it for real. */
function pathWithExecutable(binary: string): string {
    const directory = mkdtempSync(path.join('/tmp', 'deployer-toolchain-'))
    const file = path.join(directory, binary)
    writeFileSync(file, '#!/bin/sh\nexit 0\n', 'utf8')
    chmodSync(file, 0o755)
    return directory
}

describe('findToolchain', () => {
    it('finds the binary on PATH', () => {
        const directory = pathWithExecutable('fake-builder')
        expect(findToolchain(toolchain, { PATH: directory })).toBe(
            path.join(directory, 'fake-builder')
        )
    })

    it('reports nothing when the binary is absent — the honest unavailable case', () => {
        expect(findToolchain(toolchain, { PATH: '/nonexistent' })).toBeNull()
    })

    it('honours the explicit override and refuses a non-executable one', () => {
        const directory = pathWithExecutable('fake-builder')
        const file = path.join(directory, 'fake-builder')
        expect(
            findToolchain(toolchain, {
                PATH: '/nonexistent',
                DEPLOYER_TEST_FAKE_BIN: file,
            })
        ).toBe(file)
        expect(
            findToolchain(toolchain, {
                PATH: directory,
                DEPLOYER_TEST_FAKE_BIN: '/nonexistent/fake-builder',
            })
        ).toBeNull()
    })
})

describe('runToolchain', () => {
    it('streams output and names the tool and its stderr when it fails', async () => {
        const onProgressLine = vi.fn()
        const failure = await Effect.runPromise(
            Effect.flip(
                runToolchain({
                    toolchain: { ...toolchain, binary: 'sh' },
                    binary: '/bin/sh',
                    args: ['-c', 'echo "detect failed" >&2; exit 3'],
                    onProgressLine,
                })
            )
        )

        expect(isBuilderToolFailed(failure)).toBe(true)
        if (!isBuilderToolFailed(failure)) throw new Error('unreachable')
        expect(failure.exitCode).toBe(3)
        expect(failure.signal).toBeNull()
        expect(failure.stage).toBe('build')
        expect(failure.logTail).toContain('detect failed')
        expect(failure.reason).toMatch(/sh build failed/)
        expect(failure.reason).toMatch(/exited with code 3/)
        expect(failure.reason).toMatch(/detect failed/)
        expect(onProgressLine).toHaveBeenCalledWith('detect failed')
    })

    it('succeeds on exit 0', async () => {
        await expect(
            Effect.runPromise(
                runToolchain({
                    toolchain,
                    binary: '/bin/sh',
                    args: ['-c', 'echo building'],
                })
            )
        ).resolves.toBeUndefined()
    })

    it('redacts a known secret from forwarded lines and the failure tail, even split across chunks', async () => {
        const onProgressLine = vi.fn()
        const failure = await Effect.runPromise(
            Effect.flip(
                runToolchain({
                    toolchain: { ...toolchain, binary: 'sh' },
                    binary: '/bin/sh',
                    // The secret is printed in two writes; line buffering must
                    // reassemble it before redaction sees the line.
                    args: [
                        '-c',
                        'printf "token=super-" >&2; printf "secret-value\\n" >&2; exit 9',
                    ],
                    onProgressLine,
                    redactValues: ['super-secret-value'],
                })
            )
        )

        expect(isBuilderToolFailed(failure)).toBe(true)
        if (!isBuilderToolFailed(failure)) throw new Error('unreachable')
        expect(failure.exitCode).toBe(9)
        expect(failure.reason).not.toContain('super-secret-value')
        expect(failure.logTail).not.toContain('super-secret-value')
        expect(failure.logTail).toContain('token=***')
        for (const call of onProgressLine.mock.calls as string[][]) {
            expect(call[0]).not.toContain('super-secret-value')
        }
    })

    it('bounds the failure tail in lines and characters', async () => {
        const failure = await Effect.runPromise(
            Effect.flip(
                runToolchain({
                    toolchain: { ...toolchain, binary: 'sh' },
                    binary: '/bin/sh',
                    args: [
                        '-c',
                        'i=0; while [ $i -lt 500 ]; do echo "line $i"; i=$((i+1)); done >&2; exit 1',
                    ],
                })
            )
        )

        expect(isBuilderToolFailed(failure)).toBe(true)
        if (!isBuilderToolFailed(failure)) throw new Error('unreachable')
        const lines = failure.logTail.split('\n')
        expect(lines.length).toBeLessThanOrEqual(TOOLCHAIN_LOG_TAIL_LINES)
        expect(failure.logTail.length).toBeLessThanOrEqual(
            TOOLCHAIN_LOG_TAIL_CHARS
        )
        expect(failure.logTail).toContain('line 499')
        expect(failure.reason.length).toBeLessThanOrEqual(
            TOOLCHAIN_LOG_TAIL_CHARS + 64
        )
    })

    it('reports a vanished binary as typed builder_unavailable, never a fake success', async () => {
        const failure = await Effect.runPromise(
            Effect.flip(
                runToolchain({
                    toolchain,
                    binary: '/nonexistent/definitely-not-a-builder',
                    args: ['build'],
                    builderType: 'nixpacks',
                })
            )
        )

        expect(isBuilderUnavailable(failure)).toBe(true)
        if (!isBuilderUnavailable(failure)) throw new Error('unreachable')
        expect(failure.code).toBe('builder_unavailable')
        expect(failure.builderType).toBe('nixpacks')
        expect(failure.tool).toBe('fake-builder')
        expect(failure.installHint).toContain('install fake-builder')
        expect(failure.reason).toContain('could not be executed')
    })
})

describe('real toolchain argv mapping', () => {
    const input = {
        buildContextPath: '/ctx',
        imageTag: 'deployer/svc:dep-nixpacks',
        platform: 'linux/arm64',
        buildEnv: { PUBLIC_FLAG: '1' },
        cacheFrom: [
            'type=registry,ref=registry.example/deployer/svc:buildcache-main',
        ],
        cacheTo: [
            'type=registry,ref=registry.example/deployer/svc:buildcache-main,mode=max',
        ],
    }

    it('nixpacks: --platform, --env, --cache-from <image ref>, --inline-cache', () => {
        expect(NIXPACKS.buildArgs(input)).toEqual([
            'build',
            '/ctx',
            '--name',
            'deployer/svc:dep-nixpacks',
            '--platform',
            'linux/arm64',
            '--env',
            'PUBLIC_FLAG=1',
            '--cache-from',
            'registry.example/deployer/svc:buildcache-main',
            '--inline-cache',
        ])
    })

    it('railpack: --platform, --env, buildx cache descriptors verbatim', () => {
        expect(RAILPACK.buildArgs(input)).toEqual([
            'build',
            '/ctx',
            '--name',
            'deployer/svc:dep-nixpacks',
            '--platform',
            'linux/arm64',
            '--env',
            'PUBLIC_FLAG=1',
            '--cache-from',
            'type=registry,ref=registry.example/deployer/svc:buildcache-main',
            '--cache-to',
            'type=registry,ref=registry.example/deployer/svc:buildcache-main,mode=max',
        ])
    })

    it('pack: --platform and --env, and no cache flags at all', () => {
        expect(PACK.buildArgs(input)).toEqual([
            'build',
            'deployer/svc:dep-nixpacks',
            '--path',
            '/ctx',
            '--platform',
            'linux/arm64',
            '--env',
            'PUBLIC_FLAG=1',
        ])
    })

    it('extracts the image ref from a buildx descriptor and leaves plain refs alone', () => {
        expect(
            cacheImageRefOf('type=registry,ref=ghcr.io/a/b:cache,mode=max')
        ).toBe('ghcr.io/a/b:cache')
        expect(cacheImageRefOf('ghcr.io/a/b:cache')).toBe('ghcr.io/a/b:cache')
    })

    it('refuses a cache direction the tool cannot honour instead of dropping it', () => {
        expect(toolchainCacheRefusal(NIXPACKS, input)).toBeNull()
        expect(toolchainCacheRefusal(RAILPACK, input)).toBeNull()
        expect(
            toolchainCacheRefusal(PACK, { cacheFrom: input.cacheFrom })
        ).toMatch(/cannot import a cache/)
        expect(toolchainCacheRefusal(PACK, { cacheTo: input.cacheTo })).toMatch(
            /cannot export a build cache/
        )
        expect(toolchainCacheRefusal(PACK, {})).toBeNull()
    })

    it('normalises a platform and rejects values that are not os/arch[/variant]', () => {
        expect(normalizeBuildPlatform(' Linux/ARM64 ')).toBe('linux/arm64')
        expect(normalizeBuildPlatform('linux/arm64/v8')).toBe('linux/arm64/v8')
        expect(normalizeBuildPlatform('arm64')).toBeNull()
        expect(normalizeBuildPlatform('linux//arm64; rm -rf /')).toBeNull()
        expect(normalizeBuildPlatform('')).toBeNull()
    })
})
