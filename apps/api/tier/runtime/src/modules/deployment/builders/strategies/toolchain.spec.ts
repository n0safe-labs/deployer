import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { RuntimeInvalid } from '../../../../core/runtime.errors'

import {
    findToolchain,
    runToolchain,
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

        expect(failure).toBeInstanceOf(RuntimeInvalid)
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
})
