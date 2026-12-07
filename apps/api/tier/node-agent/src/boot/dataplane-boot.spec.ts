import { ConfigModule } from '@nestjs/config'
import { afterEach, describe, expect, it } from 'vitest'

import { parseNodeAgentEnv } from '@/config/node-agent.env'

/**
 * The production dataplane gate, through the same call the agent's module makes: `ConfigModule.forRoot({ validate })`
 * runs before Nest builds the container, so a refused env is a process that never starts (NET-044).
 */
const boot = (): unknown =>
    ConfigModule.forRoot({
        validate: (env) => parseNodeAgentEnv(env),
        isGlobal: true,
    })

const saved = {
    NODE_ENV: process.env.NODE_ENV,
    MESH_AGENT_DATAPLANE: process.env.MESH_AGENT_DATAPLANE,
}

afterEach(() => {
    for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) Reflect.deleteProperty(process.env, key)
        else process.env[key] = value
    }
})

describe('the agent boots only with a real dataplane in production', () => {
    it('refuses the observe-only dataplane with the reason and the fix', () => {
        process.env.NODE_ENV = 'production'
        process.env.MESH_AGENT_DATAPLANE = 'observe'

        expect(boot).toThrow(
            /MESH_AGENT_DATAPLANE=observe is refused in production.*wireguard/
        )
    })

    it('refuses an unset switch, so the old implicit default cannot boot a no-mesh node', () => {
        process.env.NODE_ENV = 'production'
        delete process.env.MESH_AGENT_DATAPLANE

        expect(boot).toThrow(/MESH_AGENT_DATAPLANE is required in production/)
    })

    it('boots with wireguard in production and with the observe dev override outside it', () => {
        process.env.NODE_ENV = 'production'
        process.env.MESH_AGENT_DATAPLANE = 'wireguard'
        expect(boot).not.toThrow()

        process.env.NODE_ENV = 'development'
        process.env.MESH_AGENT_DATAPLANE = 'observe'
        expect(boot).not.toThrow()
    })
})
