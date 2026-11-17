import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { Effect } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'

import { UploadBundleRegistry } from './upload-bundle-registry.service'

const dirs: string[] = []

function tempDir(): string {
    const dir = mkdtempSync(path.join(tmpdir(), 'deployer-uploads-'))
    dirs.push(dir)
    return dir
}

afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true })
    }
})

describe('UploadBundleRegistry (DEPLOY-032)', () => {
    it('remembers a bundle across a restart (DURABLE sidecar)', async () => {
        const dir = tempDir()
        const first = new UploadBundleRegistry.live(dir)
        const record = await Effect.runPromise(
            first.register({
                uploadId: 'upload-1',
                uploadPath: path.join(dir, 'upload-1.zip'),
                fileName: 'bundle.zip',
                fileSize: 12,
                mimeType: 'application/zip',
            })
        )

        const afterRestart = new UploadBundleRegistry.live(dir)
        const found = await Effect.runPromise(
            afterRestart.findByUploadId('upload-1')
        )
        expect(found).toEqual(record)
    })

    it('returns null for an unknown or hostile id', async () => {
        const registry = new UploadBundleRegistry.live(tempDir())
        expect(
            await Effect.runPromise(registry.findByUploadId('missing'))
        ).toBeNull()
        expect(
            await Effect.runPromise(registry.findByUploadId('../etc/passwd'))
        ).toBeNull()
    })
})
