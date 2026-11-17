import { Boxes, Cpu } from 'lucide-react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import { Checkbox } from '@n0safe-labs/ui/components/shadcn/checkbox'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'
import { Switch } from '@n0safe-labs/ui/components/shadcn/switch'
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@n0safe-labs/ui/components/shadcn/table'

import {
    EmptyState,
    EnvironmentBadge,
    FilteredEmptyState,
    LineSkeleton,
    PageErrorState,
    PageFrame,
    PageHeader,
    ScopeLabel,
    StatStrip,
    StatStripItem,
    StatusBadge,
    StatusDot,
    StreamReconnectBanner,
    TableSkeleton,
} from '@/components/dashboard'
import { NoAccess } from '@/components/error/NoAccess'

import { ForceLightTheme } from './force-light-theme'

import type { ReactNode } from 'react'

const ROWS = [
    { name: 'api-01', image: 'ghcr.io/acme/api:1.4.2', status: 'running' },
    {
        name: 'worker-02',
        image: 'ghcr.io/acme/worker:0.9.0',
        status: 'degraded',
    },
    { name: 'cron-03', image: 'ghcr.io/acme/cron:2.0.1', status: 'exited' },
] as const

const TYPE_SCALE = [
    ['text-page-title', 'Page title'],
    ['text-section-title', 'Section title'],
    ['text-body', 'Body'],
    ['text-small', 'Small'],
    ['text-label', 'Label'],
    ['text-mono', 'mono 10.4.0'],
] as const

function Section({ title, children }: { title: string; children: ReactNode }) {
    return (
        <section className="space-y-3">
            <h2 className="text-label text-muted-foreground border-b pb-1 tracking-[0.14em] uppercase">
                {title}
            </h2>
            {children}
        </section>
    )
}

/** One labelled slot in the read-state gallery. */
function State({
    label,
    source,
    children,
}: {
    label: string
    source: string
    children: ReactNode
}) {
    return (
        <div className="space-y-2">
            <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="text-label font-medium">{label}</span>
                <span className="text-mono text-muted-foreground">
                    {source}
                </span>
            </div>
            <div className="border-border/60 min-h-32 rounded-lg border p-3">
                {children}
            </div>
        </div>
    )
}

function Primitives() {
    return (
        <>
            <Section title="Type scale">
                <div className="space-y-1">
                    {TYPE_SCALE.map(([className, sample]) => (
                        <p key={className} className={className}>
                            {sample}
                        </p>
                    ))}
                </div>
            </Section>

            <Section title="Surfaces & radius">
                <div className="grid gap-3 sm:grid-cols-2">
                    <Card>
                        <CardHeader>
                            <CardTitle>Card · surface</CardTitle>
                            <CardDescription>
                                bg-card · ring-foreground/10 · rounded-lg
                            </CardDescription>
                        </CardHeader>
                        <CardContent className="text-muted-foreground">
                            The only surface primitive. Insets use the same
                            component with a quieter fill.
                        </CardContent>
                    </Card>
                    <div className="bg-card/40 text-card-foreground space-y-1 rounded-lg p-4 text-xs">
                        <p className="text-sm font-medium">Inset fill</p>
                        <p className="text-muted-foreground">
                            bg-card/40 · no ring · rounded-lg
                        </p>
                    </div>
                </div>
            </Section>

            <Section title="Controls">
                <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                        {(
                            [
                                'default',
                                'outline',
                                'secondary',
                                'ghost',
                                'destructive',
                                'link',
                            ] as const
                        ).map((variant) => (
                            <Button key={variant} variant={variant} size="sm">
                                {variant}
                            </Button>
                        ))}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <Button size="xs">xs</Button>
                        <Button size="sm">sm</Button>
                        <Button>default</Button>
                        <Button size="lg">lg</Button>
                        <Button disabled>disabled</Button>
                    </div>
                    <Input placeholder="Service name" className="max-w-64" />
                    <div className="flex items-center gap-4">
                        <label className="flex items-center gap-2 text-sm">
                            <Switch /> Live updates
                        </label>
                        <label className="flex items-center gap-2 text-sm">
                            <Checkbox /> Include stopped
                        </label>
                    </div>
                </div>
            </Section>

            <Section title="Status, scope, environment">
                <div className="flex flex-wrap items-center gap-2">
                    {ROWS.map((row) => (
                        <StatusBadge key={row.name} status={row.status} />
                    ))}
                    <StatusBadge status="deploying" />
                    <StatusBadge status="not-a-known-status" />
                    <StatusDot status="running" label="Running" />
                    <StatusDot tone="danger" label="Failed" />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {(
                        [
                            'default',
                            'secondary',
                            'outline',
                            'success',
                            'warning',
                            'info',
                            'destructive',
                            'neutral',
                        ] as const
                    ).map((variant) => (
                        <Badge key={variant} variant={variant}>
                            {variant}
                        </Badge>
                    ))}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <ScopeLabel scope="mesh" />
                    <ScopeLabel scope="node" nodeName="edge-01" />
                    <EnvironmentBadge environment="production" />
                    <EnvironmentBadge environment="preview" />
                    <EnvironmentBadge environment="development" />
                    <EnvironmentBadge environment={null} />
                </div>
            </Section>

            <Section title="Data">
                <StatStrip label="Gallery vitals">
                    <StatStripItem
                        icon={Cpu}
                        label="Nodes"
                        value="4"
                        hint="2 ready"
                    />
                    <StatStripItem
                        label="Deployments"
                        value="128"
                        tone="live"
                    />
                    <StatStripItem label="Allocations" value={undefined} />
                    <StatStripItem label="Reads" value="—" tone="danger" />
                    <StatStripItem label="Budget" value="—" loading />
                </StatStrip>
                <Table>
                    <TableHeader>
                        <TableRow>
                            <TableHead>Container</TableHead>
                            <TableHead>Image</TableHead>
                            <TableHead>Status</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {ROWS.map((row) => (
                            <TableRow key={row.name}>
                                <TableCell className="font-medium">
                                    {row.name}
                                </TableCell>
                                <TableCell className="text-mono text-muted-foreground">
                                    {row.image}
                                </TableCell>
                                <TableCell>
                                    <StatusBadge status={row.status} />
                                </TableCell>
                            </TableRow>
                        ))}
                    </TableBody>
                </Table>
            </Section>
        </>
    )
}

function ReadStates() {
    return (
        <Section title="Read states">
            <div className="grid gap-4 sm:grid-cols-2">
                <State label="1 · Frame" source="PageFrame">
                    <PageFrame
                        eyebrow="Nodes"
                        title="Cluster nodes"
                        shape="table"
                        description="The page's own header while its reads stream."
                    />
                </State>

                <State
                    label="2 · Content skeleton"
                    source="TableSkeleton / LineSkeleton"
                >
                    <div className="space-y-4">
                        <TableSkeleton rows={3} columns={3} />
                        <LineSkeleton lines={2} />
                        <Skeleton className="h-4 w-1/2" />
                    </div>
                </State>

                <State label="3 · Empty" source="EmptyState">
                    <EmptyState
                        icon={Boxes}
                        title="No services yet"
                        description="Create a service to deploy it to this node."
                        action={{ label: 'Create service' }}
                        compact
                    />
                </State>

                <State label="4 · Filtered empty" source="FilteredEmptyState">
                    <FilteredEmptyState />
                </State>

                <State label="5 · Denied / missing" source="NoAccess">
                    <NoAccess />
                </State>

                <State label="6 · Route error" source="PageErrorState">
                    <PageErrorState
                        title="Nodes could not load"
                        message="The node registry did not answer."
                        digest="8f3a1c"
                    />
                </State>

                <State
                    label="7 · Section error / partial"
                    source="InlineError (extraction pending)"
                >
                    <div className="space-y-2">
                        <div className="flex flex-wrap items-center gap-2 text-sm">
                            <span
                                className="text-muted-foreground"
                                title="The allocations read failed (500)"
                            >
                                —
                            </span>
                            <span className="text-muted-foreground text-xs">
                                unavailable
                            </span>
                            <Button variant="ghost" size="xs">
                                Retry
                            </Button>
                        </div>
                        <div className="bg-warning-bg text-warning border-warning-border flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-xs">
                            <span>2 of 5 reads unavailable</span>
                            <Button variant="ghost" size="xs">
                                Retry all
                            </Button>
                        </div>
                    </div>
                </State>

                <State
                    label="8 · Offline / stream down"
                    source="StreamReconnectBanner"
                >
                    <div className="space-y-2">
                        <StreamReconnectBanner
                            status="disconnected"
                            lastEventAt={Date.UTC(2026, 0, 1, 12, 4, 11)}
                            lastError="socket closed (1006)"
                        />
                        <p className="text-muted-foreground text-xs">
                            Cached rows stay readable; the banner clears itself
                            on reconnect.
                        </p>
                    </div>
                </State>
            </div>
        </Section>
    )
}

function ThemeColumn({ theme }: { theme: 'light' | 'dark' }) {
    return (
        <div className={theme === 'dark' ? 'dark' : undefined}>
            <div className="bg-background text-foreground space-y-6 rounded-lg p-4">
                <div className="flex items-center gap-2">
                    <h2 className="text-section-title">
                        {theme === 'dark' ? 'Dark' : 'Light'}
                    </h2>
                    <Badge variant="outline">{theme}</Badge>
                </div>
                <Primitives />
                <ReadStates />
            </div>
        </div>
    )
}

/**
 * Dev-gated design-system gallery (C1). Static: no loader, no query, no
 * handlers — it renders from literals only, so it is safe on any deployment
 * and doubles as the visual-regression fixture.
 */
export function DevGallery() {
    return (
        <div className="bg-background text-foreground min-h-screen space-y-6 p-4 sm:p-6">
            <ForceLightTheme />
            <PageHeader
                eyebrow="Development only"
                title="Component & state gallery"
                description="Canonical primitives in both themes, plus the eight read states. Not part of the product UI."
            />
            <div className="grid gap-6 lg:grid-cols-2">
                <ThemeColumn theme="light" />
                <ThemeColumn theme="dark" />
            </div>
        </div>
    )
}
