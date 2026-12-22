'use client'

import { useRef, useState, type SyntheticEvent } from 'react'

import {
    Button,
    CodeBlock,
    Dialog,
    DialogContent,
    errorMessage,
    failureTitle,
    Field,
    FormSheet,
    InlineAlert,
    Textarea,
    TextInput,
    useFormState,
    type FormState,
} from '@deployer/ui/dashboard'

import { useIssueJoinToken } from '@/domains/fleet/hooks'
import {
    useApproveRelease,
    useRedeployRelease,
    useRollbackRelease,
    useScaleApplyRelease,
    useTriggerRelease,
} from '@/domains/releases/hooks'
import { useRestartService } from '@/domains/service-config/hooks/runtime-hooks'
import { useRestartManagedWeb } from '@/domains/settings/hooks'

import { COMMAND_ACTIONS_COPY, FIELD_COPY } from './command-actions-copy'
import {
    actionDialogDescription,
    initialActionValues,
    validateActionParameters,
    type ActionValues,
    type CommandAction,
    type CommandActionId,
} from './command-actions-model'

interface DialogActionProps {
    readonly action: CommandAction
    readonly onClose: () => void
    readonly onRan: () => void
}

type ActionForm = FormState<Record<string, string>>

function useActionForm(action: CommandAction): ActionForm {
    return useFormState({
        initial: initialActionValues(action),
        validate: (values) => validateActionParameters(action, values),
    })
}

function ActionFields({
    action,
    form,
}: {
    action: CommandAction
    form: ActionForm
}) {
    return (
        <>
            {action.fields.map((field) => {
                const copy = FIELD_COPY[field.name]
                return (
                    <Field
                        key={field.name}
                        label={copy.label}
                        hint={copy.hint}
                        error={form.error(field.name)}
                        required={field.required}
                        optional={!field.required}
                    >
                        {field.multiline === true ? (
                            <Textarea
                                {...form.bind(field.name)}
                                rows={3}
                                maxLength={field.maxLength}
                            />
                        ) : (
                            <TextInput
                                {...form.bind(field.name)}
                                mono={field.mono === true}
                                inputMode={
                                    field.format === 'integer'
                                        ? 'numeric'
                                        : undefined
                                }
                                autoComplete="off"
                                maxLength={field.maxLength}
                            />
                        )}
                    </Field>
                )
            })}
        </>
    )
}

function ParameterFormSheet({
    action,
    form,
    pending,
    failure,
    submit,
    onClose,
}: {
    action: CommandAction
    form: ActionForm
    pending: boolean
    failure: unknown
    submit: (event?: SyntheticEvent<HTMLFormElement>) => void
    onClose: () => void
}) {
    return (
        <FormSheet
            open
            onOpenChange={(next) => {
                if (!next) {
                    form.reset()
                    onClose()
                }
            }}
            title={action.label}
            description={actionDialogDescription(action)}
            submitLabel={action.confirmLabel}
            onSubmit={submit}
            pending={pending || form.submitting}
            error={failure === null ? undefined : errorMessage(failure)}
        >
            <ActionFields action={action} form={form} />
        </FormSheet>
    )
}

function ParameterDialog({
    action,
    pending,
    run,
    onClose,
    onRan,
    onResult,
}: DialogActionProps & {
    readonly pending: boolean
    readonly run: (values: ActionValues) => Promise<unknown>
    readonly onResult?: (result: unknown) => void
}) {
    const form = useActionForm(action)
    const [failure, setFailure] = useState<unknown>(null)
    const submit = form.submit(async (values) => {
        setFailure(null)
        try {
            const result = await run(values)
            onRan()
            if (onResult === undefined) onClose()
            else onResult(result)
        } catch (error) {
            setFailure(error)
        }
    })
    return (
        <ParameterFormSheet
            action={action}
            form={form}
            pending={pending}
            failure={failure}
            submit={submit}
            onClose={onClose}
        />
    )
}

function DeployDialog(props: DialogActionProps) {
    const trigger = useTriggerRelease()
    return (
        <ParameterDialog
            {...props}
            pending={trigger.pending}
            run={(values) => {
                const branch = values.branch?.trim() ?? ''
                return trigger.mutateAsync({
                    serviceId: values.serviceId?.trim() ?? '',
                    environmentId: values.environmentId?.trim() ?? '',
                    ...(branch === '' ? {} : { branch }),
                })
            }}
        />
    )
}

function RedeployDialog(props: DialogActionProps) {
    const redeploy = useRedeployRelease()
    return (
        <ParameterDialog
            {...props}
            pending={redeploy.pending}
            run={(values) => {
                const reason = values.reason?.trim() ?? ''
                return redeploy.mutateAsync({
                    id: values.releaseId?.trim() ?? '',
                    ...(reason === '' ? {} : { reason }),
                })
            }}
        />
    )
}

function RollbackDialog(props: DialogActionProps) {
    const rollback = useRollbackRelease()
    return (
        <ParameterDialog
            {...props}
            pending={rollback.pending}
            run={(values) => {
                const reason = values.reason?.trim() ?? ''
                return rollback.mutateAsync({
                    id: values.releaseId?.trim() ?? '',
                    targetId: values.targetId?.trim() ?? '',
                    ...(reason === '' ? {} : { reason }),
                })
            }}
        />
    )
}

function RestartDialog({ action, onClose, onRan }: DialogActionProps) {
    const form = useActionForm(action)
    const serviceId = form.values.serviceId?.trim() ?? ''
    const restart = useRestartService(serviceId)
    const [failure, setFailure] = useState<unknown>(null)
    const submit = form.submit(async () => {
        setFailure(null)
        try {
            await restart.mutateAsync()
            onRan()
            onClose()
        } catch (error) {
            setFailure(error)
        }
    })
    return (
        <ParameterFormSheet
            action={action}
            form={form}
            pending={restart.pending}
            failure={failure}
            submit={submit}
            onClose={onClose}
        />
    )
}

function ScaleDialog(props: DialogActionProps) {
    const scale = useScaleApplyRelease()
    return (
        <ParameterDialog
            {...props}
            pending={scale.pending}
            run={(values) =>
                scale.mutateAsync({
                    serviceId: values.serviceId?.trim() ?? '',
                    replicas: Number(values.replicas?.trim() ?? ''),
                })
            }
        />
    )
}

function ApproveDialog(props: DialogActionProps) {
    const approve = useApproveRelease()
    return (
        <ParameterDialog
            {...props}
            pending={approve.pending}
            run={(values) => {
                const comment = values.comment?.trim() ?? ''
                return approve.mutateAsync({
                    id: values.releaseId?.trim() ?? '',
                    ...(comment === '' ? {} : { comment }),
                })
            }}
        />
    )
}

interface IssuedToken {
    readonly token: string
    readonly expiresAt: string
}

function isIssuedToken(value: unknown): value is IssuedToken {
    if (typeof value !== 'object' || value === null) return false
    const token = Reflect.get(value, 'token')
    const expiresAt = Reflect.get(value, 'expiresAt')
    return typeof token === 'string' && typeof expiresAt === 'string'
}

function ConnectNodeDialog({ action, onClose, onRan }: DialogActionProps) {
    const issue = useIssueJoinToken()
    const [issued, setIssued] = useState<IssuedToken | null>(null)

    if (issued !== null) {
        const expiresLine = `${COMMAND_ACTIONS_COPY.dialog.expiresPrefix} ${issued.expiresAt}`
        return (
            <Dialog
                open
                onOpenChange={(next) => {
                    if (!next) onClose()
                }}
            >
                <DialogContent
                    title={COMMAND_ACTIONS_COPY.dialog.tokenTitle}
                    description={COMMAND_ACTIONS_COPY.dialog.tokenDescription}
                    footer={
                        <Button onClick={onClose}>
                            {COMMAND_ACTIONS_COPY.close}
                        </Button>
                    }
                >
                    <div className="space-y-4">
                        <CodeBlock
                            label={COMMAND_ACTIONS_COPY.dialog.tokenLabel}
                            code={issued.token}
                            wrap
                        />
                        <p className="text-muted-foreground text-sm">
                            {expiresLine}
                        </p>
                        <InlineAlert
                            tone="info"
                            title={
                                COMMAND_ACTIONS_COPY.dialog.tokenWarningTitle
                            }
                        >
                            {COMMAND_ACTIONS_COPY.dialog.tokenWarning}
                        </InlineAlert>
                    </div>
                </DialogContent>
            </Dialog>
        )
    }

    return (
        <ParameterDialog
            action={action}
            onClose={onClose}
            onRan={onRan}
            pending={issue.pending}
            run={(values) => {
                const ttlMinutes = Number(values.ttlMinutes?.trim() ?? '')
                const nodeId = values.nodeId?.trim() ?? ''
                return issue.mutateAsync({
                    ttlMinutes,
                    ...(nodeId === '' ? {} : { nodeId }),
                })
            }}
            onResult={(result) => {
                if (isIssuedToken(result)) setIssued(result)
                else onClose()
            }}
        />
    )
}

function ConfirmActionDialog({
    action,
    pending,
    run,
    onClose,
    onRan,
}: DialogActionProps & {
    readonly pending: boolean
    readonly run: () => Promise<unknown>
}) {
    const cancelRef = useRef<HTMLButtonElement>(null)
    const [busy, setBusy] = useState(false)
    const [failure, setFailure] = useState<unknown>(null)
    const working = busy || pending

    const confirm = async () => {
        if (working) return
        setFailure(null)
        setBusy(true)
        try {
            await run()
            onRan()
            onClose()
        } catch (error) {
            setFailure(error)
        } finally {
            setBusy(false)
        }
    }

    return (
        <Dialog
            open
            onOpenChange={(next) => {
                if (!next && !working) onClose()
            }}
        >
            <DialogContent
                title={action.confirmTitle ?? action.label}
                description={action.consequence}
                onOpenAutoFocus={(event) => {
                    event.preventDefault()
                    cancelRef.current?.focus()
                }}
                footer={
                    <>
                        <Button
                            ref={cancelRef}
                            disabled={working}
                            onClick={onClose}
                        >
                            {COMMAND_ACTIONS_COPY.cancel}
                        </Button>
                        <Button
                            variant={
                                action.risk === 'high' ? 'danger' : 'primary'
                            }
                            loading={working}
                            onClick={() => {
                                void confirm()
                            }}
                        >
                            {action.confirmLabel}
                        </Button>
                    </>
                }
            >
                <div className="space-y-3">
                    <p className="text-muted-foreground text-sm font-medium">
                        {action.riskLabel}
                    </p>
                    {failure === null ? null : (
                        <InlineAlert
                            tone="danger"
                            title={failureTitle(action.confirmLabel)}
                        >
                            {errorMessage(failure)}
                        </InlineAlert>
                    )}
                </div>
            </DialogContent>
        </Dialog>
    )
}

function RestartWebDialog(props: DialogActionProps) {
    const restart = useRestartManagedWeb()
    return (
        <ConfirmActionDialog
            {...props}
            pending={restart.pending}
            run={() => restart.mutateAsync({})}
        />
    )
}

/**
 * Renders the dialog for the palette action the operator picked. Mounted only
 * while an action is open, so the palette itself requires no query providers
 * for actions the operator never selected.
 */
export function CommandActionDialog({
    action,
    onClose,
    onRan,
}: {
    action: CommandAction | null
    onClose: () => void
    onRan: (id: CommandActionId) => void
}) {
    if (action === null) return null
    const props: DialogActionProps = {
        action,
        onClose,
        onRan: () => {
            onRan(action.id)
        },
    }
    switch (action.id) {
        case 'deploy':
            return <DeployDialog {...props} />
        case 'redeploy':
            return <RedeployDialog {...props} />
        case 'rollback':
            return <RollbackDialog {...props} />
        case 'restart':
            return <RestartDialog {...props} />
        case 'scale':
            return <ScaleDialog {...props} />
        case 'approve':
            return <ApproveDialog {...props} />
        case 'connect-node':
            return <ConnectNodeDialog {...props} />
        case 'restart-web':
            return <RestartWebDialog {...props} />
    }
}
