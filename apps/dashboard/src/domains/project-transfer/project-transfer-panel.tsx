'use client'

import { Download, FileWarning, Move, Upload } from 'lucide-react'
import { useState } from 'react'

import type {
    ProjectTransferConflictPolicy,
    ProjectTransferFormat,
    ProjectTransferReport,
} from '@deployer/bff-contracts'
import {
    Button,
    Field,
    FileDrop,
    InlineAlert,
    Panel,
    Select,
    TextInput,
    Textarea,
} from '@deployer/ui/dashboard'

import { useProjectGroups } from '@/domains/tree/hooks/use-project-groups'

import {
    useCloneProjectTransfer,
    useExportProjectTransfer,
    useImportProjectTransfer,
    useMoveGroupProjectTransfer,
    useMoveServiceProjectTransfer,
    usePreviewProjectTransfer,
} from './hooks'
import {
    defaultCloneName,
    parseServiceNames,
    TRANSFER_CONFLICT_OPTIONS,
    transferSummary,
} from './model'
import { TransferReportView } from './transfer-report'

type ConflictPolicy = ProjectTransferConflictPolicy

function conflictOptions() {
    return TRANSFER_CONFLICT_OPTIONS.map((option) => ({
        value: option.value,
        label: option.label,
        description: option.description,
    }))
}

/**
 * The project transfer panel (FEAT-089): export, clone, import/move.
 *
 * Hosted on a real project group's Manage tab. Every write is a one-shot call;
 * the tree and the project list are invalidated on success. The import preview is
 * the same server plan as the import, so the row the operator reviews is the row
 * that will be written.
 */
export function ProjectTransferPanel({
    projectId,
    projectName,
    services,
    groups,
    readOnly = false,
}: {
    projectId: string
    projectName: string
    services: readonly { id: string; name: string }[]
    groups: readonly { id: string; name: string }[]
    readOnly?: boolean
}) {
    const projects = useProjectGroups()
    const exportProject = useExportProjectTransfer()
    const cloneProject = useCloneProjectTransfer()
    const preview = usePreviewProjectTransfer()
    const importProject = useImportProjectTransfer()
    const moveService = useMoveServiceProjectTransfer()
    const moveGroup = useMoveGroupProjectTransfer()

    const [format, setFormat] = useState<ProjectTransferFormat>('json')
    const [cloneName, setCloneName] = useState(defaultCloneName(projectName))
    const [cloneSuffix, setCloneSuffix] = useState('')
    const [cloneServices, setCloneServices] = useState('')
    const [clonePolicy, setClonePolicy] = useState<ConflictPolicy>('rename')

    const [content, setContent] = useState('')
    const [importMode, setImportMode] = useState<'existing' | 'new'>('existing')
    const [newProjectName, setNewProjectName] = useState('')
    const [importPolicy, setImportPolicy] = useState<ConflictPolicy>('fail')
    const [previewReport, setPreviewReport] =
        useState<ProjectTransferReport | null>(null)
    const [importReport, setImportReport] =
        useState<ProjectTransferReport | null>(null)

    const [moveKind, setMoveKind] = useState<'service' | 'group'>('service')
    const [moveId, setMoveId] = useState('')
    const [moveTarget, setMoveTarget] = useState('')
    const [movePolicy, setMovePolicy] = useState<ConflictPolicy>('rename')
    const [moveReport, setMoveReport] = useState<ProjectTransferReport | null>(
        null
    )

    const targets = projects.items.filter((project) => project.id !== projectId)
    const moveOptions = (
        moveKind === 'service'
            ? services.map((service) => ({
                  value: service.id,
                  label: service.name,
              }))
            : groups.map((group) => ({
                  value: group.id,
                  label: group.name,
              }))
    ).filter((option) => option.value !== '')

    const importBody = {
        content,
        conflictPolicy: importPolicy,
        ...(importMode === 'existing'
            ? { targetProjectId: projectId }
            : newProjectName.trim() === ''
              ? {}
              : { targetProjectName: newProjectName.trim() }),
    }

    return (
        <div className="space-y-6">
            <Panel
                title="Export"
                description="A versioned, portable document. Secret values are replaced by a required-secret placeholder before the file is written."
                padded
            >
                <div className="flex flex-wrap items-end gap-3">
                    <label className="grid gap-1.5 text-sm">
                        <span className="font-medium">Format</span>
                        <Select
                            value={format}
                            onValueChange={(value) => {
                                setFormat(value as ProjectTransferFormat)
                            }}
                            options={[
                                { value: 'json', label: 'JSON' },
                                { value: 'yaml', label: 'YAML' },
                            ]}
                        />
                    </label>
                    <Button
                        iconStart={<Download aria-hidden />}
                        loading={exportProject.pending}
                        onClick={() => {
                            exportProject.mutate({ projectId, format })
                        }}
                    >
                        Download {format.toUpperCase()}
                    </Button>
                </div>
            </Panel>

            <Panel
                title="Clone this project"
                description="Creates an independent project through the export/import pipeline. Secrets arrive empty and are listed as required."
                padded
            >
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="New project name">
                        <TextInput
                            value={cloneName}
                            disabled={readOnly}
                            onChange={(event) => {
                                setCloneName(event.target.value)
                            }}
                        />
                    </Field>
                    <Field
                        label="Domain suffix"
                        optional
                        hint="Appended to the first label: api.example.com → api-copy.example.com."
                    >
                        <TextInput
                            value={cloneSuffix}
                            disabled={readOnly}
                            placeholder="copy"
                            onChange={(event) => {
                                setCloneSuffix(
                                    event.target.value.trim().toLowerCase()
                                )
                            }}
                        />
                    </Field>
                    <Field
                        label="Conflict policy"
                        hint="Two clones of the same source collide on service names."
                    >
                        <Select
                            value={clonePolicy}
                            onValueChange={(value) => {
                                setClonePolicy(value as ConflictPolicy)
                            }}
                            options={conflictOptions()}
                        />
                    </Field>
                    <Field
                        label="Only these services"
                        optional
                        hint="Comma-separated names. Empty clones everything; a child is always kept with its parent."
                    >
                        <TextInput
                            value={cloneServices}
                            disabled={readOnly}
                            placeholder="web, api"
                            onChange={(event) => {
                                setCloneServices(event.target.value)
                            }}
                        />
                    </Field>
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-3">
                    <Button
                        variant="primary"
                        loading={cloneProject.pending}
                        disabled={readOnly || cloneName.trim() === ''}
                        onClick={() => {
                            const serviceNames =
                                parseServiceNames(cloneServices)
                            cloneProject.mutate(
                                {
                                    projectId,
                                    body: {
                                        name: cloneName.trim(),
                                        conflictPolicy: clonePolicy,
                                        ...(cloneSuffix.trim() === ''
                                            ? {}
                                            : {
                                                  domainSuffix:
                                                      cloneSuffix.trim(),
                                              }),
                                        ...(serviceNames === undefined
                                            ? {}
                                            : { serviceNames }),
                                    },
                                },
                                {
                                    onSuccess: (report) => {
                                        setImportReport(report)
                                    },
                                }
                            )
                        }}
                    >
                        Clone project
                    </Button>
                    <span className="text-muted-foreground text-sm">
                        The source stays untouched.
                    </span>
                </div>
                {importReport === null ? null : (
                    <div className="mt-4">
                        <TransferReportView report={importReport} />
                    </div>
                )}
            </Panel>

            <Panel
                title="Import a document"
                description="Upload a project export, preview the plan, then import. A failure rolls the whole project back; nothing half-created survives."
                padded
            >
                <div className="grid gap-4">
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field
                            label="Destination"
                            hint="An existing project keeps its settings and reuses its environments by name."
                        >
                            <Select
                                value={importMode}
                                onValueChange={(value) => {
                                    setImportMode(value as 'existing' | 'new')
                                    setPreviewReport(null)
                                }}
                                options={[
                                    {
                                        value: 'existing',
                                        label: `Import into ${projectName}`,
                                    },
                                    {
                                        value: 'new',
                                        label: 'Create a new project',
                                    },
                                ]}
                            />
                        </Field>
                        {importMode === 'new' ? (
                            <Field
                                label="New project name"
                                hint="Defaults to the name in the document."
                            >
                                <TextInput
                                    value={newProjectName}
                                    onChange={(event) => {
                                        setNewProjectName(event.target.value)
                                        setPreviewReport(null)
                                    }}
                                    placeholder="Leave empty to use the document"
                                />
                            </Field>
                        ) : null}
                        <Field label="Conflict policy">
                            <Select
                                value={importPolicy}
                                onValueChange={(value) => {
                                    setImportPolicy(value as ConflictPolicy)
                                    setPreviewReport(null)
                                }}
                                options={conflictOptions()}
                            />
                        </Field>
                    </div>

                    <FileDrop
                        accept=".json,.yaml,.yml,application/json,application/yaml,text/yaml"
                        label="Choose a project export or drop it here"
                        hint="JSON or YAML, up to 2 MiB. Parsing happens on the server."
                        onFiles={(files) => {
                            const file = files[0]
                            if (file === undefined) return
                            void file.text().then((text) => {
                                setContent(text)
                                setPreviewReport(null)
                                setImportReport(null)
                            })
                        }}
                    />
                    <Textarea
                        aria-label="Project export contents"
                        mono
                        rows={8}
                        value={content}
                        onChange={(event) => {
                            setContent(event.target.value)
                            setPreviewReport(null)
                            setImportReport(null)
                        }}
                        placeholder={
                            '{ "schemaVersion": "deployer.project-export/v1", ... }'
                        }
                    />
                    <div className="flex flex-wrap items-center gap-3">
                        <Button
                            iconStart={<FileWarning aria-hidden />}
                            loading={preview.pending}
                            disabled={content.trim() === ''}
                            onClick={() => {
                                preview.mutate(importBody, {
                                    onSuccess: (report) => {
                                        setPreviewReport(report)
                                        setImportReport(null)
                                    },
                                })
                            }}
                        >
                            Preview
                        </Button>
                        <Button
                            variant="primary"
                            iconStart={<Upload aria-hidden />}
                            loading={importProject.pending}
                            disabled={readOnly || content.trim() === ''}
                            onClick={() => {
                                importProject.mutate(importBody, {
                                    onSuccess: (report) => {
                                        setImportReport(report)
                                    },
                                })
                            }}
                        >
                            Import
                        </Button>
                        {previewReport === null ? null : (
                            <span className="text-muted-foreground text-sm">
                                {transferSummary(previewReport)}
                            </span>
                        )}
                    </div>
                    {previewReport === null ? null : (
                        <TransferReportView report={previewReport} />
                    )}
                    {importReport === null ? null : (
                        <TransferReportView report={importReport} />
                    )}
                </div>
            </Panel>

            <Panel
                title="Move to another project"
                description="Moves a service (with its children) or a group (with its subtree). The same-owner rule and manage permission on both projects are enforced by the server."
                padded
            >
                {targets.length === 0 ? (
                    <InlineAlert tone="info">
                        Create a second project before moving resources.
                    </InlineAlert>
                ) : (
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field label="Resource type">
                            <Select
                                value={moveKind}
                                onValueChange={(value) => {
                                    setMoveKind(value as 'service' | 'group')
                                    setMoveId('')
                                }}
                                options={[
                                    { value: 'service', label: 'Service' },
                                    { value: 'group', label: 'Group' },
                                ]}
                            />
                        </Field>
                        <Field label="Resource">
                            <Select
                                value={moveId}
                                onValueChange={setMoveId}
                                options={
                                    moveOptions.length === 0
                                        ? [
                                              {
                                                  value: '',
                                                  label: 'Nothing to move',
                                              },
                                          ]
                                        : moveOptions
                                }
                            />
                        </Field>
                        <Field label="Target project">
                            <Select
                                value={moveTarget}
                                onValueChange={setMoveTarget}
                                options={
                                    targets.length === 0
                                        ? [{ value: '', label: 'No target' }]
                                        : targets.map((project) => ({
                                              value: project.id,
                                              label: project.name,
                                          }))
                                }
                            />
                        </Field>
                        <Field label="Conflict policy">
                            <Select
                                value={movePolicy}
                                onValueChange={(value) => {
                                    setMovePolicy(value as ConflictPolicy)
                                }}
                                options={conflictOptions()}
                            />
                        </Field>
                    </div>
                )}
                <div className="mt-4 flex flex-wrap items-center gap-3">
                    <Button
                        iconStart={<Move aria-hidden />}
                        loading={moveService.pending || moveGroup.pending}
                        disabled={
                            readOnly ||
                            moveId === '' ||
                            moveTarget === '' ||
                            targets.length === 0
                        }
                        onClick={() => {
                            const onSuccess = (
                                report: ProjectTransferReport
                            ) => {
                                setMoveReport(report)
                            }
                            if (moveKind === 'service') {
                                moveService.mutate(
                                    {
                                        serviceId: moveId,
                                        body: {
                                            targetProjectId: moveTarget,
                                            conflictPolicy: movePolicy,
                                        },
                                    },
                                    { onSuccess }
                                )
                                return
                            }
                            moveGroup.mutate(
                                {
                                    groupId: moveId,
                                    body: {
                                        targetProjectId: moveTarget,
                                        conflictPolicy: movePolicy,
                                    },
                                },
                                { onSuccess }
                            )
                        }}
                    >
                        Move {moveKind}
                    </Button>
                </div>
                {moveReport === null ? null : (
                    <div className="mt-4">
                        <TransferReportView report={moveReport} />
                    </div>
                )}
            </Panel>
        </div>
    )
}
