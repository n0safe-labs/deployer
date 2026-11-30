import { describe, expect, it } from 'vitest'

import { encodeConnectorHandoff } from './handoff'

const base = {
    image: 'cloudflare/cloudflared:1',
    env: ['TUNNEL_TOKEN=abc'],
    command: ['cloudflared'],
    args: ['tunnel', '--no-autoupdate', 'run'],
    replicas: 2,
}

describe('encodeConnectorHandoff', () => {
    it('writes one value per line, the first command word as the entrypoint', () => {
        expect(encodeConnectorHandoff(base)).toBe(
            [
                'image:cloudflare/cloudflared:1',
                'entrypoint:cloudflared',
                'arg:tunnel',
                'arg:--no-autoupdate',
                'arg:run',
                'env:TUNNEL_TOKEN=abc',
                '',
            ].join('\n')
        )
    })

    it('puts the rest of a multi-word command before the arguments, and carries no replicas', () => {
        const out = encodeConnectorHandoff({
            ...base,
            command: ['sh', '-c'],
            args: ['run'],
        })
        expect(out).toContain('entrypoint:sh\narg:-c\narg:run\n')
        expect(out).not.toContain('replicas')
    })

    it('omits the entrypoint when the image default is wanted', () => {
        expect(encodeConnectorHandoff({ ...base, command: [] })).not.toContain(
            'entrypoint:'
        )
    })

    it('refuses a value that could smuggle a second line to the launcher', () => {
        expect(() =>
            encodeConnectorHandoff({
                ...base,
                env: ['TUNNEL_TOKEN=abc\nenv:EVIL=1'],
            })
        ).toThrow(/line break/)
        expect(() =>
            encodeConnectorHandoff({ ...base, args: ['run\narg:x'] })
        ).toThrow(/line break/)
        expect(() =>
            encodeConnectorHandoff({ ...base, image: 'img\nimage:other' })
        ).toThrow(/line break/)
    })

    it('refuses an empty image and an environment entry that is not KEY=value', () => {
        expect(() => encodeConnectorHandoff({ ...base, image: ' ' })).toThrow(
            /no image/
        )
        expect(() =>
            encodeConnectorHandoff({ ...base, env: ['TUNNEL_TOKEN'] })
        ).toThrow(/KEY=value/)
    })
})
