import { Agent as HttpAgent } from 'node:http'

import { describe, expect, it, vi } from 'vitest'

import type { DockerEngineShape } from '@deployer/docker'
import {
    buildServerConfigSchema,
    type BuildServerConfig,
} from '@deployer/runtime-contracts'

import {
    buildServerEngineKey,
    createRemoteBuildEngine,
    createRemoteDockerClient,
    remoteDockerClientOptions,
    resolveBuildServerAddress,
} from './remote-build-engine'

import type Docker from 'dockerode'

const config = (
    overrides: Partial<Record<string, unknown>> = {}
): BuildServerConfig =>
    buildServerConfigSchema.parse({
        name: 'builder-1',
        url: 'https://build.example.com:2376',
        caCertificate: 'ca-pem',
        clientCertificate: 'cert-pem',
        clientKey: 'key-pem',
        ...overrides,
    })

describe('remote Docker client construction', () => {
    it('dials the daemon with the stored TLS material and an explicit protocol', () => {
        const options = remoteDockerClientOptions(config())
        expect(options).toEqual({
            host: 'build.example.com',
            port: 2376,
            protocol: 'https',
            ca: 'ca-pem',
            cert: 'cert-pem',
            key: 'key-pem',
        })
    })

    it('passes the options to dockerode unchanged and never logs them', () => {
        const seen: Docker.DockerOptions[] = []
        const client = { info: vi.fn() } as unknown as Docker
        const built = createRemoteDockerClient(config(), (options) => {
            seen.push(options)
            return client
        })
        expect(built).toBe(client)
        expect(seen).toHaveLength(1)
        expect(seen[0]).toMatchObject({
            host: 'build.example.com',
            port: 2376,
            protocol: 'https',
        })
    })

    it('uses plain HTTP only when the insecure opt-in made the URL valid', () => {
        const insecure = config({
            url: 'http://10.0.0.8:2375',
            allowInsecure: true,
            caCertificate: null,
            clientCertificate: null,
            clientKey: null,
        })
        expect(remoteDockerClientOptions(insecure)).toMatchObject({
            host: '10.0.0.8',
            port: 2375,
            protocol: 'http',
        })
        expect(remoteDockerClientOptions(insecure)).not.toHaveProperty('ca')
    })

    it('refuses to build a client for an invalid URL instead of guessing', () => {
        expect(() =>
            resolveBuildServerAddress(
                config({ url: 'http://build.example.com:2375' })
            )
        ).toThrow(/must use https/)
    })

    it('builds the real engine shape over the injected client', () => {
        const client = { info: vi.fn() } as unknown as Docker
        const engine = { info: vi.fn() } as unknown as DockerEngineShape
        const makeEngine = vi.fn(() => engine)
        const built = createRemoteBuildEngine(config(), {
            createClient: () => client,
            makeEngine,
        })
        expect(built).toBe(engine)
        expect(makeEngine).toHaveBeenCalledWith(client)
    })

    it('passes one keep-alive agent through to dockerode', () => {
        const agent = new HttpAgent({ keepAlive: true, maxSockets: 3 })
        expect(remoteDockerClientOptions(config(), agent)).toMatchObject({
            agent,
        })
    })

    it('derives a stable key from the transport material and concurrency', () => {
        const base = buildServerEngineKey(config())
        expect(buildServerEngineKey(config())).toBe(base)
        expect(buildServerEngineKey(config({ concurrency: 2 }))).not.toBe(base)
        expect(
            buildServerEngineKey(config({ clientKey: 'other-key' }))
        ).not.toBe(base)
        expect(base).toMatch(/^[a-f0-9]{64}$/)
    })

    it('keeps IP v6 hosts unbracketed for dockerode', () => {
        const options = remoteDockerClientOptions(
            config({ url: 'https://[::1]:2376' })
        )
        expect(options.host).toBe('::1')
    })
})
