import { writeFile } from 'node:fs/promises'
import path from 'node:path'

import { Effect } from 'effect'

import type { DockerEngineShape } from '@deployer/docker'

import { RuntimeInvalid } from '../../../../../core/runtime.errors'

import type {
    BuilderStrategy,
    BuilderStrategyContext,
} from '../../base/builder-strategy.interface'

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

function headerLine(name: string, value: string, indent: string): string {
    assertNginxToken(name, 'header')
    // A newline would end the directive (or the response header) early.
    if (/[\r\n]/.test(value)) {
        throw new RuntimeInvalid({
            reason: `Static header '${name}' contains a newline`,
        })
    }
    return `${indent}add_header ${name} "${quoteHeaderValue(value)}" always;`
}

/** `/about` → `/about/`, `/about/` → `/about`; root and file-looking paths stay put. */
const TRAILING_SLASH_REWRITES = {
    always: 'rewrite ^((?:.*/)?[^/.]+)$ $1/ permanent;',
    never: 'rewrite ^((?:.*/)?[^/.]+)/$ $1 permanent;',
} as const

const DEFAULT_ASSET_CACHE_CONTROL = 'public, max-age=31536000, immutable'

export function renderStaticSiteNginxConfig(input: {
    indexFile?: string | undefined
    errorPage?: string | undefined
    spaFallback?: boolean | undefined
    trailingSlash?: 'always' | 'never' | 'ignore' | undefined
    cleanUrls?: boolean | undefined
    cacheControl?:
        | {
              readonly default?: string | undefined
              readonly assets?: string | undefined
          }
        | undefined
    headers?: Readonly<Record<string, string>> | undefined
    redirects?:
        | readonly {
              readonly from: string
              readonly to: string
              readonly status: 301 | 302 | 307 | 308
          }[]
        | undefined
}): string {
    const indexFile = (input.indexFile ?? 'index.html')
        .trim()
        .replace(/^\/+/, '')
    if (indexFile === '') {
        throw new RuntimeInvalid({
            reason: "Static index file cannot be empty; use 'index.html'",
        })
    }
    assertNginxToken(indexFile, 'index file')
    const rawErrorPage = (input.errorPage ?? '').trim().replace(/^\/+/, '')
    if (rawErrorPage !== '') assertNginxToken(rawErrorPage, 'error page')
    const errorPage = rawErrorPage
    const spaFallback = input.spaFallback ?? true
    const trailingSlash = input.trailingSlash ?? 'ignore'
    const cleanUrls = input.cleanUrls ?? false

    // `headers` remains the general map. `Cache-Control` is handled with the
    // cache-control option so the `/assets/` override cannot produce a duplicate
    // header (nginx replaces every parent `add_header` once a location declares one).
    const headerEntries = Object.entries(input.headers ?? {})
    const declaredCacheControl = headerEntries.find(
        ([name]) => name.toLowerCase() === 'cache-control'
    )?.[1]
    const staticHeaders = headerEntries.filter(
        ([name]) => name.toLowerCase() !== 'cache-control'
    )
    const defaultCacheControl =
        input.cacheControl?.default ?? declaredCacheControl
    const assetCacheControl =
        input.cacheControl?.assets ?? DEFAULT_ASSET_CACHE_CONTROL
    const serverHeaderLines = [
        ...staticHeaders.map(([name, value]) =>
            headerLine(name, value, '    ')
        ),
        ...(defaultCacheControl === undefined
            ? []
            : [headerLine('Cache-Control', defaultCacheControl, '    ')]),
    ]
    const assetHeaderLines = [
        ...staticHeaders.map(([name, value]) =>
            headerLine(name, value, '        ')
        ),
        headerLine('Cache-Control', assetCacheControl, '        '),
    ]
    const redirectLines = (input.redirects ?? []).map((redirect) => {
        assertNginxToken(redirect.from, 'redirect source')
        assertNginxToken(redirect.to, 'redirect target')
        const from = redirect.from.startsWith('/')
            ? redirect.from
            : `/${redirect.from}`
        return `    location = ${from} { return ${String(redirect.status)} ${redirect.to}; }`
    })
    const trailingSlashRewrite =
        trailingSlash === 'ignore'
            ? undefined
            : TRAILING_SLASH_REWRITES[trailingSlash]
    // `$uri/` makes nginx answer a directory without a slash with its own 301 to
    // the slash form. `never` must not have that redirect (it would undo the 301
    // above and loop), and `cleanUrls` trims the slash internally first (it would
    // redirect back to the slash form). Both name the index file explicitly.
    const directoryProbe =
        trailingSlash === 'never' || cleanUrls ? `$uri/${indexFile}` : '$uri/'
    const tryFiles = [
        '$uri',
        ...(cleanUrls ? ['$uri.html'] : []),
        directoryProbe,
        spaFallback ? `/${indexFile}` : '=404',
    ].join(' ')
    return [
        'server {',
        '    listen 80;',
        '    # Location headers stay relative, so a proxy (TLS, custom port) owns the URL.',
        '    absolute_redirect off;',
        '    root /usr/share/nginx/html;',
        `    index ${indexFile};`,
        ...(errorPage === '' ? [] : [`    error_page 404 /${errorPage};`]),
        '',
        ...(serverHeaderLines.length > 0
            ? ['    # Saved static response headers.', ...serverHeaderLines, '']
            : []),
        ...(redirectLines.length > 0
            ? [
                  '    # Exact-path redirects, before the SPA fallback.',
                  ...redirectLines,
                  '',
              ]
            : []),
        '    # Hashed assets never change under the same name.',
        '    location /assets/ {',
        '        try_files $uri =404;',
        ...assetHeaderLines,
        '    }',
        '',
        ...(cleanUrls
            ? ['    # Clean URLs: an extensionless path serves <path>.html.']
            : []),
        ...(spaFallback
            ? ['    # SPA fallback: unknown paths render the entry document.']
            : [
                  '    # Unknown paths are 404s; the error page is served when configured.',
              ]),
        '    location / {',
        ...(trailingSlashRewrite === undefined
            ? []
            : [
                  '        # Canonical trailing slash.',
                  `        ${trailingSlashRewrite}`,
                  '',
              ]),
        ...(cleanUrls
            ? [
                  '        # Clean URLs also resolve /about/ to about.html.',
                  '        rewrite ^(.+)/$ $1 break;',
                  '',
              ]
            : []),
        `        try_files ${tryFiles};`,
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
        // index document, toolchain image and hosting controls) and the static
        // runner reuses the docker runner over the nginx image this strategy
        // produces.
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
            // A generated custom-command Dockerfile (or a named one) arriving here
            // would be silently ignored — this strategy builds its own nginx
            // Dockerfile from `staticSite`. Refusing names the mismatch instead.
            if (context.dockerfileName !== null) {
                return yield* new RuntimeInvalid({
                    reason: `Builder 'static' cannot combine with a Dockerfile ('${context.dockerfileName}'): it generates its own nginx Dockerfile from the static-site inputs. Use the dockerfile builder for custom commands, or drop them and configure the static build command and publish directory`,
                })
            }
            // The generated Dockerfile has no secret-mount lines; a secret handed
            // here would either leak into argv/layers or be dropped. Refuse it.
            if (Object.keys(context.buildSecrets ?? {}).length > 0) {
                return yield* new RuntimeInvalid({
                    reason: `build secrets are only supported by the dockerfile builder and the generated custom-command Dockerfile, not by 'static': the generated static Dockerfile has no secret mounts, so the secret cannot reach the build without leaking it`,
                })
            }
            const dockerfile = renderStaticSiteDockerfile({
                buildCommand: staticSite.buildCommand ?? '',
                outputDir: staticSite.outputDir,
                buildImage: staticSite.buildImage,
                // Build args are real inputs here: they become ARG/ENV lines in the
                // build stage, matching the values handed to the engine below.
                ...(context.buildArgs &&
                Object.keys(context.buildArgs).length > 0
                    ? { buildArgs: context.buildArgs }
                    : {}),
            })
            const nginxConfig = renderStaticSiteNginxConfig({
                indexFile: staticSite.indexFile,
                errorPage: staticSite.errorPage,
                spaFallback: staticSite.spaFallback,
                trailingSlash: staticSite.trailingSlash,
                cleanUrls: staticSite.cleanUrls,
                cacheControl: staticSite.cacheControl,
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

            // FEAT-044: a static build is a plain image build, so the selector
            // can send it to the remote daemon; the generated files are already
            // inside the context dockerode tars and uploads.
            const engine = context.engine ?? this.engine
            yield* engine.build.image(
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
                    ...(context.platform ? { platform: context.platform } : {}),
                    ...(context.targetStage
                        ? { target: context.targetStage }
                        : {}),
                }
            )

            return { image: context.imageTag }
        })
    }
}
