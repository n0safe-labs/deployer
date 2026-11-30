'use client'

import { useState } from 'react'
import { toast } from 'sonner'

import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'
import { Switch } from '@n0safe-labs/ui/components/shadcn/switch'

import {
    Form,
    FormField,
    FormSaveBar,
    type FormFieldError,
    useDirtyGuard,
} from '@/components/forms'
import { useUpdateProjectEnvironment } from '@/domains/project/hooks'
import {
    getErrorMessage,
    isDefinedORPCError,
    UNKNOWN_ORPC_ERROR_MESSAGE,
} from '@/lib/orpc/typed-errors'

import {
    type EnvironmentRules,
    type ProjectEnvironment,
    validateRules,
} from '../../_utils/environments-model'
import { EditorSection } from '../_components/section'

const STRATEGIES = [
    { value: 'rolling', label: 'Rolling' },
    { value: 'canary', label: 'Canary' },
    { value: 'blue-green', label: 'Blue-green' },
    { value: 'manual', label: 'Manual' },
] as const

const HEALTH_GATES = [
    { value: 'strict', label: 'Strict — roll back on a failed check' },
    { value: 'warn', label: 'Warn — record it and continue' },
    { value: 'ignore', label: 'Ignore — do not check' },
] as const

const STARTUP_MODES = [
    { value: 'before', label: 'Before — replace, then start' },
    { value: 'parallel', label: 'Parallel — start while the old one runs' },
    { value: 'after', label: 'After — start once the old one stops' },
] as const

interface RulesDraft {
    autoDeployEnabled: boolean
    deploymentStrategy: EnvironmentRules['deploymentStrategy']
    healthGate: EnvironmentRules['healthGate']
    startupMode: EnvironmentRules['startupMode']
    min: string
    max: string
    errorRate: string
    latency: string
    allowCrossRegionFailover: boolean
    profiles: string
}

function draftOf(rules: EnvironmentRules): RulesDraft {
    return {
        autoDeployEnabled: rules.autoDeployEnabled,
        deploymentStrategy: rules.deploymentStrategy,
        healthGate: rules.healthGate,
        startupMode: rules.startupMode,
        min: String(rules.replicas.min),
        max: String(rules.replicas.max),
        errorRate: String(rules.trafficPolicy.maxErrorRatePercent),
        latency: String(rules.trafficPolicy.maxLatencyMs),
        allowCrossRegionFailover:
            rules.trafficPolicy.allowCrossRegionFailover,
        profiles: rules.profiles.join(', '),
    }
}

function rulesOf(draft: RulesDraft): EnvironmentRules {
    return {
        autoDeployEnabled: draft.autoDeployEnabled,
        deploymentStrategy: draft.deploymentStrategy,
        healthGate: draft.healthGate,
        startupMode: draft.startupMode,
        replicas: {
            min: Number(draft.min),
            max: Number(draft.max),
        },
        trafficPolicy: {
            maxErrorRatePercent: Number(draft.errorRate),
            maxLatencyMs: Number(draft.latency),
            allowCrossRegionFailover: draft.allowCrossRegionFailover,
        },
        profiles: draft.profiles
            .split(',')
            .map((profile) => profile.trim())
            .filter((profile) => profile.length > 0),
    }
}

/**
 * Rules: every field of `environments.rules` has a control here, and nothing
 * else shows one (`wave-4/07 §3`). The two cross-field checks — canary and
 * blue-green need two replicas, a percentage is 0–100 — run before the write.
 */
export function RulesSection({
    projectId,
    environment,
    canWrite,
}: {
    projectId: string
    environment: ProjectEnvironment
    canWrite: boolean
}) {
    const initial = draftOf(environment.rules)
    const [draft, setDraft] = useState<RulesDraft>(initial)
    const [error, setError] = useState<string | null>(null)
    const update = useUpdateProjectEnvironment()
    const guard = useDirtyGuard(initial, draft)

    const issues = validateRules(rulesOf(draft))
    const invalidFields: FormFieldError[] = [
        issues.min ? { id: 'rules-replicas-min', label: 'Replicas (min)', message: issues.min } : null,
        issues.max ? { id: 'rules-replicas-max', label: 'Replicas (max)', message: issues.max } : null,
        issues.errorRate
            ? {
                  id: 'rules-error-rate',
                  label: 'Max error rate',
                  message: issues.errorRate,
              }
            : null,
        issues.latency
            ? {
                  id: 'rules-latency',
                  label: 'Max latency',
                  message: issues.latency,
              }
            : null,
    ].filter((entry): entry is FormFieldError => entry !== null)

    const save = () => {
        if (invalidFields.length > 0) return
        setError(null)
        void update
            .mutateAsync({
                params: { id: projectId, environmentId: environment.id },
                body: { rules: rulesOf(draft) },
            })
            .then(() => {
                toast.success('Rules saved')
            })
            .catch((err: unknown) => {
                setError(
                    isDefinedORPCError(err)
                        ? getErrorMessage(err)
                        : UNKNOWN_ORPC_ERROR_MESSAGE
                )
            })
    }

    return (
        <EditorSection
            id="rules"
            title="Rules"
            description="How a deployment behaves in this environment. These are stored per environment; the editor is the only surface that writes them."
        >
            <Form onSubmit={save} pending={update.isPending} className="space-y-4">
                <div className="flex items-start justify-between gap-4">
                    <div className="space-y-1">
                        <p className="text-sm font-medium">
                            Auto-deploy on push
                        </p>
                        <p className="text-muted-foreground text-sm">
                            Deploy automatically when the tracked branch moves.
                        </p>
                    </div>
                    <Switch
                        checked={draft.autoDeployEnabled}
                        disabled={!canWrite}
                        aria-label="Auto-deploy on push"
                        onCheckedChange={(checked) => {
                            setDraft((prev) => ({
                                ...prev,
                                autoDeployEnabled: checked,
                            }))
                        }}
                    />
                </div>

                <div className="grid gap-4 md:grid-cols-2">
                    <FormField
                        label="Deployment strategy"
                        hint="Canary and blue-green need at least 2 replicas."
                        disabled={!canWrite}
                    >
                        <Select
                            value={draft.deploymentStrategy}
                            onValueChange={(value) => {
                                const entry = STRATEGIES.find(
                                    (strategy) => strategy.value === value
                                )
                                if (!entry) return
                                setDraft((prev) => ({
                                    ...prev,
                                    deploymentStrategy: entry.value,
                                }))
                            }}
                            disabled={!canWrite}
                        >
                            <SelectTrigger className="w-full">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {STRATEGIES.map((strategy) => (
                                    <SelectItem
                                        key={strategy.value}
                                        value={strategy.value}
                                    >
                                        {strategy.label}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </FormField>
                    <FormField
                        label="Health gate"
                        hint="What a failing health check does to the deployment."
                        disabled={!canWrite}
                    >
                        <Select
                            value={draft.healthGate}
                            onValueChange={(value) => {
                                const entry = HEALTH_GATES.find(
                                    (gate) => gate.value === value
                                )
                                if (!entry) return
                                setDraft((prev) => ({
                                    ...prev,
                                    healthGate: entry.value,
                                }))
                            }}
                            disabled={!canWrite}
                        >
                            <SelectTrigger className="w-full">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {HEALTH_GATES.map((gate) => (
                                    <SelectItem key={gate.value} value={gate.value}>
                                        {gate.label}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </FormField>
                    <FormField
                        label="Startup mode"
                        hint="Whether the new replica starts before, beside or after the old one."
                        disabled={!canWrite}
                    >
                        <Select
                            value={draft.startupMode}
                            onValueChange={(value) => {
                                const entry = STARTUP_MODES.find(
                                    (mode) => mode.value === value
                                )
                                if (!entry) return
                                setDraft((prev) => ({
                                    ...prev,
                                    startupMode: entry.value,
                                }))
                            }}
                            disabled={!canWrite}
                        >
                            <SelectTrigger className="w-full">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {STARTUP_MODES.map((mode) => (
                                    <SelectItem key={mode.value} value={mode.value}>
                                        {mode.label}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </FormField>
                    <FormField
                        label="Service profiles"
                        hint="Comma-separated Compose profiles that take part in this environment. Empty means all."
                        disabled={!canWrite}
                    >
                        <Input
                            value={draft.profiles}
                            autoComplete="off"
                            placeholder="web, worker"
                            onChange={(event) => {
                                setDraft((prev) => ({
                                    ...prev,
                                    profiles: event.target.value,
                                }))
                            }}
                        />
                    </FormField>
                    <FormField
                        id="rules-replicas-min"
                        label="Replicas (min)"
                        error={issues.min}
                        disabled={!canWrite}
                    >
                        <Input
                            type="number"
                            inputMode="numeric"
                            min={0}
                            step={1}
                            value={draft.min}
                            onChange={(event) => {
                                setDraft((prev) => ({
                                    ...prev,
                                    min: event.target.value,
                                }))
                            }}
                        />
                    </FormField>
                    <FormField
                        id="rules-replicas-max"
                        label="Replicas (max)"
                        error={issues.max}
                        disabled={!canWrite}
                    >
                        <Input
                            type="number"
                            inputMode="numeric"
                            min={0}
                            step={1}
                            value={draft.max}
                            onChange={(event) => {
                                setDraft((prev) => ({
                                    ...prev,
                                    max: event.target.value,
                                }))
                            }}
                        />
                    </FormField>
                    <FormField
                        id="rules-error-rate"
                        label="Max error rate (%)"
                        hint="A deployment failing more requests than this fails the gate."
                        error={issues.errorRate}
                        disabled={!canWrite}
                    >
                        <Input
                            type="number"
                            inputMode="decimal"
                            min={0}
                            max={100}
                            step={0.1}
                            value={draft.errorRate}
                            onChange={(event) => {
                                setDraft((prev) => ({
                                    ...prev,
                                    errorRate: event.target.value,
                                }))
                            }}
                        />
                    </FormField>
                    <FormField
                        id="rules-latency"
                        label="Max latency (ms)"
                        hint="p95 response time above which the gate fails."
                        error={issues.latency}
                        disabled={!canWrite}
                    >
                        <Input
                            type="number"
                            inputMode="numeric"
                            min={0}
                            step={50}
                            value={draft.latency}
                            onChange={(event) => {
                                setDraft((prev) => ({
                                    ...prev,
                                    latency: event.target.value,
                                }))
                            }}
                        />
                    </FormField>
                </div>

                <div className="flex items-start justify-between gap-4">
                    <div className="space-y-1">
                        <p className="text-sm font-medium">
                            Cross-region failover
                        </p>
                        <p className="text-muted-foreground text-sm">
                            Let traffic move to another region when this one
                            fails its traffic policy.
                        </p>
                    </div>
                    <Switch
                        checked={draft.allowCrossRegionFailover}
                        disabled={!canWrite}
                        aria-label="Cross-region failover"
                        onCheckedChange={(checked) => {
                            setDraft((prev) => ({
                                ...prev,
                                allowCrossRegionFailover: checked,
                            }))
                        }}
                    />
                </div>

                {error === null ? null : (
                    <p role="alert" className="text-destructive text-sm">
                        {error}
                    </p>
                )}
            </Form>
            {canWrite ? (
                <FormSaveBar
                    dirtyCount={guard.dirtyCount}
                    onSave={save}
                    onDiscard={() => {
                        setDraft(initial)
                        setError(null)
                    }}
                    pending={update.isPending}
                    invalidFields={invalidFields}
                />
            ) : null}
        </EditorSection>
    )
}
