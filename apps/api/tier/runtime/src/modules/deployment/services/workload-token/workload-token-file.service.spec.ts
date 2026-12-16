import { chmod, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
    DEFAULT_WORKLOAD_TOKEN_FILE_PATH,
    planWorkloadTokenFileDelivery,
    WORKLOAD_TOKEN_FILE_MODE,
    WorkloadTokenFileService,
    workloadTokenHostDirectory,
} from './workload-token-file.service'

describe('planWorkloadTokenFileDelivery', () => {
    it('mounts a read-only token directory and points the SDK at the token file', () => {
        const plan = planWorkloadTokenFileDelivery({
            sourceDir: '/var/lib/deployer/tokens/dep-1',
            uid: 1000,
            gid: 1001,
        })
        expect(plan.mount).toEqual({
            type: 'bind',
            source: '/var/lib/deployer/tokens/dep-1',
            target: '/run/deployer-runtime-token',
            readOnly: true,
        })
        expect(plan.env).toEqual({
            DEPLOYER_RUNTIME_TOKEN_FILE: DEFAULT_WORKLOAD_TOKEN_FILE_PATH,
            DEPLOYER_RUNTIME_TOKEN_FILE_PREVIOUS:
                '/run/deployer-runtime-token/token.previous',
        })
        expect(plan.env).not.toHaveProperty('DEPLOYER_RUNTIME_TOKEN')
        expect(plan.tokenFile).toEqual({
            path: '/run/deployer-runtime-token/token',
            previousPath: '/run/deployer-runtime-token/token.previous',
            mode: 0o400,
            uid: 1000,
            gid: 1001,
        })
        expect(
            planWorkloadTokenFileDelivery({
                sourceDir: '/tmp/x',
                includePrevious: false,
            }).env
        ).not.toHaveProperty('DEPLOYER_RUNTIME_TOKEN_FILE_PREVIOUS')
        expect(
            workloadTokenHostDirectory({
                baseDir: '/var/lib/deployer/tokens',
                deploymentId: 'dep/1',
                serviceId: 'svc 1',
            })
        ).toBe('/var/lib/deployer/tokens/dep_1/svc_1')
    })
})

describe('WorkloadTokenFileService', () => {
    it('writes a 0400 token file with metadata, rereads it, and rotates current+previous', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'deployer-token-'))
        const path = join(directory, 'token')
        const uid = process.getuid?.() ?? null
        const gid = process.getgid?.() ?? null
        let now = 1_700_000_000_000
        const service = new WorkloadTokenFileService({
            path,
            now: () => now,
        })

        expect(await service.read()).toEqual({
            token: null,
            previousToken: null,
            metadata: null,
        })

        const metadata1 = await service.write({
            token: 'token-generation-1',
            generation: 1,
            rotatePrevious: true,
            uid,
            gid,
        })
        expect(metadata1).toMatchObject({
            path,
            mode: WORKLOAD_TOKEN_FILE_MODE,
            generation: 1,
            previousGeneration: null,
            writtenAt: 1_700_000_000_000,
            rotated: false,
        })
        if (uid !== null) expect(metadata1.uid).toBe(uid)
        if (gid !== null) expect(metadata1.gid).toBe(gid)
        const mode = (await stat(path)).mode & 0o777
        expect(mode).toBe(0o400)
        expect(await readFile(path, 'utf8')).toBe('token-generation-1')
        const metadataRaw = await readFile(service.metadataPath, 'utf8')
        expect(metadataRaw).toContain('"generation": 1')
        expect(metadataRaw).not.toContain('token-generation-1')
        expect((await stat(service.metadataPath)).mode & 0o777).toBe(0o600)

        const read1 = await service.read()
        expect(read1.token).toBe('token-generation-1')
        expect(read1.previousToken).toBeNull()
        expect(read1.metadata?.generation).toBe(1)

        now = 1_700_000_060_000
        const metadata2 = await service.write({
            token: 'token-generation-2',
            generation: 2,
            rotatePrevious: true,
            uid,
            gid,
        })
        expect(metadata2).toMatchObject({
            generation: 2,
            previousGeneration: 1,
            writtenAt: 1_700_000_060_000,
            rotated: true,
        })
        expect((await stat(path)).mode & 0o777).toBe(0o400)
        expect((await stat(service.previousPath)).mode & 0o777).toBe(0o400)
        const read2 = await service.read()
        expect(read2.token).toBe('token-generation-2')
        expect(read2.previousToken).toBe('token-generation-1')
        expect(read2.metadata?.generation).toBe(2)

        // Re-read picks up an externally rotated file on the next request.
        await chmod(path, 0o600)
        await writeFile(path, 'token-external-3', 'utf8')
        expect((await service.read()).token).toBe('token-external-3')
    })

    it('refuses invalid tokens and generations typed', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'deployer-token-'))
        const service = new WorkloadTokenFileService({
            path: join(directory, 'token'),
        })
        await expect(
            service.write({ token: 'bad\ntoken', generation: 1 })
        ).rejects.toMatchObject({ _tag: 'WorkloadTokenFileError' })
        await expect(
            service.write({ token: 'valid', generation: 0 })
        ).rejects.toMatchObject({ _tag: 'WorkloadTokenFileError' })
    })
})
