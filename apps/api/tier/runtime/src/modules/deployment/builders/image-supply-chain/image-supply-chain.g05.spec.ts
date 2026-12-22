import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { Cause, Effect, Exit } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'

import type { SupplyChainPolicy } from '@deployer/contracts-entities'

import { RuntimeInvalid } from '../../../../core/runtime.errors'

import { ImageSupplyChain } from './image-supply-chain'


const policy: SupplyChainPolicy = {
    enabled: true,
    sbom: 'optional',
    cosign: 'required',
    identities: [],
    issuers: [],
}
const missing = { code: 127, stdout: '', stderr: 'cosign is not installed' }
const ok = { code: 0, stdout: '[{"payload":{}}]', stderr: '' }
const engine = {
    images: {
        inspect: () =>
            Effect.succeed({
                Id: `sha256:${'a'.repeat(64)}`,
                RepoDigests: [],
                Created: '2026-12-16T00:00:00.000Z',
                Config: { Labels: {} },
            }),
    },
} as never

const dirs: string[] = []
afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true })))
})

const runWith =
    (answers: Record<string, typeof ok>) =>
    (command: string): Promise<typeof ok> =>
        Promise.resolve(answers[command] ?? missing)

describe('ImageSupplyChain cosign gate (G05 F4)', () => {
    it('refuses required cosign when the binary is absent, naming dependency and manual path', async () => {
        const dir = await mkdtemp(path.join(tmpdir(), 'deployer-sc-'))
        dirs.push(dir)
        const chain = new ImageSupplyChain(
            engine,
            runWith({ syft: ok, cosign: missing }),
            { DEPLOYER_SBOM_DIR: dir }
        )
        const exit = await Effect.runPromiseExit(
            chain.verify({
                deploymentId: 'dep-1',
                serviceId: 'svc-1',
                image: 'deployer/svc:dep-1',
                digest: `sha256:${'a'.repeat(64)}`,
                policy,
            })
        )
        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
            const error = Cause.squash(exit.cause)
            expect(error).toBeInstanceOf(RuntimeInvalid)
            const reason = (error as RuntimeInvalid).reason
            expect(reason).toMatch(/cosign/)
            expect(reason).toMatch(/not installed/)
            expect(reason).toMatch(/Manual path/)
            expect(reason).toMatch(/cosign sign/)
        }
    })

    it('passes explicit warn with unavailable evidence and records the warning evidence', async () => {
        const dir = await mkdtemp(path.join(tmpdir(), 'deployer-sc-'))
        dirs.push(dir)
        const chain = new ImageSupplyChain(
            engine,
            runWith({ syft: ok, cosign: missing }),
            { DEPLOYER_SBOM_DIR: dir }
        )
        const result = await Effect.runPromise(
            chain.verify({
                deploymentId: 'dep-1',
                serviceId: 'svc-1',
                image: 'deployer/svc:dep-1',
                digest: `sha256:${'a'.repeat(64)}`,
                policy: { ...policy, cosign: 'warn' },
            })
        )
        expect(result.evidence.cosign.status).toBe('unavailable')
        expect(result.evidence.policy.cosign).toBe('warn')
    })
})
