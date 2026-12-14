'use client'

import { Network, Sparkles } from 'lucide-react'
import { useState } from 'react'

import { cn } from '@n0safe-labs/ui/lib/utils'

import { Tip } from '@deployer/ui/components/setup/info-tip'
import { StepHeader } from '@deployer/ui/components/setup/step-layout'
import { StepFooter } from '@deployer/ui/components/setup/wizard-footer'

interface Props {
    initialMode: 'local' | 'remote' | null
    onContinue: (mode: 'local' | 'remote') => void
}

export function ModeStep({ initialMode, onContinue }: Props) {
    const [selected, setSelected] = useState<'local' | 'remote' | null>(
        initialMode
    )

    return (
        <div className="flex flex-col gap-7">
            <StepHeader
                eyebrow="Welcome"
                title="How do you want to start?"
                description="Start a new instance, or join one that is already running."
            />

            <div
                role="radiogroup"
                aria-label="Setup mode"
                className="grid gap-4 md:grid-cols-2"
            >
                <ModeCard
                    icon={Sparkles}
                    title="Set up a new instance"
                    subtitle="This node starts the cluster"
                    description="Start from a clean slate. You'll create the admin account and the database that this cluster will be built on."
                    highlights={[
                        'Create admin account',
                        'Provision PostgreSQL',
                        'Bootstrap a fresh cluster',
                    ]}
                    tag="LOCAL"
                    selected={selected === 'local'}
                    onClick={() => {
                        setSelected('local')
                    }}
                />
                <ModeCard
                    icon={Network}
                    title="Join an existing cluster"
                    subtitle="Add this node to a running mesh"
                    description="Connect to a cluster that's already online. Authenticate through one of its peers and inherit its configuration."
                    highlights={[
                        'Verify cluster URL',
                        'Authenticate via a peer',
                        'Sync shared identity',
                    ]}
                    tag="REMOTE"
                    selected={selected === 'remote'}
                    onClick={() => {
                        setSelected('remote')
                    }}
                />
            </div>

            <StepFooter
                next={{
                    label: 'Continue',
                    disabled: selected === null,
                    disabledReason: 'Pick one of the two options first',
                    onClick: () => {
                        if (selected) onContinue(selected)
                    },
                }}
            />
        </div>
    )
}

function ModeCard({
    icon: Icon,
    title,
    subtitle,
    description,
    highlights,
    selected,
    onClick,
    tag,
}: {
    icon: typeof Network
    title: string
    subtitle: string
    description: string
    highlights: string[]
    selected: boolean
    onClick: () => void
    tag: string
}) {
    return (
        <Tip
            content={
                <>
                    <span>{description}</span>
                    <ul className="list-disc ps-4 opacity-90">
                        {highlights.map((h) => (
                            <li key={h}>{h}</li>
                        ))}
                    </ul>
                </>
            }
        >
            <button
                type="button"
                onClick={onClick}
                role="radio"
                aria-checked={selected}
                className={cn(
                    'group relative flex flex-col gap-4 rounded-xl border p-5 text-start transition-all duration-200',
                    'hover:border-primary/40 hover:bg-muted/40 focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none',
                    selected
                        ? 'border-primary bg-primary/[0.04] ring-primary shadow-[0_0_0_4px_color-mix(in_oklab,var(--primary)_10%,transparent)] ring-1'
                        : 'border-border bg-background/40'
                )}
            >
                <div className="flex items-start justify-between gap-3">
                    <div
                        className={cn(
                            'flex h-11 w-11 items-center justify-center rounded-lg transition-colors',
                            selected
                                ? 'bg-primary text-primary-foreground'
                                : 'bg-muted text-foreground'
                        )}
                    >
                        <Icon className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <span
                        className={cn(
                            'rounded-md px-2 py-1 font-mono text-[10px] font-medium tracking-[0.18em] transition-colors',
                            selected
                                ? 'bg-primary/10 text-primary'
                                : 'bg-muted/60 text-muted-foreground'
                        )}
                    >
                        {tag}
                    </span>
                </div>

                <div className="flex flex-col gap-1">
                    <h3 className="text-foreground text-base leading-tight font-semibold">
                        {title}
                    </h3>
                    <p className="text-foreground/80 text-sm font-medium">
                        {subtitle}
                    </p>
                    <p className="text-muted-foreground line-clamp-3 text-sm leading-relaxed">
                        {description}
                    </p>
                </div>
            </button>
        </Tip>
    )
}
