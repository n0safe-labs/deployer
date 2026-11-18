import { describe, expect, it } from 'vitest'

import { SWARM_CIDR, inSwarmCidr } from './swarm-cidr'

describe('inSwarmCidr', () => {
    it('accepts an address inside the swarm prefix and refuses one outside it', () => {
        expect(inSwarmCidr('ws://10.88.4.7:3105/mesh/ws')).toBe(true)
        expect(inSwarmCidr('10.88.0.1')).toBe(true)
        expect(inSwarmCidr('ws://10.89.4.7:3105/mesh/ws')).toBe(false)
        expect(inSwarmCidr('ws://192.168.1.10:3105/mesh/ws')).toBe(false)
    })

    it('refuses what is not an IPv4 literal at all: loopback, metadata, a hostname', () => {
        expect(inSwarmCidr('ws://127.0.0.1:3105/mesh/ws')).toBe(false)
        expect(inSwarmCidr('ws://169.254.169.254/latest')).toBe(false)
        expect(inSwarmCidr('ws://node-a:3105/mesh/ws')).toBe(false)
        expect(inSwarmCidr('ws://[::1]:3105/mesh/ws')).toBe(false)
    })

    it('narrows to a prefix a spec chooses instead of the swarm default', () => {
        expect(inSwarmCidr('ws://127.0.0.1:1/mesh/ws', '127.0.0.0/8')).toBe(
            true
        )
        expect(inSwarmCidr('ws://10.88.0.1/mesh/ws', '127.0.0.0/8')).toBe(
            false
        )
        expect(SWARM_CIDR).toBe('10.88.0.0/16')
    })

    it('refuses a malformed prefix rather than admitting the address', () => {
        expect(inSwarmCidr('10.88.0.1', '10.88')).toBe(false)
        expect(inSwarmCidr('10.88.0.1', '10.88.0.0/40')).toBe(false)
    })
})
