import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'

import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { Build, type BuildImageOptions } from './build/build'

/**
 * DEPLOY-050 cache flag assembly: the Engine API takes `cachefrom`/`cacheto` as JSON-encoded
 * arrays on the build query. A malformed value makes the daemon ignore the cache silently, so
 * the exact wire shape is asserted here rather than inferred from a passing build.
 */
async function buildWith(
    options: BuildImageOptions
): Promise<Record<string, unknown>> {
    const context = await mkdtemp(path.join(tmpdir(), 'build-cache-'))
    await writeFile(path.join(context, 'Dockerfile'), 'FROM scratch\n', 'utf8')

    const buildImage = vi.fn((_context: unknown, _options: unknown) => {
        const stream = new PassThrough()
        setImmediate(() => stream.end())
        return Promise.resolve(stream)
    })
    const client = {
        buildImage,
        getImage: () => ({
            inspect: () => Promise.resolve({ Id: 'sha256:test' }),
        }),
        modem: {
            followProgress: (
                _stream: unknown,
                done: (error: Error | null) => void
            ) => {
                done(null)
            },
        },
    }

    const build = new Build.live(client as never)
    await Effect.runPromise(build.image(context, 'deployer/app:test', options))

    const firstCall = buildImage.mock.calls[0]
    if (firstCall === undefined) throw new Error('build was not called')
    const [, passed] = firstCall as [unknown, Record<string, unknown>]
    return passed
}

describe('DockerBuild cache flags (DEPLOY-050)', () => {
    it('sends both cache arrays as JSON strings', async () => {
        const options = await buildWith({
            cacheFrom: [
                'deployer/app:cache',
                'type=registry,ref=registry.example/deployer/app:buildcache-main',
            ],
            cacheTo: [
                'type=registry,ref=registry.example/deployer/app:buildcache-main,mode=max',
            ],
        })

        expect(options.cachefrom).toBe(
            JSON.stringify([
                'deployer/app:cache',
                'type=registry,ref=registry.example/deployer/app:buildcache-main',
            ])
        )
        expect(options.cacheto).toBe(
            JSON.stringify([
                'type=registry,ref=registry.example/deployer/app:buildcache-main,mode=max',
            ])
        )
    })

    it('omits both parameters when no cache is configured', async () => {
        const options = await buildWith({})

        expect(options).not.toHaveProperty('cachefrom')
        expect(options).not.toHaveProperty('cacheto')
    })
})
