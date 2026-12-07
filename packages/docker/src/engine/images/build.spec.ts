import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { Build, encodeBuildSecrets } from './build'

/** Run an Effect and reject with the ORIGINAL failure, so assertions read the real error. */
async function run<A, E>(effect: Effect.Effect<A, E>): Promise<A> {
    const exit = await Effect.runPromiseExit(effect)
    if (Exit.isSuccess(exit)) return exit.value
    throw Cause.squash(exit.cause)
}

function contextWithDockerfile(): string {
    const directory = mkdtempSync(path.join(tmpdir(), 'deployer-build-'))
    writeFileSync(path.join(directory, 'Dockerfile'), 'FROM alpine:3.20\n')
    return directory
}

function fakeClient(
    inspect: () => Promise<unknown> = () => Promise.resolve({})
) {
    const buildImage = vi.fn().mockResolvedValue({})
    const client = {
        buildImage,
        getImage: () => ({ inspect }),
        modem: {
            followProgress: vi.fn(
                (_stream: unknown, done: (error: Error | null) => void) => {
                    done(null)
                }
            ),
        },
    }
    return { client, buildImage }
}

describe('DockerBuild.image (DEPLOY-048)', () => {
    it('passes build args as buildargs and leaves the builder version to the engine', async () => {
        const { client, buildImage } = fakeClient()
        const build = new Build.live(client as never)

        await run(
            build.image(contextWithDockerfile(), 'app:1', {
                buildArgs: { PUBLIC_FLAG: '1' },
            })
        )

        const options = buildImage.mock.calls[0]?.[1] as Record<string, unknown>
        expect(options.buildargs).toEqual({ PUBLIC_FLAG: '1' })
        expect(options.secrets).toBeUndefined()
        expect(options.version).toBeUndefined()
    })

    it('fails when the stream ends without the image ever being tagged', async () => {
        // A classic-builder cache failure ends the stream calmly; only the missing tag shows it.
        const { client } = fakeClient(() =>
            Promise.reject(
                Object.assign(new Error('no such image'), { statusCode: 404 })
            )
        )
        const build = new Build.live(client as never)

        await expect(
            run(build.image(contextWithDockerfile(), 'app:1'))
        ).rejects.toMatchObject({ _tag: 'DockerNotFound' })
    })

    it('sends a build secret as a BuildKit secret, never as a build arg', async () => {
        const { client, buildImage } = fakeClient()
        const build = new Build.live(client as never)
        const lines: string[] = []

        await run(
            build.image(contextWithDockerfile(), 'app:1', {
                buildArgs: { PUBLIC_FLAG: '1' },
                secrets: { NPM_TOKEN: 's3cret-value' },
                onProgressLine: (line) => lines.push(line),
            })
        )

        const options = buildImage.mock.calls[0]?.[1] as Record<string, unknown>
        expect(options.buildargs).toEqual({ PUBLIC_FLAG: '1' })
        expect(options.buildargs).not.toHaveProperty('NPM_TOKEN')
        expect(JSON.stringify(options.buildargs)).not.toContain('s3cret-value')
        // BuildKit is required for secret mounts; the value travels base64-encoded in the
        // Engine's `secrets` parameter, which is what `docker build --secret` sends.
        expect(options.version).toBe('2')
        expect(options.secrets).toBe(
            encodeBuildSecrets({ NPM_TOKEN: 's3cret-value' })
        )
        expect(lines.join('\n')).not.toContain('s3cret-value')
    })

    it('encodes secret values as base64 and returns null when there are none', () => {
        expect(encodeBuildSecrets({ NPM_TOKEN: 's3cret-value' })).toBe(
            JSON.stringify({ NPM_TOKEN: 'czNjcmV0LXZhbHVl' })
        )
        expect(encodeBuildSecrets({})).toBeNull()
        expect(encodeBuildSecrets(undefined)).toBeNull()
    })
})
