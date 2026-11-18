'use client'

import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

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

import {
    useCreateGithubDeploymentRule,
    useDeleteGithubDeploymentRule,
    useGithubDeploymentRules,
} from '@/domains/github-apps/hooks'
import {
    getErrorMessage,
    isDefinedORPCError,
    UNKNOWN_ORPC_ERROR_MESSAGE,
} from '@/lib/orpc/typed-errors'

type RuleEvent = 'push' | 'pull_request' | 'tag'
type RuleAction = 'deploy' | 'preview' | 'skip'

/**
 * DEPLOY-097: the minimal editor for `github_deployment_rules`. A rule gates the
 * webhook BEFORE dispatch: the first matching active rule (by priority) decides.
 * Watch paths are `pathConditions`: a `skip` rule with `exclude: ["src/**"]`
 * skips a push that touches nothing under `src/`.
 */
export function DeploymentRulesCard({ projectId }: { projectId: string }) {
    const rules = useGithubDeploymentRules(projectId)
    const create = useCreateGithubDeploymentRule()
    const remove = useDeleteGithubDeploymentRule()

    const [name, setName] = useState('')
    const [event, setEvent] = useState<RuleEvent>('pull_request')
    const [action, setAction] = useState<RuleAction>('skip')
    const [branchPattern, setBranchPattern] = useState('')
    const [watchPaths, setWatchPaths] = useState('')

    const add = async () => {
        if (!name.trim()) {
            toast.error('Rule name is required')
            return
        }
        const include = watchPaths
            .split(',')
            .map((p) => p.trim())
            .filter(Boolean)
        try {
            await create.mutateAsync({
                params: { projectId },
                body: {
                    name: name.trim(),
                    event,
                    action,
                    ...(branchPattern.trim()
                        ? { branchPattern: branchPattern.trim() }
                        : {}),
                    ...(include.length > 0
                        ? { pathConditions: { include } }
                        : {}),
                },
            })
            setName('')
            setBranchPattern('')
            setWatchPaths('')
            await rules.refetch()
            toast.success('Deployment rule added')
        } catch (err) {
            toast.error('Could not add the rule', {
                description: isDefinedORPCError(err)
                    ? getErrorMessage(err)
                    : UNKNOWN_ORPC_ERROR_MESSAGE,
            })
        }
    }

    const removeRule = async (ruleId: string) => {
        try {
            await remove.mutateAsync({
                // The standard delete op always carries the entity `id` in its params.
                params: { id: ruleId, projectId, ruleId },
            })
            await rules.refetch()
        } catch (err) {
            toast.error('Could not delete the rule', {
                description: isDefinedORPCError(err)
                    ? getErrorMessage(err)
                    : UNKNOWN_ORPC_ERROR_MESSAGE,
            })
        }
    }

    return (
        <Card>
            <CardHeader>
                <CardTitle>Deployment rules</CardTitle>
                <CardDescription>
                    Gate GitHub webhooks by event, branch and changed paths. The
                    first matching active rule (priority order) decides deploy,
                    preview or skip.
                </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
                <div className="space-y-2">
                    {(rules.data?.rules ?? []).length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            No rules yet — every matching event deploys.
                        </p>
                    ) : (
                        (rules.data?.rules ?? []).map((rule) => (
                            <div
                                key={rule.id}
                                className="flex items-center justify-between rounded-md border p-3 text-sm"
                            >
                                <div className="space-y-0.5">
                                    <p className="font-medium">{rule.name}</p>
                                    <p className="text-muted-foreground">
                                        {rule.event}
                                        {rule.branchPattern
                                            ? ` · ${rule.branchPattern}`
                                            : ''}{' '}
                                        · {rule.action}
                                        {rule.isActive ? '' : ' · disabled'}
                                    </p>
                                </div>
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    aria-label={`Delete rule ${rule.name}`}
                                    onClick={() => {
                                        void removeRule(rule.id)
                                    }}
                                >
                                    <Trash2 className="size-4" />
                                </Button>
                            </div>
                        ))
                    )}
                </div>

                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div className="grid gap-1.5">
                        <Label htmlFor="rule-name">Name</Label>
                        <Input
                            id="rule-name"
                            placeholder="Skip docs-only changes"
                            value={name}
                            onChange={(e) => {
                                setName(e.target.value)
                            }}
                        />
                    </div>
                    <div className="grid gap-1.5">
                        <Label htmlFor="rule-branch">Branch pattern</Label>
                        <Input
                            id="rule-branch"
                            placeholder="main or release/*"
                            value={branchPattern}
                            onChange={(e) => {
                                setBranchPattern(e.target.value)
                            }}
                        />
                    </div>
                    <div className="grid gap-1.5">
                        <Label>Event</Label>
                        <Select
                            value={event}
                            onValueChange={(value) => {
                                setEvent(value as RuleEvent)
                            }}
                        >
                            <SelectTrigger>
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="pull_request">
                                    Pull request
                                </SelectItem>
                                <SelectItem value="push">Push</SelectItem>
                                <SelectItem value="tag">Tag</SelectItem>
                            </SelectContent>
                        </Select>
                    </div>
                    <div className="grid gap-1.5">
                        <Label>Action</Label>
                        <Select
                            value={action}
                            onValueChange={(value) => {
                                setAction(value as RuleAction)
                            }}
                        >
                            <SelectTrigger>
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="deploy">Deploy</SelectItem>
                                <SelectItem value="preview">Preview</SelectItem>
                                <SelectItem value="skip">Skip</SelectItem>
                            </SelectContent>
                        </Select>
                    </div>
                    <div className="grid gap-1.5 md:col-span-2">
                        <Label htmlFor="rule-paths">
                            Watch paths (comma separated globs)
                        </Label>
                        <Input
                            id="rule-paths"
                            placeholder="src/**, apps/web/**"
                            value={watchPaths}
                            onChange={(e) => {
                                setWatchPaths(e.target.value)
                            }}
                        />
                    </div>
                </div>

                <Button
                    size="sm"
                    onClick={() => {
                        void add()
                    }}
                    disabled={create.isPending}
                >
                    <Plus className="size-4" /> Add rule
                </Button>
            </CardContent>
        </Card>
    )
}
