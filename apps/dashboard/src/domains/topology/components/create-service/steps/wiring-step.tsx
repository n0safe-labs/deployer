'use client'

import { Check } from 'lucide-react'

import {
    Checkbox,
    cn,
    CodeBlock,
    Field,
    InlineAlert,
    Select,
    TextInput,
} from '@deployer/ui/dashboard'

import type { VisibleEnvironment } from '@/domains/tree/environments/environments'
import { slugOf } from '@/domains/tree/core/path'

import {
    type ComponentDraft,
    type LinkDraft,
} from '../../../create/create-draft'
import { TIERS, type Tier } from '../../../create/manifest'

import type { ReachChoice } from '../ports-editor'
import type { Exposure } from '../../../core/types'
import type { ReactNode } from 'react'

function asTier(value: string, fallback: Tier): Tier {
    return TIERS.find((entry) => entry.value === value)?.value ?? fallback
}
function asReach(value: string, fallback: Exposure): Exposure {
    const all: Exposure[] = [
        'process',
        'service',
        'project',
        'global',
        'public',
    ]
    return all.find((entry) => entry === value) ?? fallback
}

/**
 * What the components share: the links between them, how far each port reaches, who owns the
 * service, and which environments it runs in. The last block reads the whole thing back as text.
 */
export function WiringStep({
    drafts,
    links,
    onDrafts,
    onLinks,
    choices,
    tier,
    onTier,
    owner,
    onOwner,
    environments,
    chosen,
    onToggleEnvironment,
    manifest,
    problems,
    setup,
    generatedHost,
    serviceName,
}: {
    drafts: readonly ComponentDraft[]
    links: readonly LinkDraft[]
    onDrafts: (next: ComponentDraft[]) => void
    onLinks: (next: LinkDraft[]) => void
    choices: readonly ReachChoice[]
    tier: Tier
    onTier: (next: Tier) => void
    owner: string
    onOwner: (next: string) => void
    environments: readonly VisibleEnvironment[]
    chosen: ReadonlySet<string>
    onToggleEnvironment: (name: string) => void
    manifest: string
    problems: readonly string[]
    /** The "Before this can run" box: a public port can add a domain or a DNS provider to it. */
    setup: ReactNode
    /** The base of the generated address, or null when the install has none. */
    generatedHost: string | null
    /** The service's name, for its generated address. */
    serviceName: string
}) {
    const patchLink = (key: string, change: Partial<LinkDraft>) => {
        onLinks(
            links.map((link) =>
                link.key === key ? { ...link, ...change } : link
            )
        )
    }
    const withPorts = drafts.filter((draft) => draft.ports.length > 0)
    const hasPublicPort = drafts.some((draft) =>
        draft.ports.some((port) => port.exposure === 'public')
    )
    const slug = slugOf(serviceName)
    // One environment is not a choice: no chips, just a sentence. Chips appear when there is something to pick.
    const single = environments.length === 1 ? environments[0] : undefined

    return (
        <div className="space-y-8">
            {setup}
            {problems.length > 0 ? (
                <InlineAlert
                    tone="warn"
                    title="Fix these before you create the service"
                >
                    <ul className="list-disc space-y-1 pl-5">
                        {problems.map((problem) => (
                            <li key={problem}>{problem}</li>
                        ))}
                    </ul>
                </InlineAlert>
            ) : null}

            {drafts.length > 1 ? (
                <section aria-labelledby="wiring-links" className="space-y-3">
                    <div>
                        <h3
                            id="wiring-links"
                            className="font-display text-xl font-semibold"
                        >
                            Links between components
                        </h3>
                        <p className="text-muted-foreground text-sm">
                            A link gives one component the address of another,
                            under a name and an environment variable.
                        </p>
                    </div>
                    {links.length === 0 ? (
                        <p className="text-sm">
                            Nothing to link: these components do not call each
                            other.
                        </p>
                    ) : (
                        <ul className="space-y-3">
                            {links.map((link) => (
                                <li
                                    key={link.key}
                                    className="border-border space-y-3 rounded-lg border p-3"
                                >
                                    <Checkbox
                                        checked={link.enabled}
                                        onCheckedChange={(enabled) => {
                                            patchLink(link.key, { enabled })
                                        }}
                                        label={`${link.from} reaches ${link.to}`}
                                        {...(link.why === ''
                                            ? {}
                                            : { description: link.why })}
                                    />
                                    {link.enabled ? (
                                        <div className="grid gap-3 sm:grid-cols-2">
                                            <Field label="Name it is known by">
                                                <TextInput
                                                    value={link.alias}
                                                    mono
                                                    autoComplete="off"
                                                    onChange={(event) => {
                                                        patchLink(link.key, {
                                                            alias: event.target
                                                                .value,
                                                        })
                                                    }}
                                                />
                                            </Field>
                                            <Field
                                                label="Environment variable"
                                                optional
                                            >
                                                <TextInput
                                                    value={link.envVar}
                                                    mono
                                                    autoComplete="off"
                                                    onChange={(event) => {
                                                        patchLink(link.key, {
                                                            envVar: event.target
                                                                .value,
                                                        })
                                                    }}
                                                />
                                            </Field>
                                        </div>
                                    ) : null}
                                </li>
                            ))}
                        </ul>
                    )}
                </section>
            ) : null}

            {withPorts.length > 0 ? (
                <section aria-labelledby="wiring-ports" className="space-y-3">
                    <div>
                        <h3
                            id="wiring-ports"
                            className="font-display text-xl font-semibold"
                        >
                            How far each port reaches
                        </h3>
                        <p className="text-muted-foreground text-sm">
                            From its own process only, up to the public
                            internet. The narrowest that still works is the
                            safest.
                        </p>
                    </div>
                    <ul className="divide-border border-border divide-y rounded-lg border">
                        {withPorts.flatMap((draft) =>
                            draft.ports.map((port, index) => (
                                <li
                                    key={`${draft.key}-${String(index)}`}
                                    className="flex flex-wrap items-center justify-between gap-3 px-3 py-2"
                                >
                                    <span className="min-w-0 text-sm">
                                        <span className="font-medium">
                                            {drafts.length > 1
                                                ? `${draft.name} `
                                                : ''}
                                            {port.name}
                                        </span>
                                        <span className="text-muted-foreground font-mono text-xs">
                                            {' '}
                                            {String(port.number)}/
                                            {port.protocol}
                                        </span>
                                    </span>
                                    <Select
                                        aria-label={`Reach of ${draft.name} ${port.name}`}
                                        className="w-full sm:w-64"
                                        value={port.exposure}
                                        options={choices}
                                        onValueChange={(next) => {
                                            onDrafts(
                                                drafts.map((entry) =>
                                                    entry.key === draft.key
                                                        ? {
                                                              ...entry,
                                                              ports: entry.ports.map(
                                                                  (one, at) =>
                                                                      at ===
                                                                      index
                                                                          ? {
                                                                                ...one,
                                                                                exposure:
                                                                                    asReach(
                                                                                        next,
                                                                                        one.exposure
                                                                                    ),
                                                                            }
                                                                          : one
                                                              ),
                                                          }
                                                        : entry
                                                )
                                            )
                                        }}
                                    />
                                </li>
                            ))
                        )}
                    </ul>
                    {hasPublicPort && generatedHost !== null ? (
                        <p className="text-sm">
                            Address:{' '}
                            <span className="font-mono">
                                {slug === '' ? 'name' : slug}.{generatedHost}
                            </span>{' '}
                            (generated). Add your own domain later in Domains.
                        </p>
                    ) : null}
                </section>
            ) : null}

            <section aria-labelledby="wiring-owner" className="space-y-3">
                <h3
                    id="wiring-owner"
                    className="font-display text-xl font-semibold"
                >
                    Owner and importance
                </h3>
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                        label="Tier"
                        hint={TIERS.find((entry) => entry.value === tier)?.hint}
                    >
                        <Select
                            value={tier}
                            options={TIERS.map((entry) => ({
                                value: entry.value,
                                label: entry.label,
                            }))}
                            onValueChange={(next) => {
                                onTier(asTier(next, tier))
                            }}
                        />
                    </Field>
                    <Field
                        label="Owner"
                        optional
                        hint="The team or person to ask."
                    >
                        <TextInput
                            value={owner}
                            autoComplete="off"
                            onChange={(event) => {
                                onOwner(event.target.value)
                            }}
                        />
                    </Field>
                </div>
            </section>

            <section aria-labelledby="wiring-envs" className="space-y-3">
                <div>
                    <h3
                        id="wiring-envs"
                        className="font-display text-xl font-semibold"
                    >
                        Environments
                    </h3>
                    <p className="text-muted-foreground text-sm">
                        {environments.length === 0
                            ? 'No group above declares an environment, so the service gets one shared instance.'
                            : single !== undefined
                              ? `It runs in ${single.name}. Declare more environments on the group when you need them.`
                              : 'It gets one instance in each environment you keep on.'}
                    </p>
                </div>
                {environments.length <= 1 ? null : (
                    <ul className="flex flex-wrap gap-2">
                        {environments.map((entry) => {
                            const on = chosen.has(entry.name)
                            return (
                                <li key={entry.name}>
                                    <button
                                        type="button"
                                        aria-pressed={on}
                                        onClick={() => {
                                            onToggleEnvironment(entry.name)
                                        }}
                                        className={cn(
                                            'inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-sm font-medium',
                                            on
                                                ? 'border-primary bg-muted'
                                                : 'border-input bg-card text-muted-foreground hover:bg-muted'
                                        )}
                                    >
                                        {on ? (
                                            <Check
                                                aria-hidden
                                                className="size-4"
                                            />
                                        ) : null}
                                        {entry.name}
                                        <span className="sr-only">
                                            {on ? ', on' : ', off'}
                                        </span>
                                    </button>
                                </li>
                            )
                        })}
                    </ul>
                )}
            </section>

            <section aria-labelledby="wiring-manifest" className="space-y-3">
                <h3
                    id="wiring-manifest"
                    className="font-display text-xl font-semibold"
                >
                    What you are about to create
                </h3>
                <CodeBlock
                    code={manifest}
                    label="Service summary"
                    lang="yaml"
                />
            </section>
        </div>
    )
}
