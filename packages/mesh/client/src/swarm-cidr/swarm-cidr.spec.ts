import { describe, expect, it } from 'vitest'

import {
    SWARM_CIDR,
    inSwarmCidr,
    isDockerGeneratedHostname,
    isValidSwarmCidr,
    parseSwarmCidr,
} from './swarm-cidr'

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
        expect(inSwarmCidr('ws://10.88.0.1/mesh/ws', '127.0.0.0/8')).toBe(false)
        expect(SWARM_CIDR).toBe('10.88.0.0/16')
    })

    it('refuses a malformed prefix rather than admitting the address', () => {
        expect(inSwarmCidr('10.88.0.1', '10.88')).toBe(false)
        expect(inSwarmCidr('10.88.0.1', '10.88.0.0/40')).toBe(false)
    })
})

describe('parseSwarmCidr', () => {
    it('parses a strict IPv4 prefix into its network octets and length', () => {
        expect(parseSwarmCidr('10.88.0.0/16')).toEqual({
            network: [10, 88, 0, 0],
            prefix: 16,
        })
        expect(parseSwarmCidr('0.0.0.0/0')).toEqual({
            network: [0, 0, 0, 0],
            prefix: 0,
        })
        expect(parseSwarmCidr('255.255.255.255/32')).toEqual({
            network: [255, 255, 255, 255],
            prefix: 32,
        })
    })

    it('answers undefined for anything that is not an IPv4 address and a 0-32 prefix', () => {
        for (const cidr of [
            '10.88.0.0',
            '10.88.0.0/33',
            '10.88.0.0/-1',
            '10.88.0.256/16',
            '10.88.0.0/16/8',
            '10.88.0/16',
            '10.088.0.0/16',
            '10.88.0.0/sixteen',
            '::1/128',
        ]) {
            expect(parseSwarmCidr(cidr)).toBeUndefined()
            expect(isValidSwarmCidr(cidr)).toBe(false)
        }
    })

    it('agrees with isValidSwarmCidr', () => {
        expect(isValidSwarmCidr('10.88.0.0/16')).toBe(true)
        expect(isValidSwarmCidr('127.0.0.0/8')).toBe(true)
    })
})

describe('isDockerGeneratedHostname', () => {
    it('recognises the short and full container ids Docker uses as a hostname', () => {
        expect(isDockerGeneratedHostname('a1b2c3d4e5f6')).toBe(true)
        expect(isDockerGeneratedHostname('a'.repeat(64))).toBe(true)
    })

    it('does not mistake a DNS name, an IPv4 address or an uppercase id for a Docker hostname', () => {
        expect(isDockerGeneratedHostname('node-a')).toBe(false)
        expect(isDockerGeneratedHostname('node-a.example')).toBe(false)
        expect(isDockerGeneratedHostname('a1b2c3d4e5f6.example')).toBe(false)
        expect(isDockerGeneratedHostname('10.88.0.1')).toBe(false)
        expect(isDockerGeneratedHostname('A1B2C3D4E5F6')).toBe(false)
        expect(isDockerGeneratedHostname('a1b2c3d4e5f')).toBe(false)
    })
})
