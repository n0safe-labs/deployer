import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { RuntimeClient } from './client'
import {
    DEFAULT_TOKEN_FILE,
    readRuntimeEnvironment,
    resolveRuntimeOptions,
} from './options'
import { FakeRuntimeAgent } from './testing/fake-agent'

const agents: FakeRuntimeAgent[] = []
const clients: RuntimeClient[] = []
const tempDirs: string[] = []

afterEach(async () => {
    await Promise.all(clients.map((client) => client.close()))
    clients.length = 0
    await Promise.all(agents.map((agent) => agent.close()))
    agents.length = 0
    for (const directory of tempDirs) {
        rmSync(directory, { recursive: true, force: true })
    }
    tempDirs.length = 0
    vi.unstubAllEnvs()
})

function tokenDirectory(): string {
    const directory = mkdtempSync(join(tmpdir(), 'runtime-sdk-token-env-'))
    tempDirs.push(directory)
    return directory
}

async function startAgent(): Promise<FakeRuntimeAgent> {
    const agent = await FakeRuntimeAgent.start({ token: null })
    agents.push(agent)
    return agent
}

function makeClient(
    agent: FakeRuntimeAgent,
    options: Partial<ConstructorParameters<typeof RuntimeClient>[0]> = {}
): RuntimeClient {
    const client = new RuntimeClient({
        socketPath: agent.socketPath,
        ...options,
    })
    clients.push(client)
    return client
}

describe('DEPLOYER_RUNTIME_TOKEN_FILE', () => {
    it('defaults to the dedicated token mount path', () => {
        expect(DEFAULT_TOKEN_FILE).toBe('/run/deployer-runtime-token/token')
    })

    it('reads the token file path from the environment', () => {
        expect(
            readRuntimeEnvironment({
                DEPLOYER_RUNTIME_TOKEN_FILE:
                    '  /run/deployer-runtime-token/token  ',
            }).tokenFile
        ).toBe('/run/deployer-runtime-token/token')
        expect(readRuntimeEnvironment({}).tokenFile).toBeUndefined()
    })

    it('uses the env token file when no option is given', () => {
        const resolved = resolveRuntimeOptions(
            {},
            {
                DEPLOYER_RUNTIME_TOKEN_FILE:
                    '/run/deployer-runtime-token/token',
            }
        )
        expect(resolved.tokenFile).toBe('/run/deployer-runtime-token/token')
    })

    it('prefers an explicit tokenFile option over the env', () => {
        const resolved = resolveRuntimeOptions(
            { tokenFile: '/tmp/explicit-token' },
            { DEPLOYER_RUNTIME_TOKEN_FILE: '/tmp/env-token' }
        )
        expect(resolved.tokenFile).toBe('/tmp/explicit-token')
    })

    it('falls back to the default when env and option are blank', () => {
        const resolved = resolveRuntimeOptions(
            {},
            { DEPLOYER_RUNTIME_TOKEN_FILE: '   ' }
        )
        expect(resolved.tokenFile).toBe(DEFAULT_TOKEN_FILE)
    })

    it('reads the env token file through the client and re-reads rotation', async () => {
        // Rotation overlap (`DEPLOYER_RUNTIME_TOKEN_FILE_PREVIOUS`) is retained
        // by the writer; the SDK reads only the current token file per call.
        const agent = await startAgent()
        const tokenFile = join(tokenDirectory(), 'token')
        writeFileSync(tokenFile, 'first-token\n')
        vi.stubEnv('DEPLOYER_RUNTIME_TOKEN', 'legacy-env-token')
        vi.stubEnv('DEPLOYER_RUNTIME_TOKEN_FILE', tokenFile)
        vi.stubEnv(
            'DEPLOYER_RUNTIME_TOKEN_FILE_PREVIOUS',
            `${tokenFile}.previous`
        )

        const client = makeClient(agent)
        await client.whoami()
        expect(agent.requests.at(-1)?.headers.authorization).toBe(
            'Bearer first-token'
        )

        writeFileSync(tokenFile, 'second-token\n')
        await client.whoami()
        expect(agent.requests.at(-1)?.headers.authorization).toBe(
            'Bearer second-token'
        )
    })

    it('prefers the env token file over DEPLOYER_RUNTIME_TOKEN', async () => {
        const agent = await startAgent()
        const tokenFile = join(tokenDirectory(), 'token')
        writeFileSync(tokenFile, 'file-token\n')
        vi.stubEnv('DEPLOYER_RUNTIME_TOKEN', 'env-token')
        vi.stubEnv('DEPLOYER_RUNTIME_TOKEN_FILE', tokenFile)

        const client = makeClient(agent)
        await client.whoami()
        expect(agent.requests.at(-1)?.headers.authorization).toBe(
            'Bearer file-token'
        )
    })

    it('falls back to DEPLOYER_RUNTIME_TOKEN only when the token file is missing or empty', async () => {
        const agent = await startAgent()
        const directory = tokenDirectory()
        const emptyTokenFile = join(directory, 'empty-token')
        writeFileSync(emptyTokenFile, ' \n')
        vi.stubEnv('DEPLOYER_RUNTIME_TOKEN', 'env-token')
        vi.stubEnv('DEPLOYER_RUNTIME_TOKEN_FILE', '')

        const missingFileClient = makeClient(agent, {
            tokenFile: join(directory, 'missing-token'),
        })
        await missingFileClient.whoami()
        expect(agent.requests.at(-1)?.headers.authorization).toBe(
            'Bearer env-token'
        )

        const emptyFileClient = makeClient(agent, {
            tokenFile: emptyTokenFile,
        })
        await emptyFileClient.whoami()
        expect(agent.requests.at(-1)?.headers.authorization).toBe(
            'Bearer env-token'
        )
    })

    it('prefers an explicit token option over the token file and env token', async () => {
        const agent = await startAgent()
        const tokenFile = join(tokenDirectory(), 'token')
        writeFileSync(tokenFile, 'file-token\n')
        vi.stubEnv('DEPLOYER_RUNTIME_TOKEN', 'env-token')
        vi.stubEnv('DEPLOYER_RUNTIME_TOKEN_FILE', tokenFile)

        const client = makeClient(agent, {
            token: 'option-token',
            tokenFile,
        })
        await client.whoami()
        expect(agent.requests.at(-1)?.headers.authorization).toBe(
            'Bearer option-token'
        )
    })

    it('uses an explicit tokenFile option over the env token file', async () => {
        const agent = await startAgent()
        const directory = tokenDirectory()
        const envTokenFile = join(directory, 'env-token')
        const optionTokenFile = join(directory, 'option-token')
        writeFileSync(envTokenFile, 'env-file-token\n')
        writeFileSync(optionTokenFile, 'option-file-token\n')
        vi.stubEnv('DEPLOYER_RUNTIME_TOKEN', 'env-token')
        vi.stubEnv('DEPLOYER_RUNTIME_TOKEN_FILE', envTokenFile)

        const client = makeClient(agent, { tokenFile: optionTokenFile })
        await client.whoami()
        expect(agent.requests.at(-1)?.headers.authorization).toBe(
            'Bearer option-file-token'
        )
    })
})
