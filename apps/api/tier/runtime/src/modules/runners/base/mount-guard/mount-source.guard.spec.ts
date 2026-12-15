import { describe, expect, it } from 'vitest'

import { RuntimeInvalid } from '../../../../core/runtime.errors'

import { mountSourceViolation } from './mount-source.guard'

const deniedCases: [string, RegExp][] = [
    ['/var/run/docker.sock', /docker\.sock/],
    ['/etc/passwd', /allowlist/],
    ['/root/.ssh', /allowlist/],
    ['/srv/app/../../etc/shadow', /traversal/],
    ['/run/deployer-node/agent.sock', /agent\/admin\/runtime/],
    ['/run/deployer-node-admin/admin.sock', /agent\/admin\/runtime/],
    ['/run/deployer-runtime', /agent\/admin\/runtime/],
    ['/var/lib/deployer/node-agent', /agent state/],
    ['/app/data/local.db', /local node database/],
    ['/proc/self', /kernel\/pseudo/],
    ['/sys/fs/cgroup', /kernel\/pseudo/],
    ['/dev', /kernel\/pseudo/],
    ['/srv/data\0x', /NUL/],
    ['../srv', /traversal/],
    ['relative/path', /named volume|allowlist/],
]

describe('mountSourceViolation', () => {
    it.each(deniedCases)('rejects %s and names the rule', (source, rule) => {
        const violation = mountSourceViolation([
            { type: 'bind', source, target: '/data' },
        ])

        expect(violation).toBeInstanceOf(RuntimeInvalid)
        expect(violation?.reason).toMatch(rule)
    })

    it.each(['deployer-node-runtime', 'deployer-node-agent-admin'])(
        'rejects a user mount of the reserved platform volume %s',
        (source) => {
            const violation = mountSourceViolation([
                { type: 'volume', source, target: '/data' },
            ])
            expect(violation).toBeInstanceOf(RuntimeInvalid)
            expect(violation?.reason).toMatch(/reserved platform volume/)
        }
    )

    it.each([
        { type: 'volume', source: 'data', target: '/data' },
        { type: 'volume', source: 'shop-data', target: '/data' },
        { type: 'bind', source: '/srv', target: '/srv' },
        { type: 'bind', source: '/srv/data', target: '/data' },
        { type: 'bind', source: '/data', target: '/data' },
        { type: 'bind', source: '/cache/app', target: '/cache' },
        { type: 'tmpfs', source: '', target: '/tmp/scratch' },
        { type: 'volume', source: '', target: '/anon' },
    ])('accepts $type $source', (mount) => {
        expect(mountSourceViolation([mount])).toBeNull()
    })

    it('accepts an empty mount list', () => {
        expect(mountSourceViolation([])).toBeNull()
    })
})
