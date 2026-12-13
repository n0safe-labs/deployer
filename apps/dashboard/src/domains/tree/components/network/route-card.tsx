'use client'

import { ExternalLink } from 'lucide-react'
import Link from 'next/link'

import {
    CopyButton,
    Disclosure,
    IconButton,
    StatusBadge,
} from '@deployer/ui/dashboard'

import { settingsHref, type RouteCardModel } from '../../routing-policy/routing'

import { RequestPath } from './request-path'

/**
 * One generated route: its public address, where each part came from (each chip opens that
 * setting), whether it is ready, and the request path on demand.
 */
export function RouteCard({ model }: { model: RouteCardModel }) {
    return (
        <article
            aria-label={`Route ${model.host}`}
            className="bg-card border-border rounded-lg border"
        >
            <div className="space-y-3 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                        <p className="text-muted-foreground text-sm">
                            {model.serviceName}
                        </p>
                        <div className="flex flex-wrap items-center gap-1">
                            <span className="font-mono text-xl break-all">
                                {model.host}
                            </span>
                            <CopyButton value={model.url} label="address" />
                            {model.placeholder ? null : (
                                <IconButton
                                    aria-label={`Open ${model.host} in a new tab`}
                                    size="sm"
                                    asChild
                                >
                                    <a
                                        href={model.url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                    >
                                        <ExternalLink aria-hidden />
                                    </a>
                                </IconButton>
                            )}
                        </div>
                        {model.placeholder ? (
                            <p className="text-muted-foreground text-sm">
                                A placeholder address. It works once a domain is
                                set.
                            </p>
                        ) : null}
                    </div>
                    <StatusBadge
                        tone={model.health.tone}
                        word={model.health.word}
                    />
                </div>
                <ul className="flex flex-wrap gap-2">
                    {model.chips.map((chip) => (
                        <li key={chip.label}>
                            <Link
                                href={settingsHref(model.path, chip.page)}
                                className="border-border hover:bg-muted inline-flex min-h-7 items-center gap-1.5 rounded-lg border px-2 text-sm"
                            >
                                <span className="text-muted-foreground">
                                    {chip.label}
                                </span>
                                <span className="font-medium">
                                    {chip.value}
                                </span>
                                <span className="sr-only">
                                    (opens the setting)
                                </span>
                            </Link>
                        </li>
                    ))}
                </ul>
            </div>
            <div className="border-border border-t">
                <Disclosure
                    title="Request path"
                    meta={`${String(model.steps.length)} steps`}
                    className="rounded-none border-0"
                >
                    <RequestPath steps={model.steps} path={model.path} />
                </Disclosure>
            </div>
        </article>
    )
}
