import { describe, expect, it } from 'vitest'

import {
    detectFramework,
    detectPorts,
    detectProcesses,
    inferKind,
    mergeCandidates,
    parseComposePorts,
    parseDockerfileExpose,
    parseProcfile,
} from './detect'
import { globMatch, imageRepository } from './glob'

describe('glob', () => {
    it('matches * and ? case-insensitively', () => {
        expect(globMatch('*postgres*', 'bitnami/PostgreSQL')).toBe(true)
        expect(globMatch('*postgres*', 'bitnami/mysql')).toBe(false)
        expect(globMatch('api-?', 'api-1')).toBe(true)
        expect(globMatch('api-?', 'api-12')).toBe(false)
        expect(globMatch('*.example.com', 'a.example.com')).toBe(true)
        expect(globMatch('*.example.com', 'example.com')).toBe(false)
    })

    it('treats regex characters literally', () => {
        expect(globMatch('a.b', 'axb')).toBe(false)
        expect(globMatch('a.b', 'a.b')).toBe(true)
    })

    it('strips tag and digest from an image', () => {
        expect(
            imageRepository('registry.io:5000/team/postgres:16-alpine')
        ).toBe('registry.io:5000/team/postgres')
        expect(imageRepository('redis@sha256:abc')).toBe('redis')
        expect(imageRepository('nginx')).toBe('nginx')
    })
})

describe('parseDockerfileExpose', () => {
    it('reads several ports and protocols from EXPOSE lines', () => {
        const found = parseDockerfileExpose(
            'FROM node\nEXPOSE 3000 8080/tcp\nexpose 53/udp\nCMD x'
        )
        expect(found).toEqual([
            { number: 3000, protocol: 'tcp' },
            { number: 8080, protocol: 'tcp' },
            { number: 53, protocol: 'udp' },
        ])
    })

    it('ignores nonsense', () => {
        expect(parseDockerfileExpose('EXPOSE abc 99999 0')).toEqual([])
    })
})

describe('parseComposePorts', () => {
    it('reads short syntax in several shapes', () => {
        const found = parseComposePorts(
            [
                'services:',
                '  web:',
                '    ports:',
                '      - "8080:80"',
                '      - 3000',
                '      - 127.0.0.1:5432:5432/tcp',
            ].join('\n')
        )
        expect(found).toEqual([
            { container: 80, published: 8080 },
            { container: 3000, published: null },
            { container: 5432, published: 5432 },
        ])
    })
})

describe('parseProcfile', () => {
    it('names the processes and types them', () => {
        const found = parseProcfile(
            'web: bundle exec puma\nworker: sidekiq\nrelease: rake db:migrate\nclock: rake cron'
        )
        expect(found.map((entry) => [entry.name, entry.type])).toEqual([
            ['web', 'web'],
            ['worker', 'worker'],
            ['release', 'release'],
            ['clock', 'cron'],
        ])
    })
})

describe('detectPorts', () => {
    it('knows a well-known image without being told', () => {
        const found = detectPorts({ name: 'db', image: 'postgres:16' })
        expect(found[0]).toMatchObject({
            number: 5432,
            name: 'postgres',
            protocol: 'tcp',
            source: 'image',
        })
    })

    it('trusts a listening socket most', () => {
        const found = detectPorts({
            name: 'app',
            listening: [{ port: 4000, command: 'node server.js' }],
            dockerfile: 'EXPOSE 3000',
        })
        expect(found[0]?.number).toBe(4000)
        expect(found[0]?.source).toBe('listening')
        expect(found.find((entry) => entry.number === 3000)?.source).toBe(
            'dockerfile'
        )
    })

    it('merges the same port from several clues and rewards agreement', () => {
        const single = detectPorts({
            name: 'app',
            dockerfile: 'EXPOSE 3000',
        })[0]
        const agreed = detectPorts({
            name: 'app',
            dockerfile: 'EXPOSE 3000',
            env: { PORT: '3000' },
        })[0]
        expect(agreed?.number).toBe(3000)
        expect(agreed?.confidence ?? 0).toBeGreaterThan(single?.confidence ?? 1)
        expect(agreed?.evidence).toContain('agree')
    })

    it('guesses a framework port at lower confidence', () => {
        const found = detectPorts({
            name: 'site',
            packageJson: { dependencies: { next: '15.0.0' } },
        })
        expect(found[0]).toMatchObject({ number: 3000, source: 'framework' })
        expect(found[0]?.confidence ?? 1).toBeLessThan(0.7)
    })

    it('reads a deployer label', () => {
        const found = detectPorts({
            name: 'x',
            labels: { 'deployer.port.metrics': '9100' },
        })
        expect(found[0]).toMatchObject({
            number: 9100,
            name: 'metrics',
            source: 'label',
        })
    })
})

describe('mergeCandidates', () => {
    it('prefers the specific name over the generic one', () => {
        const merged = mergeCandidates([
            {
                number: 5432,
                name: 'http',
                protocol: 'tcp',
                source: 'framework',
                confidence: 0.6,
                evidence: 'a',
            },
            {
                number: 5432,
                name: 'postgres',
                protocol: 'tcp',
                source: 'image',
                confidence: 0.85,
                evidence: 'b',
            },
        ])
        expect(merged).toHaveLength(1)
        expect(merged[0]?.name).toBe('postgres')
    })
})

describe('detectFramework', () => {
    it('reads package.json dependencies', () => {
        expect(
            detectFramework({
                name: 'a',
                packageJson: { dependencies: { fastify: '4' } },
            })
        ).toEqual({ framework: 'Fastify', port: 3000 })
    })

    it('reads runtime hints from a Dockerfile', () => {
        expect(
            detectFramework({
                name: 'a',
                dockerfile: 'CMD ["uvicorn", "main:app"]',
            })?.framework
        ).toBe('FastAPI')
    })

    it('returns null when nothing is known', () => {
        expect(detectFramework({ name: 'a' })).toBeNull()
    })
})

describe('detectProcesses and inferKind', () => {
    it('falls back to one main process', () => {
        expect(detectProcesses({ name: 'a' })).toHaveLength(1)
    })

    it('calls a database image a database', () => {
        expect(inferKind({ name: 'x', image: 'redis:7' })).toBe('database')
        expect(inferKind({ name: 'x', image: 'traefik:v3' })).toBe('proxy')
        expect(inferKind({ name: 'x', image: 'mycorp/api' })).toBe('app')
    })

    it('calls a worker-only Procfile a worker', () => {
        expect(inferKind({ name: 'x', procfile: 'worker: run' })).toBe('worker')
    })
})
