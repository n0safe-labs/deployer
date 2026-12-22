import { generateKeyPairSync } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import {
    BuildAttestationInvalid,
    BuildEgressPolicyInvalid,
    BuildJobLeaseLost,
    BuildSandboxDispatchRefused,
    BuildWorkerCapabilityMissing,
    BuildWorkerIsolationViolation,
    BuildWorkerUnavailable,
} from './build-sandbox.errors'
import {
    BUILDER_MEMBER_KIND,
    assertBuilderIsolation,
    assertJobLeaseHeld,
    buildAttestationStatement,
    buildAttestationStatementHash,
    buildEgressPolicyHash,
    canonicalJson,
    normalizeBuilderCapabilities,
    planBuildJobDispatch,
    selectBuilderWorker,
    sha256Hex,
    signBuildAttestation,
    validateBuildEgressPolicy,
    verifyBuildAttestation,
    type BuilderWorkerCandidate,
} from './build-sandbox.rules'

const IMAGE_DIGEST = `ghcr.io/acme/api@sha256:${'a'.repeat(64)}`
const OTHER_IMAGE_DIGEST = `ghcr.io/acme/web@sha256:${'b'.repeat(64)}`
const KEY_PAIR = generateKeyPairSync('ed25519')
const PRIVATE_KEY_PEM = KEY_PAIR.privateKey
    .export({ type: 'pkcs8', format: 'pem' })
    .toString()
const PUBLIC_KEY_PEM = KEY_PAIR.publicKey
    .export({ type: 'spki', format: 'pem' })
    .toString()

function worker(
    over: Partial<BuilderWorkerCandidate> & { readonly id: string }
): BuilderWorkerCandidate {
    return {
        organizationId: 'org-a',
        nodeId: `node-${over.id}`,
        memberKind: 'builder',
        capabilities: ['buildkit-rootless', 'attestation-sign'],
        status: 'online',
        rootless: true,
        maxJobs: 2,
        activeJobs: 0,
        labels: { 'deployer.region': 'eu-1' },
        ...over,
    }
}

describe('builder isolation', () => {
    it('accepts a rootless non-root builder spec', () => {
        expect(() =>
            assertBuilderIsolation({
                memberKind: BUILDER_MEMBER_KIND,
                nodeId: 'builder-1',
                rootless: true,
                privileged: false,
                hostNetwork: false,
                readonlyRootfs: true,
                noNewPrivileges: true,
                seccompProfile: 'RuntimeDefault',
                capabilitiesAdd: [],
                hostBinds: [],
                endpoint: 'unix:///run/deployer-builder/worker-1.sock',
                env: { BUILDKIT_PROGRESS: 'plain' },
            })
        ).not.toThrow()
    })

    it('refuses control credentials, sockets, privileged/root/host settings and writable rootfs', () => {
        const cases: readonly [string, Record<string, unknown>][] = [
            ['privileged', { privileged: true }],
            ['root', { user: '0:0' }],
            ['root user', { runsAsRoot: true }],
            ['rootless false', { rootless: false }],
            ['host network', { hostNetwork: true }],
            ['host network mode', { networkMode: 'host' }],
            ['host binds', { hostBinds: ['/etc:/host-etc'] }],
            ['writable rootfs', { writableRootfs: true }],
            ['readonly false', { readonlyRootfs: false }],
            ['added caps', { addedCapabilities: ['SYS_ADMIN'] }],
            ['docker socket path', { endpoint: 'unix:///var/run/docker.sock' }],
            [
                'deployer node socket',
                { endpoint: 'unix:///run/deployer-node/admin.sock' },
            ],
            ['docker socket flag', { dockerSocket: true }],
            [
                'docker host env',
                { env: { DOCKER_HOST: 'unix:///var/run/docker.sock' } },
            ],
            ['database url', { env: { DATABASE_URL: 'postgres://control' } }],
            ['platform secret', { platformSecret: 'secret' }],
            ['swarm credential', { swarmCredential: 'swarm-token' }],
            ['join token', { joinToken: 'join-token' }],
            ['control credentials', { controlCredentials: { token: 'x' } }],
            ['socket mounts', { socketMounts: ['/var/run/docker.sock'] }],
        ]
        for (const [name, spec] of cases) {
            expect(
                () =>
                    assertBuilderIsolation({
                        memberKind: BUILDER_MEMBER_KIND,
                        nodeId: 'builder-1',
                        rootless: true,
                        ...spec,
                    }),
                name
            ).toThrow(BuildWorkerIsolationViolation)
        }
    })

    it('normalizes builder capabilities deterministically and refuses unknown values', () => {
        expect(
            normalizeBuilderCapabilities([
                ' SBOM ',
                'buildkit-rootless',
                'sbom',
            ])
        ).toEqual(['buildkit-rootless', 'sbom'])
        expect(() => normalizeBuilderCapabilities(['root-shell'])).toThrow(
            BuildWorkerIsolationViolation
        )
    })
})

describe('build egress policy', () => {
    it('normalizes an allowlist of hosts and CIDRs with bounded ports', () => {
        const policy = validateBuildEgressPolicy({
            allowlist: [
                { host: 'GitHub.com', ports: [443, 22, 443] },
                { cidr: '203.0.113.0/24', port: 443 },
            ],
        })
        expect(policy.mode).toBe('allowlist')
        expect(policy.allowlist).toHaveLength(2)
        expect(
            policy.allowlist.find((entry) => entry.host === 'github.com')
        ).toMatchObject({
            host: 'github.com',
            ports: [22, 443],
            protocol: 'tcp',
        })
        expect(
            policy.allowlist.find((entry) => entry.cidr === '203.0.113.0/24')
        ).toMatchObject({
            cidr: '203.0.113.0/24',
            ports: [443],
        })
        expect(buildEgressPolicyHash(policy)).toMatch(/^[0-9a-f]{64}$/)
    })

    it('refuses wildcard, metadata, loopback, private and control-plane destinations unless explicit', () => {
        const invalid: readonly unknown[] = [
            { allowlist: [{ host: '*', ports: [443] }] },
            { allowlist: [{ host: '*.github.com', ports: [443] }] },
            { allowlist: [{ cidr: '0.0.0.0/0', ports: [443] }] },
            { allowlist: [{ cidr: '::/0', ports: [443] }] },
            { allowlist: [{ host: '169.254.169.254', ports: [80] }] },
            { allowlist: [{ host: 'metadata.google.internal', ports: [80] }] },
            { allowlist: [{ cidr: '169.254.0.0/16', ports: [80] }] },
            { allowlist: [{ host: 'localhost', ports: [443] }] },
            { allowlist: [{ host: '127.0.0.1', ports: [443] }] },
            { allowlist: [{ host: '10.0.0.5', ports: [443] }] },
            { allowlist: [{ cidr: '192.168.1.0/24', ports: [443] }] },
            { allowlist: [{ host: 'host.docker.internal', ports: [443] }] },
            { allowlist: [{ host: 'deployer-api.internal', ports: [443] }] },
            { allowlist: [{ host: 'github.com', ports: [0] }] },
            { allowlist: [{ host: 'github.com', ports: [65_536] }] },
            { allowlist: [{ host: 'github.com', cidr: '203.0.113.0/24' }] },
            {
                allowlist: Array.from({ length: 33 }, (_, index) => ({
                    host: `registry-${String(index)}.example.com`,
                })),
            },
        ]
        for (const policy of invalid) {
            expect(
                () => validateBuildEgressPolicy(policy as never),
                JSON.stringify(policy).slice(0, 120)
            ).toThrow(BuildEgressPolicyInvalid)
        }
        expect(() =>
            validateBuildEgressPolicy({
                allowlist: [{ cidr: '169.254.0.0/16', ports: [80] }],
                allowPrivateRanges: true,
            })
        ).toThrow(BuildEgressPolicyInvalid)
        expect(
            validateBuildEgressPolicy({
                allowlist: [{ host: '10.0.0.5', ports: [443] }],
                allowPrivateRanges: true,
            }).allowlist[0]?.host
        ).toBe('10.0.0.5')
        expect(
            validateBuildEgressPolicy({
                allowlist: [{ host: 'localhost', ports: [443] }],
                allowLoopback: true,
            }).allowlist[0]?.host
        ).toBe('localhost')
    })
})

describe('build attestation', () => {
    const statementInput = {
        buildAttemptId: 'attempt-1',
        jobId: '11111111-1111-4111-8111-111111111111',
        workerNodeId: 'builder-node-1',
        imageDigest: IMAGE_DIGEST,
        sourceDigest: 'git:abc123',
        builderVersion: 'buildkit:v0.16.0',
        startedAt: '2026-12-16T10:00:00.000Z',
        finishedAt: '2026-12-16T10:01:00.000Z',
        egressPolicyHash: 'd'.repeat(64),
    } as const
    const statement = buildAttestationStatement(statementInput)

    it('canonicalizes the statement, signs with Ed25519 and verifies bindings', () => {
        const signed = signBuildAttestation(statement, {
            signerKeyId: 'builder-key-1',
            privateKeyPem: PRIVATE_KEY_PEM,
            publicKeyPem: PUBLIC_KEY_PEM,
            signedAt: '2026-12-16T10:01:01.000Z',
        })
        expect(signed.statementHash).toBe(
            buildAttestationStatementHash(statement)
        )
        expect(signed.statementHash).toBe(sha256Hex(canonicalJson(statement)))
        expect(signed.signerPublicKey).toBe(PUBLIC_KEY_PEM)
        const verified = verifyBuildAttestation(signed, {
            buildAttemptId: statement.buildAttemptId,
            jobId: statement.jobId,
            workerNodeId: statement.workerNodeId,
            imageDigest: statement.imageDigest,
            egressPolicyHash: statement.egressPolicyHash,
            signerKeyId: 'builder-key-1',
        })
        expect(verified).toEqual(statement)
    })

    it('refuses tampered statements, hashes, signatures and mismatched bindings', () => {
        const signed = signBuildAttestation(statement, {
            signerKeyId: 'builder-key-1',
            privateKeyPem: PRIVATE_KEY_PEM,
            publicKeyPem: PUBLIC_KEY_PEM,
            signedAt: '2026-12-16T10:01:01.000Z',
        })
        expect(() =>
            verifyBuildAttestation({
                ...signed,
                statement: { ...signed.statement, builderVersion: 'tampered' },
            })
        ).toThrow(BuildAttestationInvalid)
        expect(() =>
            verifyBuildAttestation({
                ...signed,
                statementHash: 'e'.repeat(64),
            })
        ).toThrow(BuildAttestationInvalid)
        expect(() =>
            verifyBuildAttestation({
                ...signed,
                signature: signed.signature.slice(0, -2) + 'AA',
            })
        ).toThrow(BuildAttestationInvalid)
        expect(() =>
            verifyBuildAttestation(signed, {
                jobId: '99999999-9999-4999-8999-999999999999',
            })
        ).toThrow(BuildAttestationInvalid)
        expect(() =>
            verifyBuildAttestation(signed, {
                imageDigest: OTHER_IMAGE_DIGEST,
            })
        ).toThrow(BuildAttestationInvalid)
        expect(() =>
            verifyBuildAttestation(signed, {
                workerNodeId: 'other-node',
            })
        ).toThrow(BuildAttestationInvalid)
        expect(() =>
            verifyBuildAttestation(signed, {
                egressPolicyHash: 'f'.repeat(64),
            })
        ).toThrow(BuildAttestationInvalid)
        expect(() =>
            buildAttestationStatement({
                ...statementInput,
                imageDigest: 'ghcr.io/acme/api:latest',
            })
        ).toThrow(BuildAttestationInvalid)
        expect(() =>
            buildAttestationStatement({
                ...statementInput,
                finishedAt: '2026-12-16T09:59:00.000Z',
            })
        ).toThrow(BuildAttestationInvalid)
    })
})

describe('builder worker selection', () => {
    it('selects deterministically by load, capacity, node and id', () => {
        const selected = selectBuilderWorker(
            [
                worker({ id: 'busy', activeJobs: 1 }),
                worker({ id: 'free-b', nodeId: 'node-b', maxJobs: 2 }),
                worker({ id: 'free-a', nodeId: 'node-a', maxJobs: 4 }),
                worker({ id: 'draining', status: 'draining' }),
                worker({ id: 'other-org', organizationId: 'org-b' }),
            ],
            {
                organizationId: 'org-a',
                requiredCapabilities: ['buildkit-rootless', 'attestation-sign'],
                labels: { 'deployer.region': 'eu-1' },
                region: 'eu-1',
            }
        )
        expect(selected.id).toBe('free-a')
    })

    it('refuses with the missing capability or capacity reason when none is eligible', () => {
        expect(() =>
            selectBuilderWorker(
                [
                    worker({
                        id: 'w',
                        capabilities: ['buildkit-rootless'],
                    }),
                ],
                {
                    organizationId: 'org-a',
                    requiredCapabilities: ['sbom'],
                }
            )
        ).toThrow(BuildWorkerCapabilityMissing)
        try {
            selectBuilderWorker(
                [worker({ id: 'w', capabilities: ['buildkit-rootless'] })],
                { organizationId: 'org-a', requiredCapabilities: ['sbom'] }
            )
        } catch (error) {
            expect(error).toBeInstanceOf(BuildWorkerCapabilityMissing)
            expect(
                (error as BuildWorkerCapabilityMissing).missingCapabilities
            ).toEqual(['sbom'])
        }
        try {
            selectBuilderWorker(
                [worker({ id: 'w', activeJobs: 2, maxJobs: 2 })],
                { organizationId: 'org-a' }
            )
            throw new Error('expected refusal')
        } catch (error) {
            expect(error).toBeInstanceOf(BuildWorkerUnavailable)
            expect((error as BuildWorkerUnavailable).code).toBe(
                'capacity_exhausted'
            )
        }
        expect(() =>
            selectBuilderWorker([worker({ id: 'w', status: 'revoked' })], {
                organizationId: 'org-a',
            })
        ).toThrow(BuildWorkerUnavailable)
        expect(() =>
            selectBuilderWorker([worker({ id: 'w', rootless: false })], {
                organizationId: 'org-a',
            })
        ).toThrow(BuildWorkerUnavailable)
    })
})

describe('build job dispatch planning', () => {
    const job = {
        id: 'job-1',
        organizationId: 'org-a',
        status: 'queued',
        attempts: 0,
        priority: 5,
    }
    const builder = {
        id: 'worker-1',
        organizationId: 'org-a',
        nodeId: 'builder-node-1',
        status: 'online',
        rootless: true,
        maxJobs: 2,
        activeJobs: 0,
    }

    it('plans a bounded lease with attempt increment', () => {
        const plan = planBuildJobDispatch(job, builder, {
            now: new Date('2026-12-16T10:00:00.000Z'),
            leaseMs: 60_000,
            leaseOwner: 'lease-1',
        })
        expect(plan).toMatchObject({
            jobId: 'job-1',
            workerId: 'worker-1',
            workerNodeId: 'builder-node-1',
            leaseOwner: 'lease-1',
            attempt: 1,
            status: 'dispatched',
            leaseExpiresAt: '2026-12-16T10:01:00.000Z',
        })
        expect(
            planBuildJobDispatch(job, builder, {
                now: new Date('2026-12-16T10:00:00.000Z'),
                leaseMs: 60_000,
            }).leaseOwner
        ).toBe('worker:worker-1')
    })

    it('refuses terminal jobs, unavailable workers, exhausted attempts and invalid leases', () => {
        for (const status of ['succeeded', 'failed', 'cancelled']) {
            expect(() =>
                planBuildJobDispatch({ ...job, status }, builder)
            ).toThrow(BuildSandboxDispatchRefused)
        }
        for (const status of ['draining', 'revoked', 'offline']) {
            expect(() =>
                planBuildJobDispatch(job, { ...builder, status })
            ).toThrow(BuildSandboxDispatchRefused)
        }
        expect(() =>
            planBuildJobDispatch({ ...job, attempts: 5 }, builder)
        ).toThrow(BuildSandboxDispatchRefused)
        expect(() =>
            planBuildJobDispatch(job, builder, {
                leaseMs: 10,
            })
        ).toThrow(BuildSandboxDispatchRefused)
        expect(() =>
            planBuildJobDispatch(job, { ...builder, organizationId: 'org-b' })
        ).toThrow(BuildSandboxDispatchRefused)
        expect(() =>
            planBuildJobDispatch(job, { ...builder, activeJobs: 2, maxJobs: 2 })
        ).toThrow(BuildSandboxDispatchRefused)
    })

    it('verifies an active lease owner and refuses lost or expired leases', () => {
        const now = new Date('2026-12-16T10:00:30.000Z')
        expect(() =>
            assertJobLeaseHeld(
                {
                    id: 'job-1',
                    status: 'dispatched',
                    leaseOwner: 'lease-1',
                    leaseExpiresAt: new Date('2026-12-16T10:01:00.000Z'),
                    attempts: 1,
                },
                'lease-1',
                now
            )
        ).not.toThrow()
        for (const lease of [
            {
                leaseOwner: 'other-owner',
                leaseExpiresAt: new Date('2026-12-16T10:01:00.000Z'),
                status: 'dispatched',
            },
            {
                leaseOwner: 'lease-1',
                leaseExpiresAt: new Date('2026-12-16T10:00:00.000Z'),
                status: 'dispatched',
            },
            {
                leaseOwner: 'lease-1',
                leaseExpiresAt: null,
                status: 'dispatched',
            },
            {
                leaseOwner: 'lease-1',
                leaseExpiresAt: new Date('2026-12-16T10:01:00.000Z'),
                status: 'succeeded',
            },
        ]) {
            expect(() =>
                assertJobLeaseHeld(
                    { id: 'job-1', attempts: 1, ...lease },
                    'lease-1',
                    now
                )
            ).toThrow(BuildJobLeaseLost)
        }
    })
})
