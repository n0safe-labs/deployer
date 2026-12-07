import {
    Box,
    Building2,
    Cloud,
    Cog,
    Database,
    Folder,
    Globe,
    Layers,
    Network,
    Plug,
    Route,
    Server,
    Split,
    Timer,
    Wrench,
    GitBranch,
    Blocks,
    type LucideIcon,
} from 'lucide-react'

import { cn, StatusMark } from '@deployer/ui/dashboard'

import { STATUS_WORD } from './view-model'

import type { EnvKind, InfraKind, InfraStatus } from '../types'

export const KIND_ICON: Record<InfraKind, LucideIcon> = {
    organization: Building2,
    group: Folder,
    project: Folder,
    environment: Layers,
    instance: Layers,
    domain: Globe,
    service: Box,
    database: Database,
    worker: Cog,
    job: Timer,
    tool: Wrench,
    router: Route,
    lb: Split,
    network: Network,
    provider: Plug,
    external: Cloud,
    platform: Server,
    preview: GitBranch,
    component: Blocks,
}

export function KindIcon({
    kind,
    className,
}: {
    kind: InfraKind
    className?: string
}) {
    const Icon = KIND_ICON[kind]
    return <Icon aria-hidden className={cn('size-4 shrink-0', className)} />
}

/**
 * An environment's box, tinted by what it is. The tint only helps: the box also carries the
 * word ("Production", "Preview") and a preview has a dashed border, so kind survives greyscale.
 */
export const ENV_BOX: Record<EnvKind, string> = {
    production: 'border-live/60 bg-live-soft/40',
    staging: 'border-foreground/25 bg-muted/60',
    development: 'border-border bg-background/60',
    custom: 'border-border bg-card/60',
}

/** The state of a node as a shape and a word; nothing for a container whose state is not known. */
export function StatusLine({
    status,
    className,
}: {
    status: InfraStatus
    className?: string
}) {
    const { tone, word } = STATUS_WORD[status]
    return (
        <StatusMark
            tone={tone}
            word={word}
            className={cn('text-xs', className)}
        />
    )
}
