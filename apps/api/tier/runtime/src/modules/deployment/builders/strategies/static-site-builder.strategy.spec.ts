import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { DockerEngineShape } from '@deployer/docker'

import {
    StaticSiteBuilderStrategy,
    renderStaticSiteDockerfile,
    renderStaticSiteNginxConfig,
    STATIC_SITE_DOCKERFILE,
    STATIC_SITE_NGINX_CONF,
} from './static-site-builder.strategy'

const contexts: string[] = []

afterEach(async () => {
    await Promise.all(
        contexts.splice(0).map((dir) => rm(dir, { recursive: true }))
    )
})

describe('static site builder', () => {
    it('renders an nginx image that builds then copies the publish directory', () => {
        const dockerfile = renderStaticSiteDockerfile({
            buildCommand: 'bun install && bun run build',
            outputDir: 'dist',
        })
        expect(dockerfile).toContain('FROM nginx:1.27-alpine')
        expect(dockerfile).toContain('RUN bun install && bun run build')
        expect(dockerfile).toContain(
            'COPY --from=build /app/dist /usr/share/nginx/html'
        )
        expect(dockerfile).toContain(STATIC_SITE_NGINX_CONF)
    })

    it('refuses a publish dir that escapes the build context', () => {
        expect(() =>
            renderStaticSiteDockerfile({
                buildCommand: 'true',
                outputDir: '../outside',
            })
        ).toThrow(/relative path inside the repository/)
    })

    it('uses SPA fallback and immutable asset caching', () => {
        const config = renderStaticSiteNginxConfig({ indexFile: 'index.html' })
        expect(config).toContain('try_files $uri $uri/ /index.html;')
        expect(config).toContain('max-age=31536000, immutable')
    })

    it('writes the generated files into the context and builds an image', async () => {
        const dir = await mkdtemp(path.join(tmpdir(), 'static-builder-'))
        contexts.push(dir)
        const image = vi.fn(() => Effect.void)
        const engine = { build: { image } } as unknown as DockerEngineShape

        const result = await Effect.runPromise(
            new StaticSiteBuilderStrategy(engine).build({
                buildContextPath: dir,
                deploymentId: 'dep-1',
                serviceId: 'svc-1',
                dockerfileName: null,
                imageTag: 'deployer/svc-1:dep-1-static',
                staticSite: {
                    buildCommand: 'npm run build',
                    outputDir: 'build',
                    indexFile: 'index.html',
                },
            })
        )

        expect(result).toEqual({ image: 'deployer/svc-1:dep-1-static' })
        expect(image).toHaveBeenCalledWith(dir, 'deployer/svc-1:dep-1-static', {
            dockerfileName: STATIC_SITE_DOCKERFILE,
        })
        await expect(
            readFile(path.join(dir, STATIC_SITE_DOCKERFILE), 'utf8')
        ).resolves.toContain('COPY --from=build /app/build')
    })

    it('refuses to run without static inputs', async () => {
        const engine = {
            build: { image: vi.fn(() => Effect.void) },
        } as unknown as DockerEngineShape
        const failure = await Effect.runPromise(
            Effect.flip(
                new StaticSiteBuilderStrategy(engine).build({
                    buildContextPath: '/tmp/nope',
                    deploymentId: 'dep-1',
                    serviceId: 'svc-1',
                    dockerfileName: null,
                    imageTag: 'tag',
                })
            )
        )
        expect(failure).toBeInstanceOf(Error)
        expect((failure as { reason: string }).reason).toMatch(
            /requires a build command/
        )
    })
})
