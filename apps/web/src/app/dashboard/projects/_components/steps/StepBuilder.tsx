'use client'

import { Check, Sparkles, Container } from 'lucide-react'

import {
    Alert,
    AlertDescription,
    AlertTitle,
} from '@n0safe-labs/ui/components/shadcn/alert'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { cn } from '@n0safe-labs/ui/lib/utils'

import { FormField } from '@/components/forms'

import { AutocompleteField } from './autocomplete-field'
import { useRunnerDetection } from './runner-detection-context'
import { BUILD_METHOD_META, type BuildMethod } from './runner-presets'
import { Section } from './step-section'

import type { CreateServiceFormApi } from '../CreateService.hook'

const ROOT_PATH_PRESETS = [
    '/',
    './apps/web',
    './apps/api',
    './packages/app',
    './client',
    './server',
    './src',
] as const
const BUILD_CONTEXT_PRESETS = [
    '.',
    './src',
    './apps/web',
    './packages/app',
    './client',
    './server',
    '../..',
] as const
const DOCKERFILE_PRESETS = [
    'Dockerfile',
    './Dockerfile',
    'docker/Dockerfile',
    'build/Dockerfile',
    'Dockerfile.prod',
    'Dockerfile.dev',
] as const
const COMPOSE_PRESETS = [
    'docker-compose.yml',
    'docker-compose.yaml',
    'compose.yml',
    'compose.yaml',
    'docker-compose.prod.yml',
] as const

/** Compact single-line picker for the build method. */
function BuildMethodPicker({
    value,
    onChange,
}: {
    value: BuildMethod
    onChange: (v: BuildMethod) => void
}) {
    return (
        <div className="grid gap-1.5 sm:grid-cols-3">
            {BUILD_METHOD_META.map((opt) => {
                const Icon = opt.icon
                const selected = value === opt.value
                return (
                    <button
                        key={opt.value}
                        type="button"
                        onClick={() => {
                            onChange(opt.value)
                        }}
                        className={cn(
                            'flex items-start gap-2 rounded-lg border px-2.5 py-2 text-left transition-all',
                            selected
                                ? 'border-primary bg-primary/10 ring-primary ring-1'
                                : 'border-border bg-background/40 hover:border-primary/40 hover:bg-muted/40'
                        )}
                    >
                        <Icon
                            aria-hidden
                            className={cn(
                                'mt-0.5 size-4 shrink-0',
                                selected
                                    ? 'text-primary'
                                    : 'text-muted-foreground'
                            )}
                        />
                        <span className="min-w-0">
                            <span className="block text-sm leading-tight font-medium">
                                {opt.label}
                            </span>
                            <span className="text-muted-foreground mt-0.5 block text-xs leading-snug">
                                {opt.description}
                            </span>
                        </span>
                        {selected && (
                            <Check aria-hidden className="text-primary ml-auto size-4 shrink-0" />
                        )}
                    </button>
                )
            })}
        </div>
    )
}

/**
 * Step 3 — Builder. How the container image is produced from the source.
 * Pure build concerns only (no runner/deploy fields here).
 */
export function StepBuilder({ form }: { form: CreateServiceFormApi }) {
    const { hints } = useRunnerDetection()

    return (
        <form.Subscribe
            selector={(s) => ({ method: s.values.runner.build.method })}
            children={({ method }) => (
                <div className="space-y-4">
                    {/* Detection hint — compact one-liner */}
                    {hints && (
                        <Alert className="border-primary/30 bg-primary/5 py-2">
                            <Sparkles aria-hidden className="text-primary size-4" />
                            <AlertTitle className="text-xs">
                                Build detection
                            </AlertTitle>
                            <AlertDescription className="text-xs">
                                {[
                                    hints.language
                                        ? `Language: ${hints.language}`
                                        : null,
                                    hints.framework
                                        ? `Framework: ${hints.framework}`
                                        : null,
                                    hints.packageManager
                                        ? `PM: ${hints.packageManager}`
                                        : null,
                                    hints.nodeVersion
                                        ? `Node ${hints.nodeVersion}`
                                        : null,
                                    hints.dockerfilePath
                                        ? `Dockerfile: ${hints.dockerfilePath}`
                                        : null,
                                    hints.composeFile
                                        ? `Compose: ${hints.composeFile}`
                                        : null,
                                ]
                                    .filter(Boolean)
                                    .join(' · ') || 'No build hints detected.'}
                            </AlertDescription>
                        </Alert>
                    )}

                    {/* Build method */}
                    <Section
                        title="Build method"
                        description="The builder turns your source code into a container image that the runner then starts. Auto-detect is a safe default."
                    >
                        <form.Field
                            name="runner.build.method"
                            children={(f) => (
                                <BuildMethodPicker
                                    value={f.state.value}
                                    onChange={(v) => {
                                        f.handleChange(v)
                                    }}
                                />
                            )}
                        />
                    </Section>

                    {method === 'external' ? (
                        <Alert>
                            <Container aria-hidden className="size-4" />
                            <AlertTitle className="text-xs">
                                No build step
                            </AlertTitle>
                            <AlertDescription className="text-xs">
                                The container image reference comes from the
                                Source step — nothing is built on the node.
                            </AlertDescription>
                        </Alert>
                    ) : (
                        <Section
                            title="Build configuration"
                            description="Paths and commands used to produce the image."
                        >
                            <div className="grid gap-3 sm:grid-cols-2">
                                <form.Field
                                    name="runner.build.rootPath"
                                    children={(f) => (
                                        <FormField
                                            label="Root path"
                                            hint="Folder of the repository that contains your app (use / for the whole repo, or a sub-folder in a monorepo)."
                                        >
                                            <AutocompleteField
                                                value={f.state.value ?? ''}
                                                onChange={(v) => {
                                                    f.handleChange(v)
                                                }}
                                                options={ROOT_PATH_PRESETS}
                                                placeholder="/"
                                                detected={hints?.rootPath}
                                            />
                                        </FormField>
                                    )}
                                />
                                <form.Field
                                    name="runner.build.buildContext"
                                    children={(f) => (
                                        <FormField
                                            label="Build context"
                                            hint="Folder sent to the build, relative to the root path."
                                        >
                                            <AutocompleteField
                                                value={f.state.value ?? ''}
                                                onChange={(v) => {
                                                    f.handleChange(v)
                                                }}
                                                options={BUILD_CONTEXT_PRESETS}
                                                placeholder="."
                                                detected={hints?.buildContext}
                                            />
                                        </FormField>
                                    )}
                                />
                                {method === 'dockerfile' && (
                                    <form.Field
                                        name="runner.build.dockerfilePath"
                                        children={(f) => (
                                            <FormField
                                                label="Dockerfile path"
                                                hint="Location of the Dockerfile in the repository."
                                            >
                                                <AutocompleteField
                                                    value={f.state.value ?? ''}
                                                    onChange={(v) => {
                                                        f.handleChange(v)
                                                    }}
                                                    options={DOCKERFILE_PRESETS}
                                                    placeholder="Dockerfile"
                                                    detected={
                                                        hints?.dockerfilePath
                                                    }
                                                />
                                            </FormField>
                                        )}
                                    />
                                )}
                                {method === 'dockerfile' && (
                                    <form.Field
                                        name="runner.build.composeFile"
                                        children={(f) => (
                                            <FormField
                                                label="Compose file (optional)"
                                                hint="Optional path to a compose file in the repository, kept as a reference."
                                            >
                                                <AutocompleteField
                                                    value={f.state.value ?? ''}
                                                    onChange={(v) => {
                                                        f.handleChange(v)
                                                    }}
                                                    options={COMPOSE_PRESETS}
                                                    placeholder="docker-compose.yml"
                                                    detected={
                                                        hints?.composeFile
                                                    }
                                                />
                                            </FormField>
                                        )}
                                    />
                                )}
                                {(method === 'nixpacks' ||
                                    method === 'buildpack' ||
                                    method === 'railpack') && (
                                    <>
                                        <form.Field
                                            name="runner.build.buildCommand"
                                            children={(f) => (
                                                <FormField
                                                    label="Build command"
                                                    hint="Optional. The command that compiles your app during the build."
                                                >
                                                    <Input
                                                        value={
                                                            f.state.value ?? ''
                                                        }
                                                        onChange={(e) => {
                                                            f.handleChange(
                                                                e.target.value
                                                            )
                                                        }}
                                                        placeholder="npm run build"
                                                    />
                                                </FormField>
                                            )}
                                        />
                                        <form.Field
                                            name="runner.build.runCommand"
                                            children={(f) => (
                                                <FormField
                                                    label="Run command"
                                                    hint="Optional. The command the container runs to start your app."
                                                >
                                                    <Input
                                                        value={
                                                            f.state.value ?? ''
                                                        }
                                                        onChange={(e) => {
                                                            f.handleChange(
                                                                e.target.value
                                                            )
                                                        }}
                                                        placeholder="npm start"
                                                    />
                                                </FormField>
                                            )}
                                        />
                                    </>
                                )}
                            </div>
                        </Section>
                    )}
                </div>
            )}
        />
    )
}
