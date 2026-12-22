import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import {
    InstallRuntimeError,
    installRuntimeEnv,
    parseInstallRuntimeOptions,
} from './install-runtime'
import { ensureInstallEnv, installEnvValue } from './install-state'

const dirs: string[] = []
afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true })
    }
})

describe('install runtime door flags', () => {
    it('defaults to enabled and writes the runtime door env', () => {
        const options = parseInstallRuntimeOptions()
        expect(options).toMatchObject({ enabled: true, uid: 1001, gid: 1001 })
        expect(installRuntimeEnv(options)).toEqual({
            NODE_AGENT_RUNTIME_ENABLED: 'true',
            NODE_AGENT_RUNTIME_SOCKET: '/run/deployer-runtime/runtime.sock',
            NODE_AGENT_RUNTIME_VOLUME: 'deployer-node-runtime',
            NODE_AGENT_RUNTIME_TOKEN_PATH: '/run/deployer-runtime-token/token',
            NODE_AGENT_SOCKET_UID: '1001',
            NODE_AGENT_SOCKET_GID: '1001',
        })
    })

    it('can opt out of the runtime door with runtime: false', () => {
        const options = parseInstallRuntimeOptions({ runtime: false })
        expect(options).toMatchObject({ enabled: false, uid: 1001, gid: 1001 })
        expect(installRuntimeEnv(options)).toEqual({})
    })

    it('parses --runtime with default non-root ownership and emits door env', () => {
        const options = parseInstallRuntimeOptions({ runtime: true })
        expect(options).toEqual({
            enabled: true,
            uid: 1001,
            gid: 1001,
            socketPath: '/run/deployer-runtime/runtime.sock',
            volumeName: 'deployer-node-runtime',
            tokenPath: '/run/deployer-runtime-token/token',
            socketMode: '0660',
            tokenMode: '0400',
        })
        expect(installRuntimeEnv(options)).toEqual({
            NODE_AGENT_RUNTIME_ENABLED: 'true',
            NODE_AGENT_RUNTIME_SOCKET: '/run/deployer-runtime/runtime.sock',
            NODE_AGENT_RUNTIME_VOLUME: 'deployer-node-runtime',
            NODE_AGENT_RUNTIME_TOKEN_PATH: '/run/deployer-runtime-token/token',
            NODE_AGENT_SOCKET_UID: '1001',
            NODE_AGENT_SOCKET_GID: '1001',
        })
    })

    it('accepts explicit non-root uid/gid and refuses root, partial, invalid values', () => {
        expect(
            parseInstallRuntimeOptions({
                runtime: true,
                runtimeUid: '1000',
                runtimeGid: '2000',
            })
        ).toMatchObject({ uid: 1000, gid: 2000 })
        for (const input of [
            { runtime: true, runtimeUid: '0', runtimeGid: '0' },
            { runtime: true, runtimeUid: '1000' },
            { runtime: true, runtimeUid: 'root', runtimeGid: '1000' },
            {
                runtime: false,
                runtimeUid: '1000',
                runtimeGid: '1000',
            },
            {
                runtime: true,
                socketPath: '/run/deployer-node/agent.sock',
            },
            {
                runtime: true,
                socketPath: '/run/deployer-runtime/../etc/x.sock',
            },
            {
                runtime: true,
                tokenPath: '/run/deployer-runtime/token',
            },
            {
                runtime: true,
                tokenPath: '/run/deployer-runtime-token',
            },
        ]) {
            expect(() => parseInstallRuntimeOptions(input)).toThrow(
                InstallRuntimeError
            )
        }
    })

    it('appends runtime env keys to the deployment env file without rewriting existing keys', () => {
        const dir = mkdtempSync(join(tmpdir(), 'deployer-install-runtime-'))
        dirs.push(dir)
        const envFile = join(dir, '.env')
        const runtimeEnv = installRuntimeEnv(
            parseInstallRuntimeOptions({
                runtime: true,
                runtimeUid: '1000',
                runtimeGid: '2000',
            })
        )
        const result = ensureInstallEnv({ envFile, env: {}, runtimeEnv })
        expect(result.written).toEqual(
            expect.arrayContaining([
                'NODE_AGENT_RUNTIME_ENABLED',
                'NODE_AGENT_RUNTIME_SOCKET',
                'NODE_AGENT_RUNTIME_VOLUME',
                'NODE_AGENT_RUNTIME_TOKEN_PATH',
                'NODE_AGENT_SOCKET_UID',
                'NODE_AGENT_SOCKET_GID',
            ])
        )
        const text = readFileSync(envFile, 'utf8')
        expect(installEnvValue(text, 'NODE_AGENT_RUNTIME_ENABLED')).toBe('true')
        expect(installEnvValue(text, 'NODE_AGENT_SOCKET_UID')).toBe('1000')
        expect(installEnvValue(text, 'NODE_AGENT_SOCKET_GID')).toBe('2000')
        // Re-running keeps every existing byte and adds nothing.
        const second = ensureInstallEnv({ envFile, env: {}, runtimeEnv })
        expect(second.written).toEqual([])
        expect(readFileSync(envFile, 'utf8')).toBe(text)
    })
})
