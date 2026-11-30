'use client'

import { RefreshCw, ShieldAlert } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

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
import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'

import { PageErrorState, PageHeader } from '@/components/dashboard'
import { EmptyState } from '@/components/dashboard/EmptyState'
import { Time } from '@/components/dashboard/relative-time'
import {
    DataTableShell,
    type DataTableColumn,
} from '@/components/data-table/DataTableShell'
import { DecisionDialog } from '@/components/forms'
import { useProjectList } from '@/domains/project/hooks'
import { SecretReferencePicker } from '@/domains/secrets/components/secret-reference-picker'
import {
    useRetirePlatformSecret,
    useRotatePlatformSecret,
    useSecretInventory,
    useStoredSecrets,
} from '@/domains/secrets/hooks'
import { collectSecretReferences } from '@/domains/secrets/references'
import { useServiceList } from '@/domains/service/hooks'
import { useCan } from '@/lib/access/permissions'
import { getErrorMessage } from '@/lib/orpc/typed-errors'
import {
    AuthDashboardNodes,
} from '@/routes'

import { RotationDeadlines } from './_components/rotation-deadlines'
import { StepUpInline } from './_components/step-up-inline'

type Status = 'current' | 'stale' | 'missing'

const STATUS_LABEL: Record<Status, string> = {
    current: 'Up to date',
    stale: 'Differs',
    missing: 'None held',
}

const STATUS_VARIANT: Record<Status, 'secondary' | 'destructive' | 'outline'> =
    {
        current: 'secondary',
        stale: 'destructive',
        missing: 'outline',
    }

/** One row of the per-secret adoption table: a node that reported, or one that did not answer. */
interface AdoptionRow {
    nodeId: string
    generation: string
    fingerprint: string
    adoptedAt: string | null
    state: { label: string; variant: 'secondary' | 'destructive' | 'outline' }
}

const ADOPTION_COLUMNS: readonly DataTableColumn<AdoptionRow>[] = [
    {
        id: 'node',
        header: 'Node',
        priority: 1,
        cell: (row) => <span className="font-mono text-xs">{row.nodeId}</span>,
    },
    {
        id: 'generation',
        header: 'Generation',
        priority: 2,
        cell: (row) => row.generation,
    },
    {
        id: 'fingerprint',
        header: 'Fingerprint',
        priority: 3,
        cell: (row) => (
            <span className="font-mono text-xs">{row.fingerprint}</span>
        ),
    },
    {
        id: 'adopted',
        header: 'Adopted',
        priority: 4,
        cell: (row) => <Time iso={row.adoptedAt} fallback="—" />,
    },
    {
        id: 'state',
        header: 'State',
        priority: 5,
        cell: (row) => (
            <Badge variant={row.state.variant}>{row.state.label}</Badge>
        ),
    },
]

/**
 * Settings → Secrets.
 *
 * Which node holds which secret, by fingerprint (never the value), what reads it, and which nodes are not on the value most
 * nodes hold. `platform.secret:read` is the capability the API checks, so the page cannot open for someone the API would
 * refuse.
 */
function SettingsSecretsPage() {
    const canRead = useCan('platform.secret:read')
    const canRotate = useCan('platform.secret:rotate')
    const canRetire = useCan('platform.secret:retire')
    const query = useSecretInventory({ enabled: canRead })
    const rotate = useRotatePlatformSecret()
    const retire = useRetirePlatformSecret()
    // The reference inventory is a different question from the fleet secret: who
    // depends on which `authSecretRef`. It reads existing services, no new store.
    const services = useServiceList({
        query: { limit: 100, offset: 0 },
    })
    const projects = useProjectList({ query: { limit: 100, offset: 0 } })
    const referenceGroups = collectSecretReferences(services.data?.data ?? [])
    const projectNames = Object.fromEntries(
        (projects.data?.data ?? []).map((project) => [project.id, project.name])
    )
    // What the operator is about to do, held until they confirm: both acts change what the whole fleet accepts.
    const [confirming, setConfirming] = useState<
        { kind: 'rotate' } | { kind: 'retire'; generation: number } | null
    >(null)
    // Read only while a retirement is being confirmed: it counts every encrypted column in the database.
    const stored = useStoredSecrets({
        enabled: canRetire && confirming?.kind === 'retire',
    })
    /** How many stored values are still sealed under a key generation (zero when it is not in the count at all). */
    const rowsUnder = (generation: number): number => {
        const totals: Partial<Record<string, number>> | undefined =
            stored.data?.totals
        return totals?.[`column:${String(generation)}`] ?? 0
    }

    if (!canRead) {
        return (
            <Alert>
                <ShieldAlert aria-hidden className="size-4" />
                <AlertTitle>Not for this account</AlertTitle>
                <AlertDescription>
                    Seeing where the platform&apos;s secrets are held needs the{' '}
                    <code>platform.secret:read</code> capability.
                </AlertDescription>
            </Alert>
        )
    }

    if (query.isError) {
        return (
            <PageErrorState
                title="Could not list the secrets"
                message={getErrorMessage(query.error)}
                onRetry={() => void query.refetch()}
            />
        )
    }

    const inventory = query.data
    const behind =
        inventory?.adoption.flatMap((entry) =>
            entry.nodes.filter((node) => node.status !== 'current')
        ).length ?? 0

    const confirm = async () => {
        if (confirming === null) return
        if (confirming.kind === 'rotate') {
                const result = await rotate.mutateAsync({})
                toast.success(
                    `Generation ${String(result.generation)} is current. Nodes take it in on their next round.`
                )
            } else {
                const result = await retire.mutateAsync({
                    generation: confirming.generation,
                })
                toast.success(
                    `Generation ${String(confirming.generation)} retired on ${String(result.reached.length + 1)} node(s)${
                        result.unreachable.length === 0
                            ? ''
                            : `; not reached: ${result.unreachable.join(', ')}`
                    }`
                )
        }
        setConfirming(null)
    }

    const retireLeft =
        confirming?.kind === 'retire' ? rowsUnder(confirming.generation) : 0
    const retireBlocked =
        confirming?.kind !== 'retire'
            ? null
            : stored.isPending
              ? 'Counting the stored values…'
              : stored.isError
                ? 'The stored values could not be counted, so this cannot be retired now.'
                : retireLeft > 0
                  ? `${String(retireLeft)} stored value(s) are still sealed under generation ${String(confirming.generation)}. Rewrite them first: reseal-secrets --to-current --apply.`
                  : null

    return (
        <div className="space-y-6">
            <PageHeader
                eyebrow="Settings"
                title="Secrets"
                description="Where each secret is held across the fleet, by fingerprint. A value is never shown here. Each node generates its secrets on first boot and receives the fleet's when it joins."
                actions={
                    canRotate ? (
                        <Button
                            variant="outline"
                            onClick={() => {
                                setConfirming({ kind: 'rotate' })
                            }}
                        >
                            <RefreshCw aria-hidden className="mr-2 size-4" />
                            Rotate platform secret
                        </Button>
                    ) : undefined
                }
                chips={
                    inventory === undefined
                        ? undefined
                        : [
                              <Badge
                                  key="agreement"
                                  variant={
                                      behind === 0 ? 'secondary' : 'destructive'
                                  }
                              >
                                  {behind === 0
                                      ? 'All nodes agree'
                                      : `${String(behind)} to check`}
                              </Badge>,
                          ]
                }
            />

            {inventory === undefined ? (
                <Skeleton className="h-48 w-full" />
            ) : inventory.adoption.length === 0 ? (
                <EmptyState
                    title="No secret adoption reported"
                    reason="The API declared no secret here, so there is nothing to compare across nodes. Adoption is only drawn for secrets the platform knows."
                    action={{
                        label: 'Open the fleet',
                        href: AuthDashboardNodes(),
                    }}
                />
            ) : (
                inventory.adoption.map((entry) => {
                    const described = inventory.nodes
                        .flatMap((node) => node.secrets)
                        .find((secret) => secret.id === entry.id)
                    return (
                        <Card key={entry.id}>
                            <CardHeader>
                                <CardTitle className="capitalize">
                                    {entry.id} secret
                                    {entry.currentGeneration === null
                                        ? ''
                                        : ` · generation ${String(entry.currentGeneration)}`}
                                </CardTitle>
                                <CardDescription>
                                    {described?.purpose}
                                    {described !== undefined &&
                                    described.consumers.length > 0
                                        ? ` Read by: ${described.consumers.join(', ')}.`
                                        : ''}
                                </CardDescription>
                            </CardHeader>
                            <CardContent className="space-y-4">
                                {entry.id === 'platform' && canRetire
                                    ? (() => {
                                          const earlier = [
                                              ...new Set(
                                                  inventory.nodes.flatMap(
                                                      (node) =>
                                                          node.secrets
                                                              .filter(
                                                                  (secret) =>
                                                                      secret.id ===
                                                                      'platform'
                                                              )
                                                              .flatMap(
                                                                  (secret) =>
                                                                      secret.earlierGenerations
                                                              )
                                                  )
                                              ),
                                          ].sort((a, b) => b - a)
                                          return earlier.length === 0 ? null : (
                                              <div className="flex flex-wrap items-center gap-2 text-sm">
                                                  <span className="text-muted-foreground">
                                                      Still accepted:
                                                  </span>
                                                  {earlier.map((generation) => (
                                                      <Button
                                                          key={generation}
                                                          size="sm"
                                                          variant="outline"
                                                          onClick={() => {
                                                              setConfirming({
                                                                  kind: 'retire',
                                                                  generation,
                                                              })
                                                          }}
                                                      >
                                                          Retire generation{' '}
                                                          {generation}
                                                      </Button>
                                                  ))}
                                              </div>
                                          )
                                      })()
                                    : null}
                                <DataTableShell
                                    label={`${entry.id} secret adoption`}
                                    caption={`Nodes holding the ${entry.id} secret, with the generation, fingerprint and state each one reports.`}
                                    rows={[
                                        ...entry.nodes.map(
                                            (node): AdoptionRow => ({
                                                nodeId: node.nodeId,
                                                generation:
                                                    node.generation === null
                                                        ? '—'
                                                        : String(
                                                              node.generation
                                                          ),
                                                fingerprint:
                                                    node.fingerprint ?? '—',
                                                adoptedAt: node.adoptedAt,
                                                state: {
                                                    label: STATUS_LABEL[
                                                        node.status
                                                    ],
                                                    variant:
                                                        STATUS_VARIANT[
                                                            node.status
                                                        ],
                                                },
                                            })
                                        ),
                                        ...inventory.nodes
                                            .filter((node) => !node.reachable)
                                            .map((node): AdoptionRow => ({
                                                nodeId: node.nodeId,
                                                generation: '—',
                                                fingerprint: '—',
                                                adoptedAt: null,
                                                state: {
                                                    label: 'Unreachable',
                                                    variant: 'outline',
                                                },
                                            })),
                                    ]}
                                    columns={ADOPTION_COLUMNS}
                                    rowKey={(row) => row.nodeId}
                                    mobileFamily="A"
                                    empty={
                                        <p className="text-muted-foreground text-sm">
                                            No node reported this secret yet.
                                        </p>
                                    }
                                />
                            </CardContent>
                        </Card>
                    )
                })
            )}

            <RotationDeadlines />

            <SecretReferencePicker
                groups={referenceGroups}
                projectNames={projectNames}
            />

            <DecisionDialog
                open={confirming !== null}
                onOpenChange={(open) => {
                    if (!open) setConfirming(null)
                }}
                level="consequence"
                title={
                    confirming?.kind === 'retire'
                        ? `Retire generation ${String(confirming.generation)}?`
                        : 'Rotate the platform secret?'
                }
                objectName={
                    confirming?.kind === 'retire'
                        ? `generation ${String(confirming.generation)}`
                        : 'the platform secret'
                }
                consequence={
                    <>
                        {confirming?.kind === 'retire'
                            ? 'values sealed under this generation, and sessions and claims signed with it, stop being accepted on every node. Do this only once every node holds the current generation and the stored credentials have been resealed.'
                            : 'a new generation becomes current and every node takes it in on its next round. The current one stays accepted, so nothing is cut off. Better Auth picks it up at its next restart.'}{' '}
                        <StepUpInline
                            action={
                                confirming?.kind === 'retire'
                                    ? 'retiring this generation'
                                    : 'rotating the platform secret'
                            }
                        />
                    </>
                }
                confirmLabel={
                    confirming?.kind === 'retire' ? 'Retire' : 'Rotate'
                }
                blockedReason={retireBlocked}
                pending={rotate.isPending || retire.isPending}
                onConfirm={async () => {
                    await confirm()
                }}
            />
        </div>
    )
}

export { SettingsSecretsPage as SettingsSecretsView }
