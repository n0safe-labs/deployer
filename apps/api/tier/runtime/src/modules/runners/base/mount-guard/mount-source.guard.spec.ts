import { describe, expect, it } from 'vitest'

import { RuntimeInvalid } from '../../../../core/runtime.errors'

import { mountSourceViolation } from './mount-source.guard'

const deniedCases: [string, RegExp][] = [
    ['/var/run/docker.sock', /docker\.sock/],
    ['/srv/app/../../etc/shadow', /traversal/],
    ['/run/deployer-node/agent.sock', /agent\/runtime/],
    ['/run/deployer-runtime', /agent\/runtime/],
    ['/proc/self', /kernel\/pseudo/],
    ['/sys/fs/cgroup', /kernel\/pseudo/],
    ['/dev', /kernel\/pseudo/],
    ['/srv/data\0x', /NUL/],
]

describe('mountSourceViolation', () => {
    it.each(deniedCases)('rejects %s and names the rule', (source, rule) => {
        const violation = mountSourceViolation([
            { type: 'bind', source, target: '/data' },
        ])

        expect(violation).toBeInstanceOf(RuntimeInvalid)
        expect(violation?.reason).toMatch(rule)
    })

    it.each([
        { type: 'volume', source: 'deployer-node-runtime', target: '/run/x' },
        { type: 'bind', source: '/srv/data', target: '/data' },
        { type: 'tmpfs', source: '', target: '/tmp/scratch' },
    ])('accepts $type $source', (mount) => {
        expect(mountSourceViolation([mount])).toBeNull()
    })

    it('accepts an empty mount list', () => {
        expect(mountSourceViolation([])).toBeNull()
    })
})
