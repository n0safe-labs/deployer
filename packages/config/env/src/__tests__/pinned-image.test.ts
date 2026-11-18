import { describe, expect, it } from 'vitest'

import {
    doorImageMismatch,
    imagePinProblem,
    isPinnedImage,
    parseImageReference,
    PINNED_DOOR_IMAGE,
    productionImageProblems,
} from '@deployer/env/index'

/**
 * NET-045: a release names an exact build, so a rebuild cannot change what a platform runs.
 *
 * The two questions this pins down are (1) whether a reference is pinned enough to run in production, and (2) whether a
 * `node.doors` setting names the image the deployment pinned — including its DIGEST, which is compared as a digest and
 * not as text.
 */
const production = { allowFloating: false, production: true }
const development = { allowFloating: false, production: false }
const developmentOverride = { allowFloating: true, production: false }
const productionOverride = { allowFloating: true, production: true }

describe('parseImageReference', () => {
    it('splits a tag, a digest and a registry port apart', () => {
        expect(parseImageReference('nginx:1.27-alpine')).toEqual({
            repository: 'nginx',
            tag: '1.27-alpine',
            digest: null,
        })
        expect(parseImageReference('registry.example:5000/org/app')).toEqual({
            repository: 'registry.example:5000/org/app',
            tag: null,
            digest: null,
        })
        expect(
            parseImageReference(`nginx@sha256:${'a'.repeat(64)}`)
        ).toEqual({
            repository: 'nginx',
            tag: null,
            digest: `sha256:${'a'.repeat(64)}`,
        })
    })

    it('refuses what is not a reference at all', () => {
        expect(parseImageReference('')).toBeNull()
        expect(parseImageReference('nginx@sha256:not-a-digest')).toBeNull()
        expect(parseImageReference(':latest')).toBeNull()
    })
})

describe('isPinnedImage', () => {
    it('accepts a version tag or a digest and nothing movable', () => {
        expect(isPinnedImage('nginx:1.27-alpine')).toBe(true)
        expect(isPinnedImage('traefik:v3.6.10')).toBe(true)
        expect(isPinnedImage(`nginx@sha256:${'a'.repeat(64)}`)).toBe(true)
        expect(isPinnedImage(PINNED_DOOR_IMAGE)).toBe(true)

        expect(isPinnedImage('nginx:alpine')).toBe(false)
        expect(isPinnedImage('deployer-svc-node-agent:dev')).toBe(false)
        expect(isPinnedImage('nginx:latest')).toBe(false)
        expect(isPinnedImage('nginx')).toBe(false)
    })

    it("accepts a platform build tag when the version rule is the door's, not the agent's", () => {
        expect(
            isPinnedImage('deployer-svc-node-agent:local', {
                requireVersion: false,
            })
        ).toBe(true)
        expect(
            isPinnedImage('deployer-svc-node-agent:dev', {
                requireVersion: false,
            })
        ).toBe(false)
    })
})

describe('imagePinProblem', () => {
    it('refuses a floating tag in production, naming the pin', () => {
        expect(
            imagePinProblem('deployer-svc-node-agent:dev', production)
        ).toMatchObject({ level: 'refuse' })
        expect(
            imagePinProblem('nginx:latest', production)?.reason
        ).toMatch(/floating tag/)
        expect(
            imagePinProblem('nginx:alpine', production)?.reason
        ).toMatch(PINNED_DOOR_IMAGE)
    })

    it('runs a pinned version or a digest in production', () => {
        expect(imagePinProblem('nginx:1.27-alpine', production)).toBeNull()
        expect(
            imagePinProblem(`nginx@sha256:${'a'.repeat(64)}`, production)
        ).toBeNull()
    })

    it('warns outside production, and the development override silences it', () => {
        expect(
            imagePinProblem('deployer-svc-node-agent:dev', development)
        ).toMatchObject({
            level: 'warn',
        })
        expect(
            imagePinProblem('deployer-svc-node-agent:dev', developmentOverride)
        ).toBeNull()
    })

    it('refuses the development override itself in production, so it cannot weaken a release', () => {
        expect(
            imagePinProblem('deployer-svc-node-agent:dev', productionOverride)
                ?.reason
        ).toMatch(/development-only override/)
    })

    it('refuses a malformed reference everywhere', () => {
        expect(
            imagePinProblem('nginx@sha256:deadbeef', production)
        ).toMatchObject({ level: 'refuse' })
        expect(
            imagePinProblem('nginx@sha256:deadbeef', development)
        ).toMatchObject({ level: 'refuse' })
    })
})

describe('doorImageMismatch', () => {
    const digest = `sha256:${'a'.repeat(64)}`
    const other = `sha256:${'b'.repeat(64)}`

    it('accepts the pinned image and the same image with its digest', () => {
        expect(
            doorImageMismatch('nginx:1.27-alpine', 'nginx:1.27-alpine')
        ).toBeNull()
        expect(
            doorImageMismatch(
                `nginx:1.27-alpine@${digest}`,
                `nginx:1.27-alpine@${digest}`
            )
        ).toBeNull()
    })

    it('refuses another repository, tag or missing tag', () => {
        expect(
            doorImageMismatch('nginx:1.27-alpine', 'attacker/nginx:1.27-alpine')
        ).toMatch(/not the configured door image/)
        expect(
            doorImageMismatch('nginx:1.27-alpine', 'nginx:1.29-alpine')
        ).toMatch(/not the configured door image/)
        expect(doorImageMismatch('nginx:1.27-alpine', 'nginx')).toMatch(
            /not the configured door image/
        )
    })

    it('refuses a settings-provided digest that does not match the pin', () => {
        expect(
            doorImageMismatch(
                `nginx:1.27-alpine@${digest}`,
                `nginx:1.27-alpine@${other}`
            )
        ).toMatch(/does not match the pinned digest/)
        expect(
            doorImageMismatch(
                'nginx:1.27-alpine',
                `nginx:1.27-alpine@${digest}`
            )
        ).toMatch(/digest the deployment did not pin/)
        expect(
            doorImageMismatch(
                `nginx:1.27-alpine@${digest}`,
                'nginx:1.27-alpine'
            )
        ).toMatch(/does not match the pinned digest/)
    })
})

describe('productionImageProblems', () => {
    it('is silent outside production and for pinned images', () => {
        expect(
            productionImageProblems({
                NODE_ENV: 'development',
                NODE_AGENT_IMAGE: 'deployer-svc-node-agent:dev',
            })
        ).toEqual([])
        expect(
            productionImageProblems({
                NODE_ENV: 'production',
                NODE_AGENT_IMAGE: 'deployer-svc-node-agent:1.2.3',
                DEPLOYER_DOOR_IMAGE: PINNED_DOOR_IMAGE,
            })
        ).toEqual([])
        // The provided production profile builds its own images: a build tag is explicit enough for the agent.
        expect(
            productionImageProblems({
                NODE_ENV: 'production',
                NODE_AGENT_IMAGE: 'deployer-svc-node-agent:local',
                DEPLOYER_DOOR_IMAGE: PINNED_DOOR_IMAGE,
            })
        ).toEqual([])
    })

    it('names the variable to fix for a floating or unset production image', () => {
        const problems = productionImageProblems({
            NODE_ENV: 'production',
            NODE_AGENT_IMAGE: 'deployer-svc-node-agent:dev',
        })

        expect(problems).toHaveLength(2)
        expect(problems[0]).toMatch(/NODE_AGENT_IMAGE=.*floating tag/)
        expect(problems[1]).toMatch(/DEPLOYER_DOOR_IMAGE is unset/)
    })

    it('pins the door harder than the agent image: a bare variant tag is refused', () => {
        expect(
            productionImageProblems({
                NODE_ENV: 'production',
                NODE_AGENT_IMAGE: 'deployer-svc-node-agent:local',
                DEPLOYER_DOOR_IMAGE: 'nginx:alpine',
            })
        ).toEqual([expect.stringContaining('DEPLOYER_DOOR_IMAGE=nginx:alpine')])
    })

    it('refuses the development override in production', () => {
        expect(
            productionImageProblems({
                NODE_ENV: 'production',
                NODE_AGENT_IMAGE: 'deployer-svc-node-agent:dev',
                DEPLOYER_DOOR_IMAGE: PINNED_DOOR_IMAGE,
                NODE_AGENT_ALLOW_FLOATING_IMAGES: true,
            })
        ).toEqual([expect.stringContaining('development-only override')])
    })
})
