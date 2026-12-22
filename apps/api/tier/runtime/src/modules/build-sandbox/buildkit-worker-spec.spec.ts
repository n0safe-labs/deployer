import { describe, expect, it } from 'vitest'

import {
    BuildEgressPolicyInvalid,
    BuildWorkerIsolationViolation,
} from './build-sandbox.errors'
import { buildEgressPolicyHash } from './build-sandbox.rules'
import {
    BUILDKIT_WORKER_SOCKET_PATH,
    buildRootlessBuildKitWorkerSpec,
} from './buildkit-worker-spec'

const IMAGE = `ghcr.io/deployer/buildkit@sha256:${'a'.repeat(64)}`
const VALID = {
    nodeId: 'builder-node-1',
    image: IMAGE,
    egressPolicy: {
        allowlist: [
            { host: 'github.com', ports: [443] },
            { host: 'ghcr.io', ports: [443] },
        ],
    },
    dataDir: '/var/lib/deployer/builders/builder-node-1',
    workerToken: 'worker-secret-token',
} as const

describe('rootless BuildKit worker spec', () => {
    it('builds a digest-pinned, hardened, rootless spec with no control socket or secret', () => {
        const spec = buildRootlessBuildKitWorkerSpec(VALID)
        expect(spec.Image).toBe(IMAGE)
        expect(spec.User).toBe('1000:1000')
        expect(spec.ReadonlyRootfs).toBe(true)
        expect(spec.seccompProfile).toBe('RuntimeDefault')
        expect(spec.noNewPrivileges).toBe(true)
        expect(spec.CapDrop).toEqual(['ALL'])
        expect(spec.CapAdd).toEqual([])
        expect(spec.Env).toEqual([])
        expect(spec.HostConfig.Privileged).toBe(false)
        expect(spec.HostConfig.ReadonlyRootfs).toBe(true)
        expect(spec.HostConfig.CapDrop).toEqual(['ALL'])
        expect(spec.HostConfig.CapAdd).toEqual([])
        expect(
            spec.HostConfig.SecurityOpt.some((option) =>
                /no-new-privileges/i.test(option)
            )
        ).toBe(true)
        expect(spec.HostConfig.NetworkMode).toBe(
            'deployer-build-sandbox-builder-node-1'
        )
        expect(['host', 'bridge', 'default']).not.toContain(
            spec.HostConfig.NetworkMode
        )
        expect(spec.HostConfig.Binds).toEqual([
            `${VALID.dataDir}:/var/lib/buildkit:rw`,
        ])
        expect(spec.HostConfig.Mounts).toEqual([
            {
                Type: 'volume',
                Source: 'deployer-builder-run-builder-node-1',
                Target: '/run/buildkit',
                ReadOnly: false,
            },
        ])
        expect(spec.HostConfig.PublishAllPorts).toBe(false)
        expect(spec.HostConfig.PortBindings).toEqual({})
        expect(spec.HostConfig.PidsLimit).toBeGreaterThan(0)
        expect(spec.HostConfig.Memory).toBeGreaterThan(0)
        expect(spec.HostConfig.MemorySwap).toBe(spec.HostConfig.Memory)
        expect(spec.HostConfig.NanoCpus).toBeGreaterThan(0)
        expect(spec.BuilderSocketPath).toBe(BUILDKIT_WORKER_SOCKET_PATH)
        expect(spec.BuilderSocketPath).not.toContain('docker.sock')
        expect(spec.Labels['deployer.member_kind']).toBe('builder')
        expect(spec.Labels['deployer.egress.policy_hash']).toBe(
            buildEgressPolicyHash(spec.EgressPolicy)
        )
        expect(spec.Labels['deployer.egress.allowlist']).toContain('github.com')

        const json = JSON.stringify(spec)
        expect(json).not.toContain('docker.sock')
        expect(json).not.toContain('/run/deployer-node')
        expect(json).not.toContain('worker-secret-token')
        expect(json).not.toContain('DOCKER_HOST')
        expect(json).not.toContain('DATABASE_URL')
        expect(json).not.toContain('platform-secret')
    })

    it('accepts imageDigest alias and rejects digest-less images or mismatched image fields', () => {
        const spec = buildRootlessBuildKitWorkerSpec({
            nodeId: 'builder-node-2',
            imageDigest: IMAGE,
            egressPolicy: VALID.egressPolicy,
            dataDir: '/var/lib/deployer/builders/builder-node-2',
        })
        expect(spec.Image).toBe(IMAGE)
        for (const input of [
            { ...VALID, image: 'ghcr.io/deployer/buildkit:latest' },
            { ...VALID, image: 'ghcr.io/deployer/buildkit' },
            {
                ...VALID,
                image: `ghcr.io/deployer/buildkit@sha256:${'b'.repeat(64)}`,
                imageDigest: IMAGE,
            },
            { ...VALID, nodeId: 'bad node id' },
            { ...VALID, dataDir: 'relative/data' },
            { ...VALID, dataDir: '/' },
            { ...VALID, dataDir: '/var/run/docker.sock' },
            { ...VALID, dataDir: '/var/lib/deployer/../elsewhere' },
            { ...VALID, memoryBytes: 0 },
            { ...VALID, pidsLimit: 100_000 },
        ]) {
            expect(
                () => buildRootlessBuildKitWorkerSpec(input as never),
                JSON.stringify(input).slice(0, 120)
            ).toThrow(BuildWorkerIsolationViolation)
        }
    })

    it('refuses wildcard or metadata egress policies', () => {
        for (const egressPolicy of [
            { allowlist: [{ host: '*', ports: [443] }] },
            { allowlist: [{ host: '169.254.169.254', ports: [80] }] },
            { allowlist: [{ cidr: '0.0.0.0/0', ports: [443] }] },
            { allowlist: [{ host: 'localhost', ports: [443] }] },
        ]) {
            expect(() =>
                buildRootlessBuildKitWorkerSpec({
                    ...VALID,
                    egressPolicy: egressPolicy as never,
                })
            ).toThrow(BuildEgressPolicyInvalid)
        }
    })
})
