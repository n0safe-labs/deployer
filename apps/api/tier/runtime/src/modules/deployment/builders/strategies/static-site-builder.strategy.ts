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
    buildImage?: string | undefined
    buildArgs?: Readonly<Record<string, string>> | undefined
}): string {
    const outputDir = normalizePublishDir(input.outputDir ?? 'dist')
    const buildCommand = input.buildCommand.trim()
    if (buildCommand.length === 0) {
        throw new RuntimeInvalid({
            reason: 'Static builder requires a non-empty build command',
        })
    }
    const buildImage = (input.buildImage ?? 'node:22-alpine').trim()
    const argLines = Object.entries(input.buildArgs ?? {})
        .filter(([key]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(key))
        .flatMap(([key]) => [`ARG ${key}`, `ENV ${key}=$${key}`])
    return [
        '# syntax=docker/dockerfile:1',
        `FROM ${buildImage} AS build`,
        'WORKDIR /app',
        'COPY . .',
        ...(argLines.length > 0 ? ['', ...argLines, ''] : []),
        `RUN ${buildCommand}`,
        'FROM nginx:1.27-alpine',
        `COPY --from=build /app/${outputDir} /usr/share/nginx/html`,
        `COPY ${STATIC_SITE_NGINX_CONF} /etc/nginx/conf.d/default.conf`,
        '',
    ].join('\n')
}

function assertNginxToken(value: string, field: string): void {
    if (/[\r\n;{}]/.test(value)) {
        throw new RuntimeInvalid({
            reason: `Static ${field} '${value}' contains characters nginx cannot take literally`,
        })
    }
}

function quoteHeaderValue(value: string): string {
    return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

export function renderStaticSiteNginxConfig(input: {
    indexFile?: string | undefined
    errorPage?: string | undefined
    headers?: Readonly<Record<string, string>> | undefined
    redirects?:
        | readonly {
              readonly from: string
              readonly to: string
              readonly status: 301 | 302 | 307 | 308
          }[]
        | undefined
}): string {
    const indexFile = (input.indexFile ?? 'index.html').replace(/^\/+/, '')
    const errorPage = (input.errorPage ?? '').replace(/^\/+/, '')
    const headerLines = Object.entries(input.headers ?? {}).map(
        ([name, value]) => {
            assertNginxToken(name, 'header')
            return `    add_header ${name} "${quoteHeaderValue(value)}" always;`
        }
    )
    const redirectLines = (input.redirects ?? []).map((redirect) => {
        assertNginxToken(redirect.from, 'redirect source')
        assertNginxToken(redirect.to, 'redirect target')
        const from = redirect.from.startsWith('/')
            ? redirect.from
            : `/${redirect.from}`
        return `    location = ${from} { return ${String(redirect.status)} ${redirect.to}; }`
    })
    return [
        'server {',
        '    listen 80;',
        '    root /usr/share/nginx/html;',
        `    index ${indexFile};`,
        ...(errorPage === ''
            ? []
            : [`    error_page 404 /${errorPage};`, '']),
        '',
        ...(headerLines.length > 0
            ? ['    # Saved static response headers.', ...headerLines, '']
            : []),
        ...(redirectLines.length > 0
            ? ['    # Exact-path redirects, before the SPA fallback.', ...redirectLines, '']
            : []),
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
        // The deploy path now carries `staticSite` (build command, publish dir,
        // index document, toolchain image) and the static runner reuses the docker
        // runner over the nginx image this strategy produces.
        return true
    }

    unavailableReason(): string {
        return ''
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
                buildCommand: staticSite.buildCommand ?? '',
                outputDir: staticSite.outputDir,
                buildImage: staticSite.buildImage,
            })
            const nginxConfig = renderStaticSiteNginxConfig({
                indexFile: staticSite.indexFile,
                errorPage: staticSite.errorPage,
                headers: staticSite.headers,
                redirects: staticSite.redirects,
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
                    ...(context.buildArgs &&
                    Object.keys(context.buildArgs).length > 0
                        ? { buildArgs: context.buildArgs }
                        : {}),
                }
            )

            return { image: context.imageTag }
        })
    }
}
