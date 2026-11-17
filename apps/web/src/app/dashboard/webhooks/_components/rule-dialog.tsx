'use client'

import { useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@n0safe-labs/ui/components/shadcn/dialog'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Label } from '@n0safe-labs/ui/components/shadcn/label'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'
import { Switch } from '@n0safe-labs/ui/components/shadcn/switch'

import type { DeploymentRule } from '@deployer/contracts-entities'

import {
    useCreateDeploymentRule,
    useUpdateDeploymentRule,
} from '@/domains/project/hooks'
import { getErrorMessage } from '@/lib/orpc/typed-errors'

const EVENTS = [
    { value: 'push', label: 'Push' },
    { value: 'pull_request', label: 'Pull request' },
    { value: 'tag', label: 'Tag' },
] as const

const ACTIONS = [
    { value: 'deploy', label: 'Deploy' },
    { value: 'preview', label: 'Preview' },
    { value: 'skip', label: 'Skip' },
] as const

const csv = (value: string): string[] =>
    value
        .split(',')
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0)

/**
 * Create or edit one auto-deploy rule (WEB-085).
 *
 * A rule is what turns a push or PR into a deployment: event + branch pattern →
 * deploy | preview | skip. `include`/`exclude` are gitignore-style path globs.
 * Mounted only while open, so the form initialises from `rule` once.
 */
export function RuleDialog({
    projectId,
    onClose,
    rule,
}: {
    projectId: string
    onClose: () => void
    rule?: DeploymentRule
}) {
    const create = useCreateDeploymentRule()
    const update = useUpdateDeploymentRule()
    const editing = rule !== undefined
    const [name, setName] = useState(rule?.name ?? '')
    const [event, setEvent] = useState<(typeof EVENTS)[number]['value']>(
        rule?.event ?? 'push'
    )
    const [action, setAction] = useState<(typeof ACTIONS)[number]['value']>(
        rule?.action ?? 'deploy'
    )
    const [branchPattern, setBranchPattern] = useState(
        rule?.branchPattern ?? ''
    )
    const [include, setInclude] = useState(
        rule?.pathConditions?.include.join(', ') ?? ''
    )
    const [exclude, setExclude] = useState(
        rule?.pathConditions?.exclude.join(', ') ?? ''
    )
    const [priority, setPriority] = useState(String(rule?.priority ?? 0))
    const [isActive, setIsActive] = useState(rule?.isActive ?? true)

    const submit = async () => {
        const includePaths = csv(include)
        const excludePaths = csv(exclude)
        const body = {
            name: name.trim(),
            event,
            action,
            isActive,
            priority: Number.isFinite(Number(priority))
                ? Number(priority)
                : 0,
            branchPattern: branchPattern.trim() === ''
                ? null
                : branchPattern.trim(),
            pathConditions:
                includePaths.length === 0 && excludePaths.length === 0
                    ? null
                    : { include: includePaths, exclude: excludePaths },
        }
        try {
            if (editing) {
                await update.mutateAsync({
                    params: { id: projectId, ruleId: rule.id },
                    body,
                })
                toast.success('Rule updated')
            } else {
                await create.mutateAsync({ params: { id: projectId }, body })
                toast.success('Rule created')
            }
            onClose()
        } catch (error) {
            toast.error(getErrorMessage(error))
        }
    }

    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
        >
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>
                        {editing ? 'Edit rule' : 'New auto-deploy rule'}
                    </DialogTitle>
                    <DialogDescription>
                        First matching rule wins by priority. A rule with no
                        branch pattern matches every branch.
                    </DialogDescription>
                </DialogHeader>
                <div className="space-y-4">
                    <div className="space-y-2">
                        <Label htmlFor="rule-name">Name</Label>
                        <Input
                            id="rule-name"
                            value={name}
                            onChange={(event_) => {
                                setName(event_.target.value)
                            }}
                            placeholder="Deploy main"
                        />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-2">
                            <Label htmlFor="rule-event">Event</Label>
                            <Select
                                value={event}
                                onValueChange={(value) => {
                                    setEvent(value as typeof event)
                                }}
                            >
                                <SelectTrigger id="rule-event">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    {EVENTS.map((entry) => (
                                        <SelectItem
                                            key={entry.value}
                                            value={entry.value}
                                        >
                                            {entry.label}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="rule-action">Action</Label>
                            <Select
                                value={action}
                                onValueChange={(value) => {
                                    setAction(value as typeof action)
                                }}
                            >
                                <SelectTrigger id="rule-action">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    {ACTIONS.map((entry) => (
                                        <SelectItem
                                            key={entry.value}
                                            value={entry.value}
                                        >
                                            {entry.label}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor="rule-branch">Branch pattern</Label>
                        <Input
                            id="rule-branch"
                            value={branchPattern}
                            onChange={(event_) => {
                                setBranchPattern(event_.target.value)
                            }}
                            placeholder="main, release/*"
                        />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-2">
                            <Label htmlFor="rule-include">Watch paths</Label>
                            <Input
                                id="rule-include"
                                value={include}
                                onChange={(event_) => {
                                    setInclude(event_.target.value)
                                }}
                                placeholder="src/**, package.json"
                            />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="rule-exclude">Ignore paths</Label>
                            <Input
                                id="rule-exclude"
                                value={exclude}
                                onChange={(event_) => {
                                    setExclude(event_.target.value)
                                }}
                                placeholder="docs/**, *.md"
                            />
                        </div>
                    </div>
                    <div className="grid grid-cols-2 items-end gap-3">
                        <div className="space-y-2">
                            <Label htmlFor="rule-priority">Priority</Label>
                            <Input
                                id="rule-priority"
                                type="number"
                                value={priority}
                                onChange={(event_) => {
                                    setPriority(event_.target.value)
                                }}
                            />
                        </div>
                        <div className="flex items-center justify-between pb-2">
                            <Label htmlFor="rule-active">Active</Label>
                            <Switch
                                id="rule-active"
                                checked={isActive}
                                onCheckedChange={setIsActive}
                            />
                        </div>
                    </div>
                </div>
                <DialogFooter>
                    <Button variant="outline" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button
                        disabled={
                            name.trim().length === 0 ||
                            create.isPending ||
                            update.isPending
                        }
                        onClick={() => void submit()}
                    >
                        {editing ? 'Save' : 'Create'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
