import { describe, expect, it } from 'vitest'

import {
    ENGINE_BROKER_CAPABILITIES,
    ENGINE_BROKER_VERBS,
} from '@deployer/node-agent-contracts/node/engine-broker'

import {
    ENGINE_BROKER_CAPABILITY_VERBS,
    boundEngineBrokerContainerSummary,
    boundEngineBrokerContainers,
    boundEngineBrokerExecResult,
    boundEngineBrokerLogOutput,
    buildEngineBrokerContainerSpec,
    containsEngineBrokerSocketReference,
    engineBrokerRequestHash,
    truncateEngineBrokerUtf8,
    validateEngineBrokerRequest,
    verifyEngineBrokerContainerSpec,
} from './engine-broker.rules'

const DIGEST = `registry.example/app@sha256:${'a'.repeat(64)}`

const createRequest = (overrides: Record<string, unknown> = {}) => ({
    capability: 'containers.lifecycle' as const,
    verb: 'createContainer' as const,
    name: 'deployer-web',
    image: DIGEST,
    command: ['/app/server'],
    env: { NODE_ENV: 'production' },
    labels: { 'deployer.service': 'web' },
    user: { uid: 1000, gid: 1000 },
    networkMode: 'deployer-overlay',
    pidsLimit: 128,
    memoryBytes: 268_435_456,
    nanoCpus: 500_000_000,
    ...overrides,
})

const validRequests = () => [
    { capability: 'containers.read', verb: 'inspectContainer', name: 'web-1' },
    { capability: 'containers.read', verb: 'listContainers' },
    {
        capability: 'containers.logs',
        verb: 'logs',
        idOrName: 'web-1',
        tail: 100,
        sinceSeconds: 100,
        timestamps: true,
        maxBytes: 4_096,
    },
    {
        capability: 'containers.exec',
        verb: 'exec',
        idOrName: 'web-1',
        command: ['id'],
        timeoutMs: 1_000,
        maxOutputBytes: 1_024,
    },
    createRequest(),
    {
        capability: 'containers.lifecycle',
        verb: 'startContainer',
        id: 'web-1',
    },
    {
        capability: 'containers.lifecycle',
        verb: 'removeContainer',
        id: 'web-1',
    },
    { capability: 'images.read', verb: 'imageExists', image: DIGEST },
    { capability: 'images.pull', verb: 'pullImage', image: DIGEST },
    {
        capability: 'networks.read',
        verb: 'networkExists',
        name: 'deployer-overlay',
    },
    { capability: 'networks.read', verb: 'listNetworks' },
    { capability: 'swarm.read', verb: 'swarmNodeId' },
    { capability: 'swarm.read', verb: 'listServices' },
    { capability: 'swarm.read', verb: 'listTasks', service: 'deployer_web' },
]

describe('engine broker capability catalogue', () => {
    it('maps every capability to narrow allowlisted verbs', () => {
        expect(Object.keys(ENGINE_BROKER_CAPABILITY_VERBS).sort()).toEqual(
            [...ENGINE_BROKER_CAPABILITIES].sort()
        )
        for (const capability of ENGINE_BROKER_CAPABILITIES) {
            const verbs = ENGINE_BROKER_CAPABILITY_VERBS[capability]
            expect(verbs.length).toBeGreaterThan(0)
            for (const verb of verbs) {
                expect(ENGINE_BROKER_VERBS).toContain(verb)
            }
        }
        expect(ENGINE_BROKER_CAPABILITY_VERBS['containers.read']).toEqual([
            'inspectContainer',
            'listContainers',
        ])
        expect(ENGINE_BROKER_CAPABILITY_VERBS['containers.exec']).toEqual([
            'exec',
        ])
    })

    it('accepts every valid allowlisted request', () => {
        for (const request of validRequests()) {
            const result = validateEngineBrokerRequest(request)
            expect(result.ok, JSON.stringify(request)).toBe(true)
        }
    })

    it('rejects unknown verbs, capability/verb mismatches and malformed input', () => {
        const unknown = validateEngineBrokerRequest({
            capability: 'containers.read',
            verb: 'runRawDocker',
            name: 'web-1',
        })
        expect(unknown).toMatchObject({ ok: false, code: 'unknown_verb' })

        const mismatch = validateEngineBrokerRequest({
            capability: 'containers.read',
            verb: 'createContainer',
            name: 'web-1',
        })
        expect(mismatch).toMatchObject({
            ok: false,
            code: 'unsupported_verb',
        })

        expect(validateEngineBrokerRequest(null)).toMatchObject({
            ok: false,
            code: 'invalid_request',
        })
        expect(
            validateEngineBrokerRequest({
                capability: 'not-a-capability',
                verb: 'listContainers',
            })
        ).toMatchObject({ ok: false, code: 'invalid_request' })
    })

    it('rejects raw Docker specs, socket mounts, identity/grant fields and socket references', () => {
        const forbiddenExtras: Record<string, unknown>[] = [
            { HostConfig: { Privileged: true } },
            {
                hostConfig: {
                    Binds: ['/var/run/docker.sock:/var/run/docker.sock'],
                },
            },
            { binds: ['/var/run/docker.sock:/var/run/docker.sock'] },
            { mounts: [{ source: '/', target: '/host' }] },
            { privileged: true },
            { organizationId: 'org-other' },
            { callerId: 'runtime' },
            { grant: { capability: 'containers.lifecycle' } },
            { dockerSocket: '/var/run/docker.sock' },
            { rawSpec: { Image: 'nginx' } },
        ]
        for (const extra of forbiddenExtras) {
            const result = validateEngineBrokerRequest(createRequest(extra))
            expect(result.ok, JSON.stringify(extra)).toBe(false)
        }
        const socketEnv = validateEngineBrokerRequest(
            createRequest({
                env: { DOCKER_HOST: 'unix:///var/run/docker.sock' },
            })
        )
        expect(socketEnv).toMatchObject({ ok: false, code: 'invalid_request' })
        expect(
            containsEngineBrokerSocketReference({
                nested: { value: 'unix:///var/run/docker.sock' },
            })
        ).toBe(true)
    })

    it('rejects non-digest images, root users, privileged/host networking and unbounded resources', () => {
        expect(
            validateEngineBrokerRequest(
                createRequest({ image: 'nginx:latest' })
            )
        ).toMatchObject({ ok: false, code: 'invalid_request' })
        for (const user of [
            { uid: 0, gid: 1000 },
            { uid: 1000, gid: 0 },
            { uid: -1, gid: 1000 },
        ]) {
            expect(
                validateEngineBrokerRequest(createRequest({ user }))
            ).toMatchObject({ ok: false, code: 'invalid_request' })
        }
        for (const networkMode of [
            'host',
            'bridge',
            'default',
            'container:abc',
        ]) {
            expect(
                validateEngineBrokerRequest(createRequest({ networkMode }))
            ).toMatchObject({ ok: false, code: 'invalid_request' })
        }
        expect(
            validateEngineBrokerRequest(createRequest({ pidsLimit: 65_537 }))
        ).toMatchObject({ ok: false, code: 'invalid_request' })
        expect(
            validateEngineBrokerRequest(
                createRequest({ memoryBytes: 1_099_511_627_777 })
            )
        ).toMatchObject({ ok: false, code: 'invalid_request' })
        expect(
            validateEngineBrokerRequest(
                createRequest({ nanoCpus: 64_000_000_001 })
            )
        ).toMatchObject({ ok: false, code: 'invalid_request' })

        const envTooLarge = Object.fromEntries(
            Array.from({ length: 65 }, (_, index) => [`K${String(index)}`, 'v'])
        )
        expect(
            validateEngineBrokerRequest(createRequest({ env: envTooLarge }))
        ).toMatchObject({ ok: false, code: 'invalid_request' })
        const labelsTooLarge = Object.fromEntries(
            Array.from({ length: 33 }, (_, index) => [`l${String(index)}`, 'v'])
        )
        expect(
            validateEngineBrokerRequest(
                createRequest({ labels: labelsTooLarge })
            )
        ).toMatchObject({ ok: false, code: 'invalid_request' })
    })

    it('builds only a hardened container spec without host binds, sockets, ports or privileges', () => {
        const result = validateEngineBrokerRequest(createRequest())
        expect(result.ok).toBe(true)
        if (!result.ok) return
        const request = result.request
        if (request.verb !== 'createContainer') return
        const built = buildEngineBrokerContainerSpec(request)
        expect(built.ok).toBe(true)
        if (!built.ok) return
        const spec = built.spec
        expect(spec.Image).toBe(DIGEST)
        expect(spec.User).toBe('1000:1000')
        expect(spec.HostConfig).toMatchObject({
            NetworkMode: 'deployer-overlay',
            CapDrop: ['ALL'],
            CapAdd: [],
            SecurityOpt: ['no-new-privileges=true'],
            ReadonlyRootfs: true,
            Privileged: false,
            PublishAllPorts: false,
            PortBindings: {},
            Tmpfs: { '/tmp': 'rw,noexec,nosuid,nodev,size=64m' },
        })
        expect(spec.HostConfig).not.toHaveProperty('Binds')
        expect(spec.HostConfig).not.toHaveProperty('Mounts')
        expect(JSON.stringify(spec)).not.toContain('docker.sock')
        expect(verifyEngineBrokerContainerSpec(spec)).toEqual({ ok: true })

        const privileged = {
            ...spec,
            HostConfig: {
                ...spec.HostConfig,
                Privileged: true as unknown as false,
            },
        }
        expect(verifyEngineBrokerContainerSpec(privileged)).toMatchObject({
            ok: false,
            field: 'privileged',
        })
        const bound = {
            ...spec,
            HostConfig: {
                ...spec.HostConfig,
                Binds: ['/var/run/docker.sock:/var/run/docker.sock'],
            },
        } as unknown as typeof spec
        expect(verifyEngineBrokerContainerSpec(bound)).toMatchObject({
            ok: false,
            field: 'mounts',
        })
    })

    it('allows only allowlisted exec commands and caps timeout/output', () => {
        for (const command of [
            ['id'],
            ['hostname'],
            ['uname', '-a'],
            ['node', '--version'],
            ['cat', '/etc/os-release'],
        ]) {
            expect(
                validateEngineBrokerRequest({
                    capability: 'containers.exec',
                    verb: 'exec',
                    idOrName: 'web-1',
                    command,
                }).ok
            ).toBe(true)
        }
        for (const command of [
            ['sh', '-c', 'id'],
            ['rm', '-rf', '/'],
            ['curl', 'http://169.254.169.254'],
            ['id;cat', '/etc/shadow'],
            ['cat', '/etc/passwd'],
        ]) {
            expect(
                validateEngineBrokerRequest({
                    capability: 'containers.exec',
                    verb: 'exec',
                    idOrName: 'web-1',
                    command,
                })
            ).toMatchObject({ ok: false, code: 'invalid_request' })
        }
        expect(
            validateEngineBrokerRequest({
                capability: 'containers.exec',
                verb: 'exec',
                idOrName: 'web-1',
                command: ['id'],
                timeoutMs: 30_001,
            })
        ).toMatchObject({ ok: false, code: 'invalid_request' })
        expect(
            validateEngineBrokerRequest({
                capability: 'containers.exec',
                verb: 'exec',
                idOrName: 'web-1',
                command: ['id'],
                maxOutputBytes: 16_385,
            })
        ).toMatchObject({ ok: false, code: 'invalid_request' })
    })

    it('bounds logs requests and rejects follow streams', () => {
        expect(
            validateEngineBrokerRequest({
                capability: 'containers.logs',
                verb: 'logs',
                idOrName: 'web-1',
                tail: 1_001,
            })
        ).toMatchObject({ ok: false, code: 'invalid_request' })
        expect(
            validateEngineBrokerRequest({
                capability: 'containers.logs',
                verb: 'logs',
                idOrName: 'web-1',
                maxBytes: 65_537,
            })
        ).toMatchObject({ ok: false, code: 'invalid_request' })
        expect(
            validateEngineBrokerRequest({
                capability: 'containers.logs',
                verb: 'logs',
                idOrName: 'web-1',
                follow: true,
            })
        ).toMatchObject({ ok: false, code: 'invalid_request' })
    })
})

describe('engine broker output bounds and request hash', () => {
    it('caps container list and summary output', () => {
        const containers = Array.from({ length: 1_005 }, (_, index) => ({
            id: `container-${String(index)}`,
            names: [`name-${String(index)}`],
            labels: {},
            running: true,
        }))
        expect(boundEngineBrokerContainers(containers)).toHaveLength(1_000)
        const summary = boundEngineBrokerContainerSummary({
            id: 'a'.repeat(300),
            running: true,
            labels: Object.fromEntries(
                Array.from({ length: 40 }, (_, index) => [
                    `label${String(index)}`,
                    'v'.repeat(3_000),
                ])
            ),
            networks: ['net'],
            networkAddresses: { net: ['10.0.0.1'] },
            publishedPorts: ['80/tcp'],
            health: 'none',
            healthcheckCommand: null,
            healthLog: null,
        })
        expect(summary.id).toHaveLength(256)
        expect(Object.keys(summary.labels)).toHaveLength(32)
        expect(Object.values(summary.labels)[0]).toHaveLength(2_048)
    })

    it('caps exec and log output using UTF-8 byte bounds', () => {
        const exec = boundEngineBrokerExecResult(
            {
                exitCode: 0,
                output: 'é'.repeat(100),
                timedOut: false,
            },
            10
        )
        expect(Buffer.byteLength(exec.output, 'utf8')).toBeLessThanOrEqual(10)
        expect(exec.truncated).toBe(true)
        expect(truncateEngineBrokerUtf8('abcdef', 4)).toEqual({
            value: 'abcd',
            bytes: 4,
            truncated: true,
        })

        const frames = (async function* () {
            await Promise.resolve()
            yield { stream: 'stdout' as const, line: 'first line' }
            yield { stream: 'stdout' as const, line: 'second line' }
            yield { stream: 'stdout' as const, line: 'third line' }
        })()
        return boundEngineBrokerLogOutput(frames, 12).then((result) => {
            expect(result.truncated).toBe(true)
            expect(result.bytes).toBeLessThanOrEqual(12)
            expect(
                Buffer.byteLength(result.output, 'utf8')
            ).toBeLessThanOrEqual(12)
        })
    })

    it('produces a stable sha256 request hash independent of object key order', () => {
        const first = engineBrokerRequestHash({
            capability: 'containers.read',
            verb: 'inspectContainer',
            name: 'web-1',
        })
        const second = engineBrokerRequestHash({
            name: 'web-1',
            verb: 'inspectContainer',
            capability: 'containers.read',
        })
        expect(first).toBe(second)
        expect(first).toMatch(/^[0-9a-f]{64}$/)
        expect(first).not.toBe(
            engineBrokerRequestHash({
                capability: 'containers.read',
                verb: 'inspectContainer',
                name: 'web-2',
            })
        )
    })
})
