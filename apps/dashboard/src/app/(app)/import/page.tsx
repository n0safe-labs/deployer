'use client'

import {
    ConfigImportError,
    importDeployerConfig,
    importedConfigPlan,
    renderImportSummary,
    type ConfigImportResult,
    type ConfigImportSource,
} from '@deployer/deployer-config'
import { Download, FileWarning } from 'lucide-react'
import { useState } from 'react'

import {
    Button,
    CodeBlock,
    FileDrop,
    InlineAlert,
    PageFrame,
    PageHeader,
    Panel,
    Select,
    TextInput,
    Textarea,
} from '@deployer/ui/dashboard'

const SOURCES: { value: ConfigImportSource; label: string; hint: string }[] = [
    {
        value: 'compose',
        label: 'docker-compose.yml',
        hint: 'Compose Specification / Docker Compose YAML',
    },
    {
        value: 'coolify',
        label: 'Coolify export (JSON)',
        hint: 'Applications and databases from a Coolify JSON export',
    },
    {
        value: 'dokploy',
        label: 'Dokploy export (JSON)',
        hint: 'Applications and databases from a Dokploy JSON export',
    },
]

function isYamlFile(name: string): boolean {
    const lower = name.toLowerCase()
    return lower.endsWith('.yml') || lower.endsWith('.yaml')
}

function downloadYaml(yaml: string): void {
    const blob = new Blob([yaml], { type: 'application/yaml' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'deployer.yaml'
    link.click()
    URL.revokeObjectURL(url)
}

export default function ImportPage() {
    const [source, setSource] = useState<ConfigImportSource>('compose')
    const [text, setText] = useState('')
    const [projectName, setProjectName] = useState('')
    const [groupName, setGroupName] = useState('')
    const [result, setResult] = useState<ConfigImportResult | null>(null)
    const [error, setError] = useState<string | null>(null)

    const selected = SOURCES.find((option) => option.value === source)

    function generate(): void {
        setError(null)
        try {
            setResult(
                importDeployerConfig(source, text, {
                    projectName:
                        projectName.trim() === ''
                            ? undefined
                            : projectName.trim(),
                    groupName:
                        groupName.trim() === '' ? undefined : groupName.trim(),
                })
            )
        } catch (caught: unknown) {
            setResult(null)
            setError(
                caught instanceof ConfigImportError
                    ? caught.message
                    : caught instanceof Error
                      ? caught.message
                      : 'The source could not be imported.'
            )
        }
    }

    const plan = result === null ? null : importedConfigPlan(result)

    return (
        <PageFrame>
            <PageHeader
                title="Import configuration"
                description="Read a docker-compose, Coolify or Dokploy export and preview the deployer.yaml it produces. Nothing is applied from this page."
            />

            <Panel
                title="Source"
                description="Paste the export or choose a file. Parsing happens in your browser; the text is not uploaded."
                padded
            >
                <div className="grid gap-4">
                    <div className="grid gap-4 sm:grid-cols-2">
                        <label className="grid gap-1.5 text-sm">
                            <span className="font-medium">Source type</span>
                            <Select
                                value={source}
                                onValueChange={(value) => {
                                    setSource(value as ConfigImportSource)
                                    setResult(null)
                                }}
                                options={SOURCES.map((option) => ({
                                    value: option.value,
                                    label: option.label,
                                    description: option.hint,
                                }))}
                            />
                        </label>
                        <label className="grid gap-1.5 text-sm">
                            <span className="font-medium">
                                Project name (optional)
                            </span>
                            <TextInput
                                value={projectName}
                                onChange={(event) => {
                                    setProjectName(event.target.value)
                                }}
                                placeholder="Defaults to the source name"
                            />
                        </label>
                        <label className="grid gap-1.5 text-sm">
                            <span className="font-medium">
                                Group name (optional)
                            </span>
                            <TextInput
                                value={groupName}
                                onChange={(event) => {
                                    setGroupName(event.target.value)
                                }}
                                placeholder="Defaults to the compose project name"
                            />
                        </label>
                    </div>

                    <FileDrop
                        accept=".yml,.yaml,.json,application/json,text/yaml,application/yaml"
                        label="Choose an export or drop it here"
                        hint={
                            selected === undefined ? undefined : selected.hint
                        }
                        onFiles={(files) => {
                            const file = files[0]
                            if (file === undefined) return
                            void file.text().then((contents) => {
                                setText(contents)
                                setResult(null)
                                setError(null)
                                if (isYamlFile(file.name)) setSource('compose')
                            })
                        }}
                    />

                    <Textarea
                        aria-label="Export contents"
                        mono
                        rows={12}
                        value={text}
                        onChange={(event) => {
                            setText(event.target.value)
                            setResult(null)
                        }}
                        placeholder={
                            source === 'compose'
                                ? 'name: shop\nservices:\n  web:\n    image: nginx:1.27'
                                : '{ "applications": [ ... ] }'
                        }
                    />

                    <div className="flex flex-wrap items-center gap-2">
                        <Button
                            variant="primary"
                            onClick={generate}
                            disabled={text.trim() === ''}
                        >
                            Generate preview
                        </Button>
                        <Button
                            variant="secondary"
                            onClick={() => {
                                downloadYaml(result?.yaml ?? '')
                            }}
                            disabled={result === null}
                            iconStart={<Download aria-hidden />}
                        >
                            Download deployer.yaml
                        </Button>
                        {result === null ? null : (
                            <span className="text-muted-foreground text-sm">
                                {renderImportSummary(result)}
                            </span>
                        )}
                    </div>
                </div>
            </Panel>

            {error === null ? null : (
                <InlineAlert tone="danger" title="Import failed">
                    <pre className="whitespace-pre-wrap font-mono text-xs">
                        {error}
                    </pre>
                </InlineAlert>
            )}

            {result === null ? null : (
                <>
                    <Panel
                        title="Warnings"
                        meta={`${String(result.warnings.length)} reported`}
                        description="Unsupported fields are listed here with their source path. Nothing is dropped silently."
                    >
                        {result.warnings.length === 0 ? (
                            <p className="text-muted-foreground px-4 py-4 text-sm">
                                No warnings. Every field the target schema can
                                represent was imported.
                            </p>
                        ) : (
                            <div className="overflow-auto">
                                <table className="w-full text-left text-sm">
                                    <thead className="bg-muted/50">
                                        <tr>
                                            <th className="px-4 py-2 font-medium">
                                                Path
                                            </th>
                                            <th className="px-4 py-2 font-medium">
                                                Code
                                            </th>
                                            <th className="px-4 py-2 font-medium">
                                                Message
                                            </th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {result.warnings.map(
                                            (warning, index) => (
                                                <tr
                                                    key={`${String(index)}-${warning.path}-${warning.code}`}
                                                    className="border-border border-t align-top"
                                                >
                                                    <td className="px-4 py-2 font-mono text-xs">
                                                        {warning.path}
                                                    </td>
                                                    <td className="px-4 py-2 font-mono text-xs whitespace-nowrap">
                                                        {warning.code}
                                                    </td>
                                                    <td className="px-4 py-2">
                                                        {warning.message}
                                                    </td>
                                                </tr>
                                            )
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </Panel>

                    <Panel
                        title="Values to supply"
                        meta={`${String(result.needsValue.length)} needed`}
                        description="These values cannot be imported safely. The YAML below uses IMPORT_NEEDS_VALUE; do not apply it until every entry is replaced."
                    >
                        {result.needsValue.length === 0 ? (
                            <p className="text-muted-foreground px-4 py-4 text-sm">
                                No values need to be supplied.
                            </p>
                        ) : (
                            <ul className="divide-border divide-y">
                                {result.needsValue.map((entry) => (
                                    <li
                                        key={`${String(entry.service)}.${String(entry.key)}`}
                                        className="flex flex-wrap items-start gap-x-3 gap-y-1 px-4 py-3 text-sm"
                                    >
                                        <FileWarning
                                            aria-hidden
                                            className="text-muted-foreground mt-0.5 size-4 shrink-0"
                                        />
                                        <span className="font-mono text-xs">
                                            {entry.service}.{entry.key}
                                        </span>
                                        {entry.secret ? (
                                            <span className="bg-muted rounded px-1.5 py-0.5 text-xs font-medium">
                                                secret
                                            </span>
                                        ) : null}
                                        <span className="text-muted-foreground basis-full pl-7 font-mono text-xs">
                                            {entry.path}
                                        </span>
                                        <span className="text-muted-foreground basis-full pl-7">
                                            {entry.reason}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </Panel>

                    <Panel
                        title="Generated deployer.yaml"
                        meta={
                            plan === null
                                ? undefined
                                : `${String(plan.summary.create)} create entries`
                        }
                        description="Preview only. Use the download button above to save the file, then review it before applying."
                    >
                        <div className="p-4">
                            <CodeBlock
                                code={result.yaml}
                                label="Generated deployer.yaml"
                                lang="yaml"
                                maxHeight="36rem"
                            />
                        </div>
                    </Panel>
                </>
            )}
        </PageFrame>
    )
}
