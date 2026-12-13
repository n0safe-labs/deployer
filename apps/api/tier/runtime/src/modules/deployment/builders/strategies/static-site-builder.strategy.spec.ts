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

    it('uses SPA fallback and immutable asset caching by default', () => {
        const config = renderStaticSiteNginxConfig({ indexFile: 'index.html' })
        expect(config).toContain('absolute_redirect off;')
        expect(config).toContain('try_files $uri $uri/ /index.html;')
        expect(config).toContain(
            'add_header Cache-Control "public, max-age=31536000, immutable" always;'
        )
    })

    it('serves a 404 instead of the entry document when SPA fallback is off', () => {
        const config = renderStaticSiteNginxConfig({
            indexFile: 'app.html',
            spaFallback: false,
            errorPage: '404.html',
        })
        expect(config).toContain('error_page 404 /404.html;')
        expect(config).toContain('try_files $uri $uri/ =404;')
        expect(config).not.toContain('try_files $uri $uri/ /app.html;')
    })

    it('tries the .html file first when clean URLs are on', () => {
        const config = renderStaticSiteNginxConfig({ cleanUrls: true })
        expect(config).toContain('rewrite ^(.+)/$ $1 break;')
        expect(config).toContain(
            'try_files $uri $uri.html $uri/index.html /index.html;'
        )
    })

    it('renders the canonical trailing-slash redirect it was asked for', () => {
        expect(
            renderStaticSiteNginxConfig({ trailingSlash: 'always' })
        ).toContain('rewrite ^((?:.*/)?[^/.]+)$ $1/ permanent;')
        expect(
            renderStaticSiteNginxConfig({ trailingSlash: 'never' })
        ).toContain('rewrite ^((?:.*/)?[^/.]+)/$ $1 permanent;')
        expect(
            renderStaticSiteNginxConfig({ trailingSlash: 'never' })
        ).toContain('try_files $uri $uri/index.html /index.html;')
        expect(
            renderStaticSiteNginxConfig({ trailingSlash: 'ignore' })
        ).not.toContain('rewrite ^((?:.*/)?[^/.]+)$ $1/ permanent;')
    })

    it('applies cache-control to the default and asset responses without dropping saved headers', () => {
        const config = renderStaticSiteNginxConfig({
            headers: { 'X-Frame-Options': 'DENY' },
            cacheControl: {
                default: 'public, max-age=0, must-revalidate',
                assets: 'public, max-age=60',
            },
        })
        expect(config).toContain(
            'add_header Cache-Control "public, max-age=0, must-revalidate" always;'
        )
        expect(config).toContain(
            'add_header Cache-Control "public, max-age=60" always;'
        )
        expect(
            config.match(/add_header X-Frame-Options "DENY" always;/g)
        ).toHaveLength(2)
    })

    it('keeps a saved Cache-Control header as the default when no cache option is set', () => {
        const config = renderStaticSiteNginxConfig({
            headers: { 'Cache-Control': 'no-store' },
        })
        expect(config).toContain('add_header Cache-Control "no-store" always;')
        expect(config).toContain(
            'add_header Cache-Control "public, max-age=31536000, immutable" always;'
        )
    })

    it('refuses a header value that would end the directive early', () => {
        expect(() =>
            renderStaticSiteNginxConfig({
                headers: { 'X-Test': 'a\nb' },
            })
        ).toThrow(/contains a newline/)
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
                    spaFallback: false,
                    trailingSlash: 'always',
                    cleanUrls: true,
                    cacheControl: { default: 'no-cache' },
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
        const config = await readFile(
            path.join(dir, STATIC_SITE_NGINX_CONF),
            'utf8'
        )
        expect(config).toContain(
            'try_files $uri $uri.html $uri/index.html =404;'
        )
        expect(config).toContain('rewrite ^((?:.*/)?[^/.]+)$ $1/ permanent;')
        expect(config).toContain('add_header Cache-Control "no-cache" always;')
    })

    it('refuses a Dockerfile and build secrets instead of silently ignoring them', async () => {
        const engine = {
            build: { image: vi.fn(() => Effect.void) },
        } as unknown as DockerEngineShape
        const base = {
            buildContextPath: '/tmp/nope',
            deploymentId: 'dep-1',
            serviceId: 'svc-1',
            dockerfileName: null,
            imageTag: 'tag',
            staticSite: { buildCommand: 'npm run build', outputDir: 'dist' },
        }
        const withDockerfile = await Effect.runPromise(
            Effect.flip(
                new StaticSiteBuilderStrategy(engine).build({
                    ...base,
                    dockerfileName: 'Dockerfile.custom',
                })
            )
        )
        expect((withDockerfile as { reason: string }).reason).toMatch(
            /cannot combine with a Dockerfile/
        )

        const withSecret = await Effect.runPromise(
            Effect.flip(
                new StaticSiteBuilderStrategy(engine).build({
                    ...base,
                    buildSecrets: { NPM_TOKEN: 's3cret-value' },
                })
            )
        )
        expect((withSecret as { reason: string }).reason).toMatch(
            /build secrets are only supported by the dockerfile builder/
        )
        expect((withSecret as { reason: string }).reason).not.toContain(
            's3cret-value'
        )

        const dir = await mkdtemp(path.join(tmpdir(), 'static-builder-'))
        contexts.push(dir)
        const image = vi.fn(() => Effect.void)
        const platformEngine = {
            build: { image },
        } as unknown as DockerEngineShape
        const withPlatform = await Effect.runPromise(
            new StaticSiteBuilderStrategy(platformEngine).build({
                ...base,
                buildContextPath: dir,
                platform: 'linux/arm64',
                targetStage: 'build',
            })
        )
        expect(withPlatform).toEqual({ image: 'tag' })
        expect(image).toHaveBeenCalledWith(
            dir,
            'tag',
            expect.objectContaining({
                platform: 'linux/arm64',
                target: 'build',
            })
        )
    })

    it('turns build args into ARG/ENV lines in the generated Dockerfile', () => {
        const dockerfile = renderStaticSiteDockerfile({
            buildCommand: 'npm run build',
            buildArgs: { PUBLIC_FLAG: '1' },
        })
        expect(dockerfile).toContain('ARG PUBLIC_FLAG')
        expect(dockerfile).toContain('ENV PUBLIC_FLAG=$PUBLIC_FLAG')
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
