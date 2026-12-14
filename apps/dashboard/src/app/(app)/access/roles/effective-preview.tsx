'use client'

import type { AccessRoleAssignment } from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    Dialog,
    DialogClose,
    DialogContent,
    EmptyState,
    ReadError,
} from '@deployer/ui/dashboard'

import { useRoleEffective } from '@/domains/access/hooks'
import {
    effectiveBuckets,
    roleScopeLabel,
} from '@/domains/access/models/role-model'

function PermissionList({
    title,
    permissions,
    tone,
}: {
    title: string
    permissions: readonly string[]
    tone?: 'muted' | 'danger'
}) {
    return (
        <div className="space-y-1">
            <p className="text-sm font-medium">
                {title}{' '}
                <span className="text-muted-foreground">
                    ({String(permissions.length)})
                </span>
            </p>
            {permissions.length === 0 ? (
                <p className="text-muted-foreground text-sm">None.</p>
            ) : (
                <div className="flex flex-wrap gap-1.5">
                    {permissions.map((permission) => (
                        <Badge
                            key={permission}
                            className={
                                tone === 'danger'
                                    ? 'border-fault text-fault'
                                    : tone === 'muted'
                                      ? 'text-muted-foreground'
                                      : undefined
                            }
                        >
                            {permission}
                        </Badge>
                    ))}
                </div>
            )}
        </div>
    )
}

/**
 * What this assignment actually lets the person do, computed by the identity service with the
 * same merge the gate uses. The dialog names the built-in, custom and denied grants separately so
 * a surprising "granted" has a visible source.
 */
export function EffectivePreview({
    assignment,
    onClose,
}: {
    assignment: AccessRoleAssignment
    onClose: () => void
}) {
    const query = useRoleEffective({
        subjectId: assignment.subjectId,
        scope: assignment.scope,
        ...(assignment.scopeId === null ? {} : { scopeId: assignment.scopeId }),
    })
    const data = query.data
    const buckets =
        data === undefined
            ? null
            : effectiveBuckets({
                  builtIn: data.builtIn,
                  custom: data.custom,
                  denied: data.denied,
              })

    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
        >
            <DialogContent
                title={`Effective access for ${assignment.subjectLabel ?? assignment.subjectId}`}
                description={`At ${roleScopeLabel(assignment.scope).toLowerCase()} scope${assignment.scopeId === null ? '' : ` (${assignment.scopeId})`}. Built-in and custom grants are merged, then explicit denies are removed.`}
                size="lg"
                footer={
                    <DialogClose asChild>
                        <Button>Close</Button>
                    </DialogClose>
                }
            >
                {query.isPending ? (
                    <p className="text-muted-foreground text-sm">
                        Reading the effective grants…
                    </p>
                ) : query.isError ? (
                    <ReadError
                        what="the effective permissions"
                        onRetry={() => void query.refetch()}
                    />
                ) : buckets === null ? (
                    <EmptyState
                        title="Nothing to show"
                        hint="The service returned no effective permissions for this scope."
                    />
                ) : (
                    <div className="space-y-4">
                        <p className="text-sm">
                            <span className="font-medium">
                                {String(buckets.total)} effective{' '}
                                {buckets.total === 1
                                    ? 'capability'
                                    : 'capabilities'}
                            </span>{' '}
                            after the scope intersection and denies.
                        </p>
                        <PermissionList
                            title="Built in"
                            permissions={buckets.builtIn}
                        />
                        <PermissionList
                            title="From custom roles"
                            permissions={buckets.custom}
                        />
                        <PermissionList
                            title="Denied"
                            permissions={buckets.denied}
                            tone="danger"
                        />
                        <div className="space-y-1">
                            <p className="text-sm font-medium">Sources</p>
                            <p className="text-muted-foreground font-mono text-xs">
                                {(data?.sources ?? []).join(', ') || 'None'}
                            </p>
                        </div>
                    </div>
                )}
            </DialogContent>
        </Dialog>
    )
}
