import { describe, expect, it } from 'vitest'

import { manifestServiceSchema, manifestVolumeSchema } from './schemas'

function expectRejected(source: string, message: string): void {
    const parsed = manifestVolumeSchema.safeParse({ source, target: '/data' })
    expect(parsed.success).toBe(false)
    if (!parsed.success) {
        expect(parsed.error.issues[0]?.message ?? '').toContain(message)
    }
}

describe('manifest volume source', () => {
    it('rejects the Docker socket by name', () => {
        expectRejected('/var/run/docker.sock', 'Docker socket')
    })

    it('rejects .. traversal before the allowlist', () => {
        expectRejected('/srv/../etc', '..')
        expectRejected('..', '..')
    })

    it('accepts named volumes', () => {
        for (const source of ['data', 'deployer_abcd1234_root', 'shop-data']) {
            const parsed = manifestVolumeSchema.safeParse({
                source,
                target: '/data',
            })
            expect(parsed.success, source).toBe(true)
        }
    })

    it('accepts absolute host paths inside the allowlist', () => {
        for (const source of ['/srv/data', '/data', '/cache/app', '/srv']) {
            const parsed = manifestVolumeSchema.safeParse({
                source,
                target: '/data',
            })
            expect(parsed.success, source).toBe(true)
        }
    })

    it('rejects absolute host paths outside the allowlist', () => {
        expectRejected('/etc/passwd', 'allowlist')
        expectRejected('/app/data', 'allowlist')
    })

    it('rejects the node agent and runtime directories', () => {
        expectRejected('/run/deployer-node', 'agent')
        expectRejected('/run/deployer-node/agent.sock', 'agent')
        expectRejected('/run/deployer-runtime', 'agent')
    })

    it('rejects kernel and pseudo filesystems', () => {
        expectRejected('/proc/self/environ', 'pseudo')
        expectRejected('/sys/kernel', 'pseudo')
        expectRejected('/dev/sda', 'pseudo')
    })

    it('rejects NUL bytes', () => {
        expectRejected('data\0', 'NUL')
    })

    it('rejects relative, scheme and host:path sources', () => {
        expectRejected('./src', 'named volume')
        expectRejected('~/data', 'named volume')
        expectRejected('nfs://nas/export', 'named volume')
        expectRejected('s3://bucket/prefix', 'named volume')
        expectRejected('nas.local:/export', 'named volume')
    })

    it('still parses a legitimate service volume list', () => {
        const parsed = manifestServiceSchema.safeParse({
            name: 'api',
            provider: { id: 'manual' },
            builder: { id: 'manual' },
            volumes: [
                { source: 'data', target: '/data' },
                {
                    source: 'shop-data',
                    target: '/var/lib/shop',
                    readOnly: true,
                },
                { source: '/srv/data', target: '/srv/data' },
                { source: '/cache/app', target: '/cache' },
            ],
        })
        expect(parsed.success).toBe(true)
    })
})
