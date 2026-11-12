import { ArrowRight } from 'lucide-react'

import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'

import type { ComponentType, ReactNode } from 'react'

/** A typed route builder as `@/routes` generates them. */
export interface SettingsRoute {
    (): string
    Link: ComponentType<{ className?: string; children?: ReactNode }>
}

/** One settings area (or pointer) on the hub: icon, what it does, and where it lives. */
export function SettingsCard({
    title,
    description,
    icon: Icon,
    route,
    why,
    cta = 'Open',
    status,
}: {
    title: string
    description: ReactNode
    icon: ComponentType<{ className?: string }>
    route: SettingsRoute
    /** For pointers only: why this setting lives outside Settings. */
    why?: string
    cta?: string
    /** One live fact about this area ("Strict mode on"), shown under the description. */
    status?: ReactNode
}) {
    const RouteLink = route.Link
    return (
        <Card className="flex flex-col">
            <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                    <Icon className="text-muted-foreground size-4" />
                    {title}
                </CardTitle>
                <CardDescription>{description}</CardDescription>
            </CardHeader>
            <CardContent className="mt-auto space-y-3">
                {status ? (
                    <p role="status" className="text-sm font-medium">
                        {status}
                    </p>
                ) : null}
                {why ? (
                    <p className="text-muted-foreground text-sm">
                        Lives there because: {why}
                    </p>
                ) : null}
                <RouteLink className="text-primary inline-flex items-center gap-1 text-sm font-medium hover:underline">
                    {cta} <ArrowRight className="size-3.5" aria-hidden />
                    <span className="sr-only"> {title}</span>
                </RouteLink>
            </CardContent>
        </Card>
    )
}
