'use client'

import { useState } from 'react'

import type { ReleaseDetail } from '@deployer/bff-contracts'
import {
    ConfirmDialog,
    Field,
    FormSheet,
    InlineAlert,
    Select,
    Textarea,
} from '@deployer/ui/dashboard'

import { useServiceEnvironments } from '@/domains/services/hooks'

import { usePromotionEligibility, usePromoteRelease } from '../hooks'
import { promotableTargets } from '../promotion-gate'

/**
 * "Promote to…": choose another environment of the same project, then confirm. The promotion
 * replays the artifact this release already runs — no rebuild — so the target environment gets
 * the exact image and digest. A production target that requires approval parks the new release.
 */
export function PromoteRelease({
    release,
    title,
    open,
    onOpenChange,
    onStarted,
}: {
    release: ReleaseDetail
    title: string
    open: boolean
    onOpenChange: (open: boolean) => void
    onStarted?: (releaseId: string) => void
}) {
    const envs = useServiceEnvironments(release.serviceId)
    const gate = usePromotionEligibility(release.serviceId)
    const project = {
        items: (envs.data?.environments ?? []).filter((entry) => entry.active),
        pending: envs.isPending,
    }
    const [target, setTarget] = useState('')
    const [note, setNote] = useState('')
    const [confirming, setConfirming] = useState(false)
    const [problem, setProblem] = useState<string | undefined>(undefined)

    const targets = promotableTargets(
        project.items.filter(
            (environment) =>
                environment.active &&
                environment.name.toLowerCase() !==
                    release.environment.toLowerCase() &&
                environment.slug.toLowerCase() !==
                    release.environment.toLowerCase()
        ),
        gate.state === 'allowed' ? gate.promotion : undefined
    )
    const chosen = targets.find((environment) => environment.id === target)
    const policyExcludesAll =
        gate.state === 'allowed' && gate.promotion.targetKinds.length > 0

    const reset = () => {
        setTarget('')
        setNote('')
        setProblem(undefined)
    }
    /** The gate's reason, or undefined when it is open. */
    const gateProblem = () =>
        gate.state === 'checking'
            ? 'The promotion policy is still being checked. Try again in a moment.'
            : gate.state === 'blocked' || gate.state === 'unknown'
              ? gate.reason
              : undefined
    const promote = usePromoteRelease((started) => {
        setConfirming(false)
        reset()
        onStarted?.(started)
    })

    return (
        <>
            <FormSheet
                open={open}
                onOpenChange={(next) => {
                    if (!next) reset()
                    onOpenChange(next)
                }}
                title={`Promote ${title}`}
                description={`Send the build that is live in ${release.environment} to another environment of ${release.projectName ?? 'this project'}.`}
                submitLabel="Review promotion"
                submitDisabled={
                    gate.state !== 'allowed' ||
                    (project.pending && release.projectId !== null)
                }
                onSubmit={(event) => {
                    event.preventDefault()
                    const blocked = gateProblem()
                    if (blocked !== undefined) {
                        setProblem(blocked)
                        return
                    }
                    if (chosen === undefined) {
                        setProblem('Choose the environment to promote to')
                        return
                    }
                    setProblem(undefined)
                    onOpenChange(false)
                    setConfirming(true)
                }}
            >
                <InlineAlert tone="info" title="No rebuild">
                    The target environment receives the same image and digest
                    that is live in {release.environment}; nothing is built
                    again.
                </InlineAlert>
                {gate.state === 'blocked' ? (
                    <InlineAlert tone="warn" title="Promotion is not available">
                        {gate.reason}
                    </InlineAlert>
                ) : null}
                {gate.state === 'unknown' ? (
                    <InlineAlert
                        tone="danger"
                        title="Promotion could not be checked"
                    >
                        {gate.reason}
                    </InlineAlert>
                ) : null}
                {gate.state === 'checking' ? (
                    <p
                        aria-live="polite"
                        className="text-muted-foreground text-sm"
                    >
                        Checking whether you may promote…
                    </p>
                ) : null}
                <Field label="Promote to" required error={problem}>
                    {targets.length === 0 && !project.pending ? (
                        <p className="text-muted-foreground text-sm">
                            {policyExcludesAll
                                ? 'The promotion policy does not allow any other active environment of this project.'
                                : 'This project has no other active environment to promote to.'}
                        </p>
                    ) : (
                        <Select
                            value={target === '' ? undefined : target}
                            onValueChange={(value) => {
                                setTarget(value)
                                setProblem(undefined)
                            }}
                            placeholder="Choose an environment"
                            options={targets.map((environment) => ({
                                value: environment.id,
                                label: environment.name,
                                ...(environment.requireApproval
                                    ? {
                                          description:
                                              'Needs an approval before it deploys',
                                      }
                                    : {}),
                            }))}
                        />
                    )}
                </Field>
                <Field
                    label="Note"
                    optional
                    hint="Kept with the promotion so the record says why."
                >
                    <Textarea
                        rows={3}
                        value={note}
                        onChange={(event) => {
                            setNote(event.target.value)
                        }}
                    />
                </Field>
            </FormSheet>

            <ConfirmDialogSlot
                chosen={chosen}
                release={release}
                title={title}
                confirming={confirming}
                pending={promote.pending}
                onOpenChange={(next) => {
                    setConfirming(next)
                    if (!next) reset()
                }}
                onConfirm={() => {
                    const blocked = gateProblem()
                    if (blocked !== undefined) {
                        setProblem(blocked)
                        return undefined
                    }
                    return chosen === undefined
                        ? undefined
                        : promote.mutateAsync({
                              params: { id: release.id },
                              body: {
                                  environmentId: chosen.id,
                                  ...(note.trim() === ''
                                      ? {}
                                      : { note: note.trim() }),
                              },
                          })
                }}
            />
        </>
    )
}

function ConfirmDialogSlot({
    chosen,
    release,
    title,
    confirming,
    pending,
    onOpenChange,
    onConfirm,
}: {
    chosen: { id: string; name: string; requireApproval?: boolean } | undefined
    release: ReleaseDetail
    title: string
    confirming: boolean
    pending: boolean
    onOpenChange: (open: boolean) => void
    onConfirm: () => Promise<unknown> | undefined
}) {
    const name = chosen?.name ?? 'the chosen environment'
    return (
        <ConfirmDialog
            open={confirming}
            onOpenChange={onOpenChange}
            title={`Promote ${title} to ${name}?`}
            consequence={`The build live in ${release.environment} is deployed into ${name}${
                chosen?.requireApproval === true
                    ? ', where it waits for an approval'
                    : ''
            }. ${release.environment} keeps running it.`}
            confirmLabel={`Promote to ${name}`}
            destructive={false}
            pending={pending}
            onConfirm={onConfirm}
        />
    )
}
