import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { Cause, Effect, Exit } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { SupplyChainPolicy } from '@deployer/contracts-entities'

import { RuntimeInvalid } from '../../../../core/runtime.errors'

import {
    ImageSupplyChain,
    type SupplyChainCommandResult,
} from './image-supply-chain'

const digest = `sha256:${'a'.repeat(64)}`
const image = 'deployer/svc:dep-1'

const policy: SupplyChainPolicy = {
    enabled: true,
    sbom: 'optional',
    cosign: 'warn',
    identities: [],
    issuers: [],
}

const engine = {
    images: {
        inspect: vi.fn(() =>
            Effect.succeed({
                Id: digest,
                RepoDigests: [],
                Created: '2026-12-09T10:00:00.000Z',
                Config: { Labels: { 'deployer.service_id': 'svc-1' } },
            })
        ),
    },
} as never

const dirs: string[] = []

async function tempDir(): Promise<string> {
    const dir = await mkdtemp(path.join(tmpdir(), 'deployer-sbom-'))
    dirs.push(dir)
    return dir
}

afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true })))
})

const ok = (stdout: string): SupplyChainCommandResult => ({
    code: 0,
    stdout,
    stderr: '',
})

const missing: SupplyChainCommandResult = {
    code: 127,
    stdout: '',
    stderr: 'not installed',
}

const runWith = (
    answers: Record<string, SupplyChainCommandResult>
): ((command: string) => Promise<SupplyChainCommandResult>) => {
    return (command) => Promise.resolve(answers[command] ?? missing)
}

describe('ImageSupplyChain', () => {
    it('generates and persists an SPDX document with syft', async () => {
        const dir = await tempDir()
        const document = { spdxVersion: 'SPDX-2.3', packages: [{}, {}] }
        const supplyChain = new ImageSupplyChain(
            engine,
            runWith({
                syft: ok(JSON.stringify(document)),
                cosign: ok('[{"payload":{}}]'),
            }),
            { DEPLOYER_SBOM_DIR: dir }
        )
        const result = await Effect.runPromise(
            supplyChain.verify({
                deploymentId: 'dep-1',
                serviceId: 'svc-1',
                image,
                digest,
                policy,
            })
        )
        expect(result.evidence.sbom).toMatchObject({
            status: 'generated',
            generator: 'syft',
            packageCount: 2,
        })
        expect(result.evidence.cosign.status).toBe('verified')
        const written = await readFile(result.evidence.sbom.path ?? '', 'utf8')
        expect(JSON.parse(written)).toEqual(document)
        expect(result.document).toEqual(document)
    })

    it('falls back to the image-only SPDX document when syft is absent', async () => {
        const dir = await tempDir()
        const supplyChain = new ImageSupplyChain(
            engine,
            runWith({ syft: missing, cosign: missing }),
            { DEPLOYER_SBOM_DIR: dir }
        )
        const result = await Effect.runPromise(
            supplyChain.verify({
                deploymentId: 'dep-1',
                serviceId: 'svc-1',
                image,
                digest,
                policy,
            })
        )
        expect(result.evidence.sbom).toMatchObject({
            status: 'generated',
            generator: 'image-inspect',
            packageCount: 1,
        })
        expect(result.evidence.cosign.status).toBe('unavailable')
        // warn is not a refusal: the build continues with the evidence recorded.
        expect(result.evidence.cosign.signature).toBe('unavailable')
    })

    it('refuses when the policy requires cosign and the tool is absent', async () => {
        const dir = await tempDir()
        const supplyChain = new ImageSupplyChain(
            engine,
            runWith({ syft: missing, cosign: missing }),
            { DEPLOYER_SBOM_DIR: dir }
        )
        const exit = await Effect.runPromiseExit(
            supplyChain.verify({
                deploymentId: 'dep-1',
                serviceId: 'svc-1',
                image,
                digest,
                policy: { ...policy, cosign: 'required' },
            })
        )
        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
            const error = Cause.squash(exit.cause)
            expect(error).toBeInstanceOf(RuntimeInvalid)
            expect((error as RuntimeInvalid).reason).toMatch(
                /requires a verified cosign signature/
            )
        }
    })

    it('refuses when the policy requires an SBOM and persistence fails', async () => {
        const supplyChain = new ImageSupplyChain(
            engine,
            runWith({
                syft: ok('{"spdxVersion":"SPDX-2.3","packages":[]}'),
                cosign: ok('[{"payload":{}}]'),
            }),
            { DEPLOYER_SBOM_DIR: '/dev/null/not-a-directory' }
        )
        const exit = await Effect.runPromiseExit(
            supplyChain.verify({
                deploymentId: 'dep-1',
                serviceId: 'svc-1',
                image,
                digest,
                policy: { ...policy, sbom: 'required' },
            })
        )
        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
            expect((Cause.squash(exit.cause) as RuntimeInvalid).reason).toMatch(
                /requires an SBOM/
            )
        }
    })
})
