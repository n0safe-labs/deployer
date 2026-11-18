'use client'

import { CircleAlert, KeyRound } from 'lucide-react'
import { useMemo } from 'react'

import {
    Alert,
    AlertDescription,
    AlertTitle,
} from '@n0safe-labs/ui/components/shadcn/alert'
import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@n0safe-labs/ui/components/shadcn/table'

import { EmptyState, PageSkeleton } from '@/components/dashboard'
import { useServiceList } from '@/domains/service/hooks'
import {
    AuthDashboardProjectsProjectId,
    AuthDashboardSettingsSecrets,
} from '@/routes'
import { useParams } from '@/routes/hooks'

import { InlineError } from '../../_components/workload/WorkloadStates'

/**
 * Project → Secrets (WEB-054).
 *
 * The API has no project/environment secret store yet: provider auth refs are
 * stored as free strings and nothing resolves them, while the only real secret
 * surface is the fleet platform secret under Settings. This page shows the
 * references that do exist, and says what cannot be done rather than offering a
 * dead Add/Rotate control.
 */
export function DashboardProjectSecretsView() {
    const { projectId } = useParams(AuthDashboardProjectsProjectId)
    const servicesQuery = useServiceList({ query: { limit: 100, offset: 0 } })

    const services = useMemo(
        () =>
            (servicesQuery.data?.data ?? []).filter(
                (service) => service.projectId === projectId
            ),
        [servicesQuery.data, projectId]
    )

    if (servicesQuery.isLoading)
        return (
            <PageSkeleton
                blocks={2}
                withStrip={false}
                header={false}
                label="Loading secret references"
            />
        )
    if (servicesQuery.error)
        return (
            <InlineError
                title="Could not load the project's services"
                error={servicesQuery.error}
                onRetry={() => {
                    void servicesQuery.refetch()
                }}
            />
        )

    return (
        <div className="space-y-6">
            <Alert>
                <CircleAlert className="size-4" />
                <AlertTitle>No project secret store yet</AlertTitle>
                <AlertDescription className="space-y-2">
                    <p>
                        The API stores each service&apos;s{' '}
                        <code>authSecretRef</code> as a plain string and
                        resolves nothing from it. There is no project- or
                        environment-scoped secret to create, read or rotate, so
                        this page does not offer those controls.
                    </p>
                    <p>
                        The only secret surface that exists is the fleet-wide
                        platform secret under Settings → Secrets, which shows
                        which node holds which generation — never a value.
                    </p>
                    <Button asChild size="sm" variant="outline">
                        <AuthDashboardSettingsSecrets.Link>
                            <KeyRound className="mr-1.5 size-3.5" />
                            Open Settings → Secrets
                        </AuthDashboardSettingsSecrets.Link>
                    </Button>
                </AlertDescription>
            </Alert>

            <Card>
                <CardHeader>
                    <CardTitle>
                        Secret references used by this project
                    </CardTitle>
                    <CardDescription>
                        Where each service says its source credentials come
                        from. A reference is configuration only until the API
                        resolves it (PROJ-023); the value is never displayed
                        here.
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    {services.length === 0 ? (
                        <EmptyState
                            icon={KeyRound}
                            title="No services yet"
                            description="Secret references belong to services. Create one and its provider reference will appear here."
                        />
                    ) : (
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>Service</TableHead>
                                    <TableHead>Provider</TableHead>
                                    <TableHead>Reference</TableHead>
                                    <TableHead>Resolved</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {services.map((service) => {
                                    const ref =
                                        service.providerConfig?.authSecretRef ??
                                        'default'
                                    return (
                                        <TableRow key={service.id}>
                                            <TableCell className="font-medium">
                                                {service.name}
                                            </TableCell>
                                            <TableCell>
                                                <Badge variant="outline">
                                                    {service.providerId}
                                                </Badge>
                                            </TableCell>
                                            <TableCell className="font-mono text-xs">
                                                {ref}
                                            </TableCell>
                                            <TableCell>
                                                <Badge variant="secondary">
                                                    built-in only
                                                </Badge>
                                            </TableCell>
                                        </TableRow>
                                    )
                                })}
                            </TableBody>
                        </Table>
                    )}
                </CardContent>
            </Card>
        </div>
    )
}
