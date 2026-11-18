import { writeFile } from 'node:fs/promises'
import path from 'node:path'

import { Effect } from 'effect'

import type { DockerEngineShape } from '@deployer/docker'

import { RuntimeInvalid } from '../../../../core/runtime.errors'

import type {
    BuilderStrategy,
    BuilderStrategyContext,
} from '../base/builder-strategy.interface'

export const STATIC_SITE_DOCKERFILE = 'Dockerfile.deployer.static'
export const STATIC_SITE_NGINX_CONF = 'nginx.deployer.static.conf'

/** A publish path is relative and inside the context; `..` or an absolute path would escape it. */
function normalizePublishDir(outputDir: string): string {
    const normalized = path.posix.normalize(outputDir.replace(/\\/g, '/'))
    if (
        normalized.startsWith('/') ||
        normalized === '..' ||
        normalized.startsWith('../')
    ) {
        throw new RuntimeInvalid({
            reason: `Static publish directory '${outputDir}' must be a relative path inside the repository`,
        })
    }
    return normalized === '.' ? '.' : normalized.replace(/\/+$/, '')
}

export function renderStaticSiteDockerfile(input: {
    buildCommand: string
    outputDir?: string | undefined
}): string {
    const outputDir = normalizePublishDir(input.outputDir ?? 'dist')
    const buildCommand = input.buildCommand.trim()
    if (buildCommand.length === 0) {
        throw new RuntimeInvalid({
            reason: 'Static builder requires a non-empty build command',
        })
    }
    return [
        '# syntax=docker/dockerfile:1',
        'FROM node:22-alpine AS build',
        'WORKDIR /app',
        'COPY . .',
        `RUN ${buildCommand}`,
        'FROM nginx:1.27-alpine',
        `COPY --from=build /app/${outputDir} /usr/share/nginx/html`,
        `COPY ${STATIC_SITE_NGINX_CONF} /etc/nginx/conf.d/default.conf`,
        '',
    ].join('\n')
}

export function renderStaticSiteNginxConfig(input: {
    indexFile?: string | undefined
}): string {
    const indexFile = (input.indexFile ?? 'index.html').replace(/^\/+/, '')
    return [
        'server {',
        '    listen 80;',
        '    root /usr/share/nginx/html;',
        `    index ${indexFile};`,
        '',
        '    # Hashed assets never change under the same name.',
        '    location /assets/ {',
        '        try_files $uri =404;',
        '        add_header Cache-Control "public, max-age=31536000, immutable";',
        '    }',
        '',
        '    # SPA fallback: unknown paths render the entry document.',
        '    location / {',
        `        try_files $uri $uri/ /${indexFile};`,
        '    }',
        '}',
        '',
    ].join('\n')
}

/**
 * `static` — no Dockerfile in the repository: run the build command, then serve
 * the publish directory from nginx with an SPA fallback and immutable asset
 * caching. The Dockerfile and nginx config are generated INSIDE the build
 * context so the Docker daemon sees them like any other build input.
 */
export class StaticSiteBuilderStrategy implements BuilderStrategy {
    readonly builderType = 'static'

    constructor(private readonly engine: DockerEngineShape) {}

    isAvailable(): boolean {
        // Implemented, but not reachable from a deployment: nothing in the deploy path builds the
        // `staticSite` input this strategy requires (build command + publish dir), and the static
        // runtime runner is still missing (DEPLOY-039). Reporting it as available is what made the
        // catalog offer a choice that could only fail, so it is reported unavailable with the reason.
        return false
    }

    unavailableReason(): string {
        return "the 'static' builder needs a build command and a publish directory that no deploy path supplies yet, and the static runtime runner is not implemented (DEPLOY-039) — add a Dockerfile or use the dockerfile builder to serve static files"
    }

    build(
        context: BuilderStrategyContext
    ): ReturnType<BuilderStrategy['build']> {
        return Effect.gen({ self: this }, function* () {
            const staticSite = context.staticSite
            if (!staticSite) {
                return yield* new RuntimeInvalid({
                    reason: "Builder 'static' requires a build command and publish directory",
                })
            }
            const dockerfile = renderStaticSiteDockerfile({
                buildCommand: staticSite.buildCommand,
                outputDir: staticSite.outputDir,
            })
            const nginxConfig = renderStaticSiteNginxConfig({
                indexFile: staticSite.indexFile,
            })
            yield* Effect.tryPromise({
                try: async () => {
                    await writeFile(
                        path.join(
                            context.buildContextPath,
                            STATIC_SITE_DOCKERFILE
                        ),
                        dockerfile,
                        'utf8'
                    )
                    await writeFile(
                        path.join(
                            context.buildContextPath,
                            STATIC_SITE_NGINX_CONF
                        ),
                        nginxConfig,
                        'utf8'
                    )
                },
                catch: (cause) =>
                    new RuntimeInvalid({
                        reason: `Could not write the static site build files: ${cause instanceof Error ? cause.message : String(cause)}`,
                    }),
            })

            yield* this.engine.build.image(
                context.buildContextPath,
                context.imageTag,
                {
                    dockerfileName: STATIC_SITE_DOCKERFILE,
                    ...(context.onProgressLine
                        ? { onProgressLine: context.onProgressLine }
                        : {}),
                    ...(context.cacheFrom && context.cacheFrom.length > 0
                        ? { cacheFrom: context.cacheFrom }
                        : {}),
                    ...(context.cacheTo && context.cacheTo.length > 0
                        ? { cacheTo: context.cacheTo }
                        : {}),
                    ...(context.registryConfig &&
                    Object.keys(context.registryConfig).length > 0
                        ? { registryConfig: context.registryConfig }
                        : {}),
                }
            )

            return { image: context.imageTag }
        })
    }
}
