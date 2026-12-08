'use client'

import type { TemplateNodeFacts } from '@deployer/contracts-entities'
import {
    Field,
    Panel,
    Select,
    TextInput,
    Textarea,
} from '@deployer/ui/dashboard'

const ARCHITECTURES = [
    { value: 'unknown', label: 'Not reported' },
    { value: 'amd64', label: 'amd64' },
    { value: 'arm64', label: 'arm64' },
    { value: 'arm/v7', label: 'arm/v7' },
] as const

function imagesOf(value: string): string[] | undefined {
    const images = value
        .split(/[\n,]/)
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0)
    return images.length === 0 ? undefined : images
}

/**
 * The target-node facts compatibility is evaluated against. Everything starts
 * blank on purpose: a blank fact is `unknown`, not a presumed pass. A caller can
 * type the facts the node reported; the API never invents them.
 */
export function TargetFactsPanel({
    facts,
    onChange,
}: {
    facts: TemplateNodeFacts
    onChange: (next: TemplateNodeFacts) => void
}) {
    return (
        <Panel
            title="Target node facts"
            description="Only the facts entered here are evaluated. Leave a field blank when the node did not report it."
            padded
        >
            <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Architecture">
                    <Select
                        value={facts.architecture ?? 'unknown'}
                        onValueChange={(value) => {
                            onChange({
                                ...facts,
                                architecture:
                                    value === 'unknown' ? null : value,
                            })
                        }}
                        options={ARCHITECTURES}
                    />
                </Field>
                <Field
                    label="Container engine version"
                    hint="Semver, for example 25.0.2."
                >
                    <TextInput
                        value={facts.engineVersion ?? ''}
                        onChange={(event) => {
                            onChange({
                                ...facts,
                                engineVersion:
                                    event.target.value.trim() === ''
                                        ? null
                                        : event.target.value.trim(),
                            })
                        }}
                        placeholder="25.0.2"
                        autoComplete="off"
                    />
                </Field>
                <Field label="Operating system">
                    <TextInput
                        value={facts.os ?? ''}
                        onChange={(event) => {
                            onChange({
                                ...facts,
                                os:
                                    event.target.value.trim() === ''
                                        ? null
                                        : event.target.value.trim(),
                            })
                        }}
                        placeholder="linux"
                        autoComplete="off"
                    />
                </Field>
                <Field
                    label="Available images"
                    hint="Comma or newline separated image references."
                >
                    <Textarea
                        value={(facts.availableImages ?? []).join('\n')}
                        onChange={(event) => {
                            onChange({
                                ...facts,
                                availableImages: imagesOf(event.target.value),
                            })
                        }}
                        rows={3}
                        placeholder="postgres:16-alpine"
                    />
                </Field>
            </div>
        </Panel>
    )
}
