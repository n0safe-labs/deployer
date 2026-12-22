'use client'

import { RefreshCw } from 'lucide-react'
import { useState } from 'react'

import {
    Button,
    InlineAlert,
    PageFrame,
    PageHeader,
    Panel,
    TextInput,
    Textarea,
} from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'
import {
    STACKS_CLASSES,
    STACKS_COPY,
    STACKS_PATHS,
    STACKS_SEP,
} from '@/domains/stacks/copy'
import { useStacks } from '@/domains/stacks/hooks'
import { stacksEndpoints } from '@/domains/stacks/endpoints'
import {
    describeStackError,
    validateComposeContent,
    validateComposePath,
    type StackErrorView,
} from '@/domains/stacks/models'

function ListSpacer() {
    return <div className="h-2" />
}

export default function StacksPage() {
    const [projectId, setProjectId] = useState('')
    const [environment, setEnvironment] = useState('')
    const [name, setName] = useState('')
    const [composePath, setComposePath] = useState('compose.yaml')
    const [composeContent, setComposeContent] = useState('')
    const [profiles, setProfiles] = useState('')
    const [envRefs, setEnvRefs] = useState('')
    const [expectedHash, setExpectedHash] = useState('')
    const [adoptExisting, setAdoptExisting] = useState(false)
    const [error, setError] = useState<StackErrorView | null>(null)
    const [busy, setBusy] = useState(false)
    const stacks = useStacks({
        ...(projectId.trim() === '' ? {} : { projectId: projectId.trim() }),
        ...(environment.trim() === ''
            ? {}
            : { environment: environment.trim() }),
    })

    const contentError = validateComposeContent(composeContent)
    const pathError = validateComposePath(composePath)

    async function submit() {
        setError(null)
        if (contentError !== null || pathError !== null) {
            setError({
                code: 'validation',
                title: 'Validation',
                message: contentError ?? pathError ?? '',
                manualPath: null,
                operationId: null,
                succeeded: [],
                failed: [],
            })
            return
        }
        setBusy(true)
        try {
            const body = {
                projectId: projectId.trim(),
                environment: environment.trim(),
                name: name.trim(),
                composePath: composePath.trim(),
                composeContent,
                profiles: profiles
                    .split(',')
                    .map((entry) => entry.trim())
                    .filter((entry) => entry !== ''),
                envRefs: envRefs
                    .split(',')
                    .map((entry) => entry.trim())
                    .filter((entry) => entry !== ''),
                ...(expectedHash.trim() === ''
                    ? {}
                    : { expectedComposeHash: expectedHash.trim() }),
            }
            if (adoptExisting) {
                await stacksEndpoints.adopt.call({
                    body: { ...body, adoptExisting: true },
                })
            } else {
                await stacksEndpoints.create.call({ body })
            }
            await stacks.refetch()
            setComposeContent('')
            setName('')
        } catch (caught: unknown) {
            setError(describeStackError(caught))
        } finally {
            setBusy(false)
        }
    }

    return (
        <PageFrame>
            <div className={STACKS_CLASSES.page}>
                <PageHeader
                    title={STACKS_COPY.pageTitle}
                    description={STACKS_COPY.pageDescription}
                    actions={
                        <Button
                            variant="secondary"
                            loading={stacks.isFetching}
                            onClick={() => void stacks.refetch()}
                        >
                            <RefreshCw aria-hidden />
                            {STACKS_COPY.refresh}
                        </Button>
                    }
                />

                <Panel
                    title={
                        adoptExisting
                            ? STACKS_COPY.adoptTitle
                            : STACKS_COPY.createTitle
                    }
                    description={STACKS_COPY.detailIntro}
                >
                    <div className={STACKS_CLASSES.form}>
                        <div className={STACKS_CLASSES.formGrid}>
                            <label className="grid gap-1.5 text-sm">
                                <span className="font-medium">
                                    {STACKS_COPY.project}
                                </span>
                                <TextInput
                                    value={projectId}
                                    onChange={(event) =>
                                        setProjectId(event.target.value)
                                    }
                                    placeholder={STACKS_COPY.project}
                                />
                            </label>
                            <label className="grid gap-1.5 text-sm">
                                <span className="font-medium">
                                    {STACKS_COPY.environment}
                                </span>
                                <TextInput
                                    value={environment}
                                    onChange={(event) =>
                                        setEnvironment(event.target.value)
                                    }
                                    placeholder={STACKS_COPY.environment}
                                />
                            </label>
                            <label className="grid gap-1.5 text-sm">
                                <span className="font-medium">
                                    {STACKS_COPY.name}
                                </span>
                                <TextInput
                                    value={name}
                                    onChange={(event) =>
                                        setName(event.target.value)
                                    }
                                    placeholder={STACKS_COPY.name}
                                />
                            </label>
                            <label className="grid gap-1.5 text-sm">
                                <span className="font-medium">
                                    {STACKS_COPY.composePath}
                                </span>
                                <TextInput
                                    value={composePath}
                                    onChange={(event) =>
                                        setComposePath(event.target.value)
                                    }
                                    placeholder={STACKS_COPY.composePath}
                                    mono
                                />
                            </label>
                            <label className="grid gap-1.5 text-sm">
                                <span className="font-medium">
                                    {STACKS_COPY.profiles}
                                </span>
                                <TextInput
                                    value={profiles}
                                    onChange={(event) =>
                                        setProfiles(event.target.value)
                                    }
                                    placeholder={STACKS_COPY.profiles}
                                />
                            </label>
                            <label className="grid gap-1.5 text-sm">
                                <span className="font-medium">
                                    {STACKS_COPY.envRefs}
                                </span>
                                <TextInput
                                    value={envRefs}
                                    onChange={(event) =>
                                        setEnvRefs(event.target.value)
                                    }
                                    placeholder={STACKS_COPY.envRefs}
                                />
                            </label>
                            <label className="grid gap-1.5 text-sm">
                                <span className="font-medium">
                                    {STACKS_COPY.expectedHash}
                                </span>
                                <TextInput
                                    value={expectedHash}
                                    onChange={(event) =>
                                        setExpectedHash(event.target.value)
                                    }
                                    placeholder={STACKS_COPY.expectedHash}
                                    mono
                                />
                            </label>
                            <label className="flex items-center gap-2 pt-6 text-sm">
                                <input
                                    type="checkbox"
                                    checked={adoptExisting}
                                    onChange={(event) =>
                                        setAdoptExisting(event.target.checked)
                                    }
                                />
                                <span>{STACKS_COPY.adoptExisting}</span>
                            </label>
                        </div>
                        <Textarea
                            aria-label={STACKS_COPY.composeContent}
                            mono
                            rows={10}
                            value={composeContent}
                            onChange={(event) =>
                                setComposeContent(event.target.value)
                            }
                            placeholder={STACKS_COPY.composeContent}
                        />
                        <div className={STACKS_CLASSES.actions}>
                            <Button
                                variant="primary"
                                loading={busy}
                                onClick={() => void submit()}
                            >
                                {adoptExisting
                                    ? STACKS_COPY.adopt
                                    : STACKS_COPY.create}
                            </Button>
                        </div>
                    </div>
                </Panel>

                {error === null ? null : (
                    <InlineAlert tone="danger" title={error.title}>
                        {error.message}
                        {error.manualPath === null ? null : (
                            <div className={STACKS_CLASSES.meta}>
                                {error.manualPath}
                            </div>
                        )}
                    </InlineAlert>
                )}

                {stacks.error !== null ? (
                    <InlineAlert
                        tone="danger"
                        title={describeStackError(stacks.error).title}
                    >
                        {describeStackError(stacks.error).message}
                    </InlineAlert>
                ) : null}

                <Panel title={STACKS_COPY.pageTitle}>
                    {stacks.isLoading ? (
                        <div className={STACKS_CLASSES.meta}>
                            {STACKS_COPY.loading}
                        </div>
                    ) : (stacks.data?.items ?? []).length === 0 ? (
                        <div className={STACKS_CLASSES.meta}>
                            {STACKS_COPY.empty}
                        </div>
                    ) : (
                        <ul className={STACKS_CLASSES.list}>
                            {(stacks.data?.items ?? []).map((stack) => (
                                <li
                                    key={stack.id}
                                    className={STACKS_CLASSES.row}
                                >
                                    <AppLink
                                        className={STACKS_CLASSES.stackLink}
                                        href={STACKS_PATHS.detail(stack.id)}
                                    >
                                        {stack.name}
                                    </AppLink>
                                    <div className={STACKS_CLASSES.meta}>
                                        {stack.environment}
                                        {STACKS_SEP.dot}
                                        {stack.status}
                                        {STACKS_SEP.dot}
                                        {stack.composePath}
                                        {STACKS_SEP.dot}
                                        {STACKS_COPY.currentHash}
                                        {STACKS_SEP.space}
                                        {stack.composeHash.slice(0, 12)}
                                    </div>
                                    <ListSpacer />
                                </li>
                            ))}
                        </ul>
                    )}
                </Panel>
            </div>
        </PageFrame>
    )
}
