import { describe, expect, it } from 'vitest'

import {
    bestDetection,
    buildFromDetection,
    portsFromDetection,
    runnerFromDetection,
    splitRepository,
} from './detect'
import { defaultBuild } from '../model'
import { defaultRunner } from './runner'

describe('repository detection', () => {
    it('reads owner and repository from every shape the form accepts', () => {
        expect(splitRepository('acme/api')).toEqual({
            owner: 'acme',
            repo: 'api',
        })
        expect(splitRepository('https://github.com/acme/api')).toEqual({
            owner: 'acme',
            repo: 'api',
        })
        expect(splitRepository('git@github.com:acme/api.git')).toEqual({
            owner: 'git@github.com:acme',
            repo: 'api',
        })
    })

    it('maps the detector ids onto the form builders', () => {
        const build = buildFromDetection(defaultBuild(), {
            builderId: 'dockerfile',
            name: 'Dockerfile',
            description: '',
            confidence: 0.9,
            config: {
                dockerfilePath: 'docker/Dockerfile',
                buildContext: 'docker',
            },
        })
        expect(build.builder).toBe('dockerfile')
        expect(build.dockerfilePath).toBe('docker/Dockerfile')
        expect(build.context).toBe('docker')
    })

    it('fills only empty runner fields and offers the detected ports', () => {
        const runner = defaultRunner({
            processType: 'web',
            stateful: false,
            scalesToZero: false,
            staticSite: false,
            healthPath: '',
        })
        const detected = runnerFromDetection(runner, {
            startCommand: 'node server.js',
            ports: [3000],
        })
        expect(detected.command).toBe('node server.js')
        expect(detected.health).toMatchObject({ type: 'http', path: '/' })
        expect(portsFromDetection({ ports: [3000, 3000, 0, 70_000] })).toEqual([
            3000,
        ])
    })

    it('picks the first candidate, and falls back to the default builder', () => {
        const first = bestDetection({
            detected: [
                {
                    builderId: 'nixpacks',
                    name: 'Nixpacks',
                    description: '',
                    confidence: 0.8,
                },
            ],
            defaultBuilder: 'dockerfile',
        })
        expect(first?.builderId).toBe('nixpacks')
        expect(
            bestDetection({ detected: [], defaultBuilder: 'dockerfile' })
                ?.builderId
        ).toBe('dockerfile')
        expect(bestDetection({ detected: [], defaultBuilder: null })).toBeNull()
    })
})
