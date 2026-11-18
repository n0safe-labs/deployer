'use client'

import { Copy, KeyRound, RefreshCw, Webhook } from 'lucide-react'
import { useMemo, useState } from 'react'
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
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Label } from '@n0safe-labs/ui/components/shadcn/label'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'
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

import type { DeploymentRule } from '@deployer/contracts-entities'

import { EmptyState, PageErrorState, PageHeader } from '@/components/dashboard'
import { useGitHubApps, useGitHubRepos } from '@/domains/github-apps/hooks'
import {
    useDeleteDeploymentRule,
    useProjectDeploymentRules,
    useProjectList,
    useProjectSecurityConfig,
    useUpdateDeploymentRule,
    useUpdateProjectSecurityConfig,
} from '@/domains/project/hooks'
import { useWebhookEndpoint } from '@/domains/webhooks/hooks'
import {
    describeTrigger,
    providerWebhookUrl,
    triggerStatus,
} from '@/domains/webhooks/summary'
import { getErrorMessage } from '@/lib/orpc/typed-errors'

import { RuleDialog } from './_components/rule-dialog'

const EVENT_LABEL: Record<DeploymentRule['event'], string> = {
    push: 'Push',
    pull_request: 'Pull request',
    tag: 'Tag',
}

/**
 * Webhooks & CI/CD (WEB-085).
 *
 * Three real surfaces: the inbound provider webhook (URL from the API's own
 * reachability probe, signing secret write-only), what each provider event does
 * today (auto-deploy rules), and the GitHub App the events arrive through.
 *
 * A per-service deploy hook URL and project-scoped deploy tokens do not exist
 * in the contract; they are named as unavailable, not mocked.
 */
function WebhooksPage() {
    const projects = useProjectList({ query: { limit: 100, offset: 0 } })
    const [selected, setSelected] = useState<string>()
    const projectId = selected ?? projects.data?.data.at(0)?.id ?? undefined

    const rules = useProjectDeploymentRules(projectId ?? '')
    const security = useProjectSecurityConfig(projectId ?? '')
    const apps = useGitHubApps()
    const endpoint = useWebhookEndpoint()
    const app = apps.data?.apps.find((entry) => entry.isActive)
    const repos = useGitHubRepos(app?.id)

    const updateRule = useUpdateDeploymentRule()
    const removeRule = useDeleteDeploymentRule()
    const updateSecurity = useUpdateProjectSecurityConfig()
    const [secret, setSecret] = useState('')
    const [editing, setEditing] = useState<DeploymentRule>()
    const [creating, setCreating] = useState(false)

    const status = useMemo(
        () => triggerStatus(rules.data?.rules ?? []),
        [rules.data]
    )

    if (projects.isError) {
        return (
            <PageErrorState
                title="Could not read the projects"
                message={getErrorMessage(projects.error)}
                onRetry={() => void projects.refetch()}
            />
        )
    }

    if (projects.isLoading) {
        return (
            <div className="space-y-6">
                <PageHeader
                    eyebrow="Settings"
                    title="Webhooks & CI/CD"
                    description="How provider events reach the platform, what they deploy, and the credentials a CI job uses."
                />
                <Skeleton className="h-48 w-full" />
            </div>
        )
    }

    if (projects.data === undefined || projects.data.data.length === 0) {
        return (
            <div className="space-y-6">
                <PageHeader
                    eyebrow="Settings"
                    title="Webhooks & CI/CD"
                    description="How provider events reach the platform, what they deploy, and the credentials a CI job uses."
                />
                <EmptyState
                    icon={Webhook}
                    title="No projects yet"
                    description="Deploy rules and the webhook secret belong to a project. Create one first."
                />
            </div>
        )
    }

    const webhookUrl = providerWebhookUrl(endpoint.data?.publicUrl ?? null)
    const copy = async (value: string) => {
        try {
            await navigator.clipboard.writeText(value)
            toast.success('Copied')
        } catch {
            toast.error('The clipboard is not available')
        }
    }

    const saveSecret = async () => {
        if (projectId === undefined) return
        try {
            await updateSecurity.mutateAsync({
                params: { id: projectId },
                body: { webhookSecret: secret },
            })
            setSecret('')
            toast.success('Webhook secret updated')
        } catch (error) {
            toast.error(getErrorMessage(error))
        }
    }

    return (
        <div className="space-y-6">
            <PageHeader
                eyebrow="Settings"
                title="Webhooks & CI/CD"
                description="How provider events reach the platform, what they deploy, and the credentials a CI job uses."
                badge={
                    <Badge variant="secondary">
                        {rules.data?.rules.length ?? 0} rules
                    </Badge>
                }
                actions={
                    <Select value={projectId} onValueChange={setSelected}>
                        <SelectTrigger className="w-56" aria-label="Project">
                            <SelectValue placeholder="Project" />
                        </SelectTrigger>
                        <SelectContent>
                            {projects.data.data.map((project) => (
                                <SelectItem key={project.id} value={project.id}>
                                    {project.name}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                }
            />

            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        <Webhook className="size-4" />
                        Inbound webhook
                    </CardTitle>
                    <CardDescription>
                        GitHub posts pushes and pull requests here. The URL is
                        what GitHub must reach; the secret is the HMAC key it
                        signs with.
                    </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                    <div className="space-y-1">
                        <Label>Endpoint</Label>
                        <div className="flex flex-wrap items-center gap-2">
                            <code className="bg-muted rounded px-2 py-1 font-mono text-xs">
                                {webhookUrl ??
                                    (endpoint.isLoading
                                        ? 'checking…'
                                        : 'public URL not reported by the API')}
                            </code>
                            {webhookUrl !== null ? (
                                <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => void copy(webhookUrl)}
                                >
                                    <Copy className="mr-1.5 size-3.5" />
                                    Copy
                                </Button>
                            ) : null}
                        </div>
                        <p className="text-muted-foreground text-xs">
                            {endpoint.data === undefined
                                ? 'The reachability probe did not answer.'
                                : endpoint.data.reachable
                                  ? `Reachable (${String(endpoint.data.latencyMs ?? 0)} ms).`
                                  : `Not reachable${endpoint.data.error === undefined ? '' : `: ${endpoint.data.error}`}`}
                        </p>
                    </div>

                    <div className="space-y-2">
                        <Label>Signing secret</Label>
                        <div className="flex flex-wrap items-center gap-2">
                            <Badge
                                variant={
                                    security.data?.hasWebhookSecret
                                        ? 'secondary'
                                        : 'outline'
                                }
                            >
                                {security.data?.hasWebhookSecret
                                    ? 'set'
                                    : 'not set'}
                            </Badge>
                            <Input
                                className="max-w-xs"
                                type="password"
                                value={secret}
                                placeholder="New secret"
                                onChange={(event) => {
                                    setSecret(event.target.value)
                                }}
                            />
                            <Button
                                variant="outline"
                                disabled={
                                    secret.length === 0 ||
                                    updateSecurity.isPending ||
                                    projectId === undefined
                                }
                                onClick={() => void saveSecret()}
                            >
                                <RefreshCw className="mr-1.5 size-3.5" />
                                Save secret
                            </Button>
                        </div>
                        <p className="text-muted-foreground text-xs">
                            Stored encrypted; the API answers only whether it is
                            set. There is no per-service deploy-hook URL in the
                            contract, so no tokenised hook is shown.
                        </p>
                    </div>
                </CardContent>
            </Card>

            <Card>
                <CardHeader>
                    <CardTitle>Push / PR trigger status</CardTitle>
                    <CardDescription>
                        Whether a provider event currently deploys, from the
                        rules below. The GitHub App is how the event is
                        authenticated.
                    </CardDescription>
                </CardHeader>
                <CardContent className="space-y-2 text-sm">
                    <p>
                        <span className="text-muted-foreground">
                            GitHub App:{' '}
                        </span>
                        {app === undefined
                            ? 'none active — no event can be verified'
                            : `${app.name} (active)`}
                    </p>
                    <p>
                        <span className="text-muted-foreground">
                            Installation:{' '}
                        </span>
                        {app === undefined
                            ? '—'
                            : repos.isLoading
                              ? 'checking…'
                              : repos.data?._meta?.installed === true
                                ? 'installed'
                                : 'not installed on any repository'}
                    </p>
                    {(['push', 'pull_request', 'tag'] as const).map((event) => (
                        <p key={event}>
                            <span className="text-muted-foreground">
                                {EVENT_LABEL[event]}:{' '}
                            </span>
                            {describeTrigger(status[event])}
                        </p>
                    ))}
                </CardContent>
            </Card>

            <Card>
                <CardHeader>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                            <CardTitle>Auto-deploy rules</CardTitle>
                            <CardDescription>
                                Branch/glob → deploy, preview or skip. First
                                match wins by priority.
                            </CardDescription>
                        </div>
                        <Button
                            onClick={() => {
                                setCreating(true)
                            }}
                            disabled={projectId === undefined}
                        >
                            Add rule
                        </Button>
                    </div>
                </CardHeader>
                <CardContent className="p-0">
                    {rules.isError ? (
                        <div className="p-6">
                            <PageErrorState
                                title="Could not read the deploy rules"
                                message={getErrorMessage(rules.error)}
                                onRetry={() => void rules.refetch()}
                            />
                        </div>
                    ) : rules.isLoading ? (
                        <div className="space-y-2 p-6">
                            {Array.from({ length: 3 }, (_, index) => (
                                <Skeleton key={index} className="h-9 w-full" />
                            ))}
                        </div>
                    ) : (rules.data?.rules.length ?? 0) === 0 ? (
                        <div className="p-6">
                            <EmptyState
                                icon={Webhook}
                                title="No auto-deploy rules"
                                description="Without a rule, a push is recorded but deploys nothing. Add one to make push-to-deploy work."
                            />
                        </div>
                    ) : (
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>Rule</TableHead>
                                    <TableHead>Event</TableHead>
                                    <TableHead>Action</TableHead>
                                    <TableHead>Branch</TableHead>
                                    <TableHead>Paths</TableHead>
                                    <TableHead>Active</TableHead>
                                    <TableHead className="text-right">
                                        Actions
                                    </TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {rules.data?.rules.map((rule) => (
                                    <TableRow key={rule.id}>
                                        <TableCell className="font-medium">
                                            {rule.name}
                                        </TableCell>
                                        <TableCell>
                                            {EVENT_LABEL[rule.event]}
                                        </TableCell>
                                        <TableCell>
                                            <Badge variant="outline">
                                                {rule.action}
                                            </Badge>
                                        </TableCell>
                                        <TableCell className="font-mono text-xs">
                                            {rule.branchPattern ?? 'any'}
                                        </TableCell>
                                        <TableCell className="text-xs">
                                            {rule.pathConditions === null
                                                ? 'any'
                                                : [
                                                      ...rule.pathConditions.include.map(
                                                          (path) => `+${path}`
                                                      ),
                                                      ...rule.pathConditions.exclude.map(
                                                          (path) => `-${path}`
                                                      ),
                                                  ].join(' ')}
                                        </TableCell>
                                        <TableCell>
                                            <Switch
                                                aria-label={`Enable ${rule.name}`}
                                                checked={rule.isActive}
                                                disabled={updateRule.isPending}
                                                onCheckedChange={(checked) => {
                                                    updateRule.mutate(
                                                        {
                                                            params: {
                                                                id:
                                                                    projectId ??
                                                                    '',
                                                                ruleId: rule.id,
                                                            },
                                                            body: {
                                                                isActive:
                                                                    checked,
                                                            },
                                                        },
                                                        {
                                                            onError: (
                                                                error
                                                            ) => {
                                                                toast.error(
                                                                    getErrorMessage(
                                                                        error
                                                                    )
                                                                )
                                                            },
                                                        }
                                                    )
                                                }}
                                            />
                                        </TableCell>
                                        <TableCell className="text-right">
                                            <div className="flex justify-end gap-1">
                                                <Button
                                                    size="sm"
                                                    variant="outline"
                                                    onClick={() => {
                                                        setEditing(rule)
                                                    }}
                                                >
                                                    Edit
                                                </Button>
                                                <Button
                                                    size="sm"
                                                    variant="outline"
                                                    disabled={
                                                        removeRule.isPending
                                                    }
                                                    onClick={() => {
                                                        removeRule.mutate(
                                                            {
                                                                params: {
                                                                    id:
                                                                        projectId ??
                                                                        '',
                                                                    ruleId: rule.id,
                                                                },
                                                            },
                                                            {
                                                                onSuccess:
                                                                    () => {
                                                                        toast.success(
                                                                            'Rule deleted'
                                                                        )
                                                                    },
                                                                onError: (
                                                                    error
                                                                ) => {
                                                                    toast.error(
                                                                        getErrorMessage(
                                                                            error
                                                                        )
                                                                    )
                                                                },
                                                            }
                                                        )
                                                    }}
                                                >
                                                    Delete
                                                </Button>
                                            </div>
                                        </TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    )}
                </CardContent>
            </Card>

            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        <KeyRound className="size-4" />
                        Deploy tokens
                    </CardTitle>
                    <CardDescription>
                        A scoped credential a CI job uses to trigger a
                        deployment.
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    <Alert>
                        <AlertTitle>Not available</AlertTitle>
                        <AlertDescription>
                            The API has no project-scoped deploy-token contract:
                            API keys exist only at the account level (Settings →
                            Account) and no procedure lets a token expire or pin
                            an IP allowlist. Nothing is created here that could
                            not be revoked.
                        </AlertDescription>
                    </Alert>
                </CardContent>
            </Card>

            {projectId !== undefined && creating ? (
                <RuleDialog
                    projectId={projectId}
                    onClose={() => {
                        setCreating(false)
                    }}
                />
            ) : null}
            {projectId !== undefined && editing !== undefined ? (
                <RuleDialog
                    projectId={projectId}
                    rule={editing}
                    onClose={() => {
                        setEditing(undefined)
                    }}
                />
            ) : null}
        </div>
    )
}

export { WebhooksPage as WebhooksView }
