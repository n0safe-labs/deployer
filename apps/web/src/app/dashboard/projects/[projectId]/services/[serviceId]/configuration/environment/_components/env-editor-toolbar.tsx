'use client'

import { Copy, Download, Eye, EyeOff, Search, Upload } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import {
    Alert,
    AlertDescription,
    AlertTitle,
} from '@n0safe-labs/ui/components/shadcn/alert'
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
import { Textarea } from '@n0safe-labs/ui/components/shadcn/textarea'

import {
    isLikelySecretKey,
    mergeEnvEntries,
    parseEnvFile,
    serializeEnvFile,
    type EnvEntry,
} from '@/app/dashboard/projects/_utils/env-file'

/**
 * The bulk half of the env editor (WEB-053): search, reveal-all, `.env` paste,
 * export and copy. The page owns the entries; this only parses and reports the
 * change it would make.
 */
export function EnvEditorToolbar({
    entries,
    query,
    onQueryChange,
    revealAll,
    onToggleRevealAll,
    onApplyImport,
}: {
    entries: readonly EnvEntry[]
    query: string
    onQueryChange: (value: string) => void
    revealAll: boolean
    onToggleRevealAll: () => void
    onApplyImport: (entries: EnvEntry[], counts: ImportCounts) => void
}) {
    const [importOpen, setImportOpen] = useState(false)
    const text = serializeEnvFile(entries)

    const exportFile = () => {
        const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
        const url = URL.createObjectURL(blob)
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = '.env'
        anchor.click()
        URL.revokeObjectURL(url)
    }

    const copyFile = () => {
        void navigator.clipboard
            .writeText(text)
            .then(() => {
                toast.success('Copied the variables as .env')
            })
            .catch(() => {
                toast.error('Could not copy — use Export instead')
            })
    }

    return (
        <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-48 flex-1">
                <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2" />
                <Input
                    value={query}
                    onChange={(e) => {
                        onQueryChange(e.target.value)
                    }}
                    placeholder="Search keys…"
                    aria-label="Search environment variable keys"
                    className="h-8 pl-7 text-xs"
                />
            </div>
            <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 gap-1 text-xs"
                onClick={onToggleRevealAll}
            >
                {revealAll ? (
                    <EyeOff className="size-3.5" />
                ) : (
                    <Eye className="size-3.5" />
                )}
                {revealAll ? 'Hide all' : 'Reveal all'}
            </Button>
            <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 gap-1 text-xs"
                onClick={() => {
                    setImportOpen(true)
                }}
            >
                <Upload className="size-3.5" />
                Import .env
            </Button>
            <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 gap-1 text-xs"
                onClick={exportFile}
                disabled={entries.length === 0}
            >
                <Download className="size-3.5" />
                Export .env
            </Button>
            <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-8 gap-1 text-xs"
                onClick={copyFile}
                disabled={entries.length === 0}
            >
                <Copy className="size-3.5" />
                Copy
            </Button>

            <ImportDialog
                open={importOpen}
                entries={entries}
                onClose={() => {
                    setImportOpen(false)
                }}
                onApply={(next, counts) => {
                    onApplyImport(next, counts)
                    setImportOpen(false)
                }}
            />
        </div>
    )
}

export interface ImportCounts {
    added: number
    changed: number
    unchanged: number
}

function ImportDialog({
    open,
    entries,
    onClose,
    onApply,
}: {
    open: boolean
    entries: readonly EnvEntry[]
    onClose: () => void
    onApply: (entries: EnvEntry[], counts: ImportCounts) => void
}) {
    const [text, setText] = useState('')
    const parsed = useMemo(() => parseEnvFile(text), [text])
    const merged = useMemo(
        () => mergeEnvEntries(entries, parsed.entries),
        [entries, parsed.entries]
    )
    const blocked = parsed.entries.length === 0 || parsed.errors.length > 0

    return (
        <Dialog
            open={open}
            onOpenChange={(isOpen) => {
                if (!isOpen) onClose()
            }}
        >
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
                <DialogHeader>
                    <DialogTitle>Import .env</DialogTitle>
                    <DialogDescription>
                        Paste the file contents. Existing keys are overwritten,
                        new keys are added; nothing is saved until you press
                        Apply and then Save.
                    </DialogDescription>
                </DialogHeader>
                <div className="space-y-3">
                    <Textarea
                        value={text}
                        onChange={(e) => {
                            setText(e.target.value)
                        }}
                        placeholder={'DATABASE_URL=postgres://…\nAPI_KEY=…'}
                        aria-label=".env file contents"
                        className="min-h-40 font-mono text-xs"
                    />
                    {parsed.errors.length > 0 ? (
                        <Alert variant="destructive">
                            <AlertTitle>
                                {parsed.errors.length} line
                                {parsed.errors.length === 1 ? '' : 's'} could
                                not be read
                            </AlertTitle>
                            <AlertDescription>
                                <p className="mb-1">
                                    Fix or remove them before applying:
                                </p>
                                <pre className="max-h-24 overflow-auto text-xs">
                                    {parsed.errors.join('\n')}
                                </pre>
                            </AlertDescription>
                        </Alert>
                    ) : null}
                    {parsed.duplicates.length > 0 ? (
                        <p className="text-xs text-amber-600 dark:text-amber-400">
                            Duplicate keys in the paste:{' '}
                            {[...new Set(parsed.duplicates)].join(', ')} — the
                            last value wins.
                        </p>
                    ) : null}
                    {parsed.entries.length > 0 && parsed.errors.length === 0 ? (
                        <div className="text-muted-foreground text-xs">
                            <p>
                                {parsed.entries.length} key
                                {parsed.entries.length === 1
                                    ? ''
                                    : 's'} parsed: {merged.added} new,{' '}
                                {merged.changed} changed, {merged.unchanged}{' '}
                                unchanged.
                            </p>
                            <ul className="mt-1 max-h-32 space-y-0.5 overflow-auto font-mono">
                                {parsed.entries.map((entry) => (
                                    <li key={entry.key}>
                                        {entry.key}
                                        {isLikelySecretKey(entry.key)
                                            ? ' = ••••••'
                                            : ''}
                                    </li>
                                ))}
                            </ul>
                        </div>
                    ) : null}
                    <p className="text-muted-foreground text-xs">
                        Multiline values are not supported: a value must stay on
                        one line.
                    </p>
                </div>
                <DialogFooter>
                    <Button variant="outline" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button
                        disabled={blocked}
                        onClick={() => {
                            onApply(merged.next, {
                                added: merged.added,
                                changed: merged.changed,
                                unchanged: merged.unchanged,
                            })
                            setText('')
                        }}
                    >
                        Apply{' '}
                        {parsed.entries.length > 0
                            ? `${String(parsed.entries.length)} key${parsed.entries.length === 1 ? '' : 's'}`
                            : ''}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
