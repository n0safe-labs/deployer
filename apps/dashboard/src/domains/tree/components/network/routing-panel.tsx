'use client'

import { ArrowDown, ArrowRight, Plus } from 'lucide-react'
import Link from 'next/link'
import { useState } from 'react'

import {
    Button,
    CodeBlock,
    Disclosure,
    EmptyState,
    Panel,
    Section,
    StatusMark,
} from '@deployer/ui/dashboard'

import { pathOfNode } from '../../core/path'
import {
    exposePreview,
    routeCards,
    routeSetup,
    settingsHref,
    type ExposePreview,
    type SetupItem,
} from '../../routing-policy/routing'
import { useTree } from '../../core/store'
import { traefikConfig } from '../../routing-policy/traefik'

import { ExposePortSheet } from './expose-port-sheet'
import { RouteCard } from './route-card'

/** Before and after: what exposing the first port would do, computed from the tree. */
function BeforeAfter({ preview }: { preview: ExposePreview }) {
    return (
        <div className="space-y-3">
            <p className="font-medium">
                Expose port {preview.port} of {preview.serviceName}{' '}
                <span aria-hidden>→</span> <span className="sr-only">to </span>
                <span className="font-mono break-all">{preview.host}</span>
            </p>
            <div className="grid gap-2 sm:grid-cols-[1fr_auto_1fr] sm:items-center">
                <div className="border-border bg-muted/40 rounded-lg border p-3">
                    <p className="text-muted-foreground text-sm">Before</p>
                    <p className="font-mono">
                        {preview.serviceName}:{preview.port}
                    </p>
                    <p className="text-muted-foreground text-sm">
                        Only services inside can call it.
                    </p>
                </div>
                <ArrowRight
                    aria-hidden
                    className="text-muted-foreground mx-auto hidden size-5 sm:block"
                />
                <ArrowDown
                    aria-hidden
                    className="text-muted-foreground mx-auto size-5 sm:hidden"
                />
                <div className="border-foreground rounded-lg border border-dashed p-3">
                    <p className="text-muted-foreground text-sm">After</p>
                    <p className="font-mono break-all">
                        https://{preview.host}
                    </p>
                    <p className="text-muted-foreground text-sm">
                        {preview.domain === null
                            ? 'Anyone on the internet, once a domain is set.'
                            : 'Anyone on the internet, with an automatic certificate.'}
                    </p>
                </div>
            </div>
        </div>
    )
}

/** What a public route still needs, one row each, with a button to the setting that fixes it. */
function SetupRows({
    items,
    path,
}: {
    items: readonly SetupItem[]
    path: string
}) {
    return (
        <ul className="divide-border border-border divide-y rounded-lg border">
            {items.map((item) => (
                <li
                    key={item.id}
                    className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-3"
                >
                    <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-2 font-medium">
                            {item.label}
                            <StatusMark
                                tone={item.met ? 'live' : 'idle'}
                                word={item.met ? 'Set' : 'Missing'}
                            />
                        </p>
                        <p className="text-muted-foreground text-sm">
                            {item.detail}
                        </p>
                    </div>
                    {item.met ? null : (
                        <Button size="sm" asChild>
                            <Link href={settingsHref(path, item.page)}>
                                {item.action}
                            </Link>
                        </Button>
                    )}
                </li>
            ))}
        </ul>
    )
}

/** The generated routes below this group, each as a card, and what to do when there is none. */
export function RoutingPanel({ groupId }: { groupId: string }) {
    const { state } = useTree()
    const [open, setOpen] = useState(false)
    const cards = routeCards(state, groupId)
    const preview = exposePreview(state, groupId)
    const setup = routeSetup(state, groupId)
    const missing = setup.filter((item) => !item.met)
    const path = pathOfNode(state, groupId)

    return (
        <>
            <div className="space-y-4">
                <Panel
                    title="Public routes"
                    meta={String(cards.length)}
                    description="A public port gets an address, a certificate and a backend. Each part says which setting decided it."
                    actions={
                        cards.length === 0 ? null : (
                            <Button
                                size="sm"
                                iconStart={<Plus aria-hidden />}
                                onClick={() => {
                                    setOpen(true)
                                }}
                            >
                                Expose another port
                            </Button>
                        )
                    }
                >
                    {cards.length === 0 ? (
                        preview === null ? (
                            <EmptyState
                                title="No service in this group yet"
                                hint="Add a service first. Then you can expose one of its ports to the internet."
                            />
                        ) : (
                            <div className="space-y-6 p-4">
                                <Section title="What would happen" as="h3">
                                    <BeforeAfter preview={preview} />
                                </Section>
                                <Section
                                    title="What a public route needs"
                                    as="h3"
                                    description="A public port needs a domain, and a DNS provider to write its records."
                                >
                                    <SetupRows items={setup} path={path} />
                                </Section>
                                <Button
                                    variant="primary"
                                    iconStart={<Plus aria-hidden />}
                                    onClick={() => {
                                        setOpen(true)
                                    }}
                                >
                                    Expose a port
                                </Button>
                            </div>
                        )
                    ) : (
                        <ul className="space-y-3 p-4">
                            {cards.map((card) => (
                                <li key={card.key}>
                                    <RouteCard model={card} />
                                </li>
                            ))}
                        </ul>
                    )}
                </Panel>
                {cards.length > 0 && missing.length > 0 ? (
                    <Panel title="Finish setting up" padded>
                        <SetupRows items={missing} path={path} />
                    </Panel>
                ) : null}
                {cards.length === 0 ? null : (
                    <Disclosure title="Show as Traefik configuration">
                        <CodeBlock
                            label="Traefik configuration"
                            code={traefikConfig(state, groupId)}
                            lang="yaml"
                        />
                    </Disclosure>
                )}
            </div>
            <ExposePortSheet
                groupId={groupId}
                open={open}
                onOpenChange={setOpen}
                intent="expose"
            />
        </>
    )
}
