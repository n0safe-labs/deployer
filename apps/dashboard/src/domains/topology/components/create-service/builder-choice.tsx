'use client'

import {
    Checkbox,
    Field,
    Select,
    Textarea,
    TextInput,
} from '@deployer/ui/dashboard'

import {
    BUILDER_KINDS,
    type BuilderKind,
    type BuildDecl,
    type TrailingSlash,
} from '@/domains/source/model'

import type { ComponentDraft } from '../../create/create-draft'

/** The builder choices the create call understands, in the order the form shows them. */
const CHOICES: readonly { value: BuilderKind; label: string }[] = [
    { value: 'auto', label: 'Auto' },
    { value: 'dockerfile', label: 'Dockerfile' },
    { value: 'static', label: 'Static' },
    { value: 'compose', label: 'Compose' },
    { value: 'nixpacks', label: 'Nixpacks' },
    { value: 'railpack', label: 'Railpack' },
    { value: 'buildpacks', label: 'Buildpack' },
]

function hintOf(builder: BuilderKind): string {
    return BUILDER_KINDS.find((entry) => entry.value === builder)?.hint ?? ''
}

function asBuilder(value: string): BuilderKind {
    return CHOICES.find((entry) => entry.value === value)?.value ?? 'auto'
}

function asTrailingSlash(value: string): TrailingSlash {
    return value === 'always' || value === 'never' ? value : 'ignore'
}

/**
 * The builder of the service's primary component, compact enough for the components step. It
 * edits the same `draft.build` the full Builder section reads, and shows exactly the fields the
 * create call accepts for the chosen builder. Auto leaves the choice to the platform.
 */
export function BuilderChoice({
    draft,
    onChange,
}: {
    draft: ComponentDraft
    onChange: (next: ComponentDraft) => void
}) {
    const build = draft.build
    const set = (patch: Partial<BuildDecl>) => {
        onChange({ ...draft, build: { ...build, ...patch } })
    }
    const changeBuilder = (next: BuilderKind) => {
        set({
            builder: next,
            ...(next === 'static' && build.outputDirectory.trim() === ''
                ? { outputDirectory: 'dist' }
                : {}),
            ...(next === 'static' && build.indexFile.trim() === ''
                ? { indexFile: 'index.html' }
                : {}),
            ...(next === 'static' ? { spaFallback: true } : {}),
            ...(next === 'compose' && build.composeFile.trim() === ''
                ? { composeFile: 'docker-compose.yml' }
                : {}),
        })
    }

    return (
        <section
            aria-label="Builder"
            className="border-border space-y-4 rounded-lg border p-4"
        >
            <div className="grid gap-4 sm:grid-cols-[minmax(0,16rem)_1fr] sm:items-end">
                <Field label="Builder" hint={hintOf(build.builder)}>
                    <Select
                        value={build.builder}
                        onValueChange={(next) => {
                            changeBuilder(asBuilder(next))
                        }}
                        options={CHOICES.map((entry) => ({
                            value: entry.value,
                            label: entry.label,
                            description: hintOf(entry.value),
                        }))}
                    />
                </Field>
                <p className="text-muted-foreground text-sm">
                    How the repository becomes the image this service runs.
                </p>
            </div>

            {build.builder === 'static' ? (
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                        label="Build command"
                        hint="Empty lets the platform choose from the repository."
                        optional
                    >
                        <TextInput
                            value={build.buildCommand}
                            placeholder="npm run build"
                            mono
                            autoComplete="off"
                            onChange={(event) => {
                                set({ buildCommand: event.target.value })
                            }}
                        />
                    </Field>
                    <Field
                        label="Output folder"
                        hint="The folder the build writes, relative to the component's folder."
                        optional
                    >
                        <TextInput
                            value={build.outputDirectory}
                            placeholder="dist"
                            mono
                            autoComplete="off"
                            onChange={(event) => {
                                set({
                                    outputDirectory: event.target.value.trim(),
                                })
                            }}
                        />
                    </Field>
                    <Field
                        label="Index file"
                        hint="Served for paths with no matching file. Empty uses index.html."
                        optional
                    >
                        <TextInput
                            value={build.indexFile}
                            placeholder="index.html"
                            mono
                            autoComplete="off"
                            onChange={(event) => {
                                set({ indexFile: event.target.value.trim() })
                            }}
                        />
                    </Field>
                    <Field
                        label="404 page"
                        hint="A file in the output folder served for a 404. Empty uses the SPA fallback."
                        optional
                    >
                        <TextInput
                            value={build.errorPage}
                            placeholder="404.html"
                            mono
                            autoComplete="off"
                            onChange={(event) => {
                                set({ errorPage: event.target.value.trim() })
                            }}
                        />
                    </Field>
                    <Field
                        label="Build image"
                        hint="The toolchain image the build command runs in. Empty uses the platform's default."
                        optional
                    >
                        <TextInput
                            value={build.buildImage}
                            placeholder="node:22-alpine"
                            mono
                            autoComplete="off"
                            onChange={(event) => {
                                set({ buildImage: event.target.value.trim() })
                            }}
                        />
                    </Field>
                    <Field
                        label="Trailing slash"
                        hint="Always adds a slash to extensionless paths, never removes it, ignore serves both."
                    >
                        <Select
                            value={build.trailingSlash}
                            onValueChange={(next) => {
                                set({ trailingSlash: asTrailingSlash(next) })
                            }}
                            options={[
                                { value: 'ignore', label: 'Ignore' },
                                { value: 'always', label: 'Always' },
                                { value: 'never', label: 'Never' },
                            ]}
                        />
                    </Field>
                    <div className="space-y-3 sm:self-end">
                        <Checkbox
                            checked={build.spaFallback}
                            onCheckedChange={(checked) => {
                                set({ spaFallback: checked })
                            }}
                            label="Single-page app fallback"
                            description="Unknown paths serve the index file, so client-side routes work on reload."
                        />
                        <Checkbox
                            checked={build.cleanUrls}
                            onCheckedChange={(checked) => {
                                set({ cleanUrls: checked })
                            }}
                            label="Clean URLs"
                            description="Serve /about from about.html. Directory indexes always work."
                        />
                    </div>
                    <Field
                        label="Cache-Control (default)"
                        hint="HTML and files outside /assets/. Empty sends no cache header."
                        optional
                    >
                        <TextInput
                            value={build.cacheControlDefault}
                            placeholder="public, max-age=0, must-revalidate"
                            mono
                            autoComplete="off"
                            onChange={(event) => {
                                set({
                                    cacheControlDefault:
                                        event.target.value.trim(),
                                })
                            }}
                        />
                    </Field>
                    <Field
                        label="Cache-Control (/assets/)"
                        hint="Hashed assets. Empty keeps the one-year immutable default."
                        optional
                    >
                        <TextInput
                            value={build.cacheControlAssets}
                            placeholder="public, max-age=31536000, immutable"
                            mono
                            autoComplete="off"
                            onChange={(event) => {
                                set({
                                    cacheControlAssets:
                                        event.target.value.trim(),
                                })
                            }}
                        />
                    </Field>
                </div>
            ) : null}

            {build.builder === 'compose' ? (
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                        label="Compose file"
                        hint="Relative to the component's folder."
                    >
                        <TextInput
                            value={build.composeFile}
                            placeholder="docker-compose.yml"
                            mono
                            autoComplete="off"
                            onChange={(event) => {
                                set({ composeFile: event.target.value.trim() })
                            }}
                        />
                    </Field>
                    <Field
                        label="Profiles"
                        hint="One profile per line. Empty activates none."
                        optional
                    >
                        <Textarea
                            value={build.composeProfiles.join('\n')}
                            rows={2}
                            mono
                            placeholder={'with-admin\nmonitoring'}
                            onChange={(event) => {
                                set({
                                    composeProfiles: event.target.value
                                        .split('\n')
                                        .map((line) => line.trim())
                                        .filter((line) => line !== ''),
                                })
                            }}
                        />
                    </Field>
                </div>
            ) : null}
        </section>
    )
}
