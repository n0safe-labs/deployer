'use client'

import { Download } from 'lucide-react'
import { useMemo, useState } from 'react'

import {
    Button,
    CodeBlock,
    Field,
    InlineAlert,
    MonoId,
    Panel,
    ReadError,
    SkeletonCard,
    Switch,
    Textarea,
} from '@deployer/ui/dashboard'

import {
    useApplyManifest,
    useDeclaredManifest,
} from '@/domains/service-config/hooks'
import {
    checkManifest,
    diffStats,
    lineDiff,
} from '@/domains/service-config/model'

import { DiffView, diffSummary } from './diff-view'

function download(filename: string, text: string) {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/yaml' }))
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    document.body.append(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
}

export function ManifestTab({
    serviceId,
    serviceName,
}: {
    serviceId: string
    serviceName: string
}) {
    const manifest = useDeclaredManifest(serviceId)
    const apply = useApplyManifest(serviceId)
    const [draft, setDraft] = useState<string | null>(null)
    const [full, setFull] = useState(false)

    const declared = manifest.data?.text ?? ''
    const text = draft ?? declared
    const plan = useMemo(() => lineDiff(declared, text), [declared, text])
    const stats = diffStats(plan)
    const changed = stats.added + stats.removed > 0
    const problem = changed ? checkManifest(text) : null

    if (!manifest.data) {
        return manifest.isPending ? (
            <SkeletonCard lines={10} />
        ) : (
            <ReadError
                what="the manifest"
                onRetry={() => void manifest.refetch()}
            />
        )
    }

    return (
        <div className="space-y-6">
            <Panel
                title="Declared manifest"
                description="The project manifest as code, generated from live state. Secret values are never written."
                meta={<MonoId value={manifest.data.manifestHash} />}
                actions={
                    <Button
                        size="sm"
                        iconStart={<Download />}
                        onClick={() => {
                            download(`${serviceName}.deployer.yaml`, declared)
                        }}
                    >
                        Download
                    </Button>
                }
                padded
            >
                <CodeBlock
                    label="Declared manifest"
                    code={declared}
                    lang="yaml"
                    maxHeight="26rem"
                />
            </Panel>

            <Panel
                title="Plan a change"
                description="Edit the manifest and see what applying it would change before anything happens."
                meta={changed ? diffSummary(plan) : undefined}
                padded
            >
                <div className="space-y-4">
                    <Field label="Edited manifest">
                        <Textarea
                            mono
                            rows={14}
                            spellCheck={false}
                            wrap="off"
                            className="whitespace-pre"
                            value={text}
                            onChange={(event) => {
                                setDraft(event.target.value)
                            }}
                        />
                    </Field>

                    {changed ? (
                        <div className="space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <h3 className="text-sm font-medium">Plan</h3>
                                <Switch
                                    label="Show unchanged lines"
                                    checked={full}
                                    onCheckedChange={setFull}
                                />
                            </div>
                            <DiffView
                                lines={plan}
                                label="Plan: changes if this manifest is applied"
                                full={full}
                            />
                            {problem ? (
                                <InlineAlert
                                    tone="danger"
                                    title="This manifest cannot be applied"
                                >
                                    {problem}
                                </InlineAlert>
                            ) : null}
                        </div>
                    ) : (
                        <p className="text-muted-foreground text-sm">
                            The edited manifest matches the declared one. Change
                            a line to see a plan.
                        </p>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                        <Button
                            variant="primary"
                            loading={apply.pending}
                            disabled={!changed || problem !== null}
                            onClick={() => {
                                apply.mutate(text, {
                                    onSuccess: () => {
                                        setDraft(null)
                                    },
                                })
                            }}
                        >
                            Apply manifest
                        </Button>
                        <Button
                            variant="quiet"
                            disabled={draft === null || apply.pending}
                            onClick={() => {
                                setDraft(null)
                            }}
                        >
                            Discard edits
                        </Button>
                    </div>
                    <p className="text-muted-foreground text-sm">
                        Applying updates the project from this file. The Build
                        and Runtime forms do not read an edited manifest back
                        yet.
                    </p>
                </div>
            </Panel>
        </div>
    )
}
