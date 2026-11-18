'use client'

import { Download, Eye, EyeOff, Search, Upload } from 'lucide-react'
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
    type EnvEntry,
} from '@/app/dashboard/projects/_utils/env-file'
import { downloadText, exportEnvRows, type EnvExport } from '@/lib/export'

/**
 * The bulk half of the env editor (WEB-053): search, reveal-all, `.env` paste and
 * export. The page owns the entries; this only parses and reports the change it
 * would make.
 *
 * Export never reaches past `visibleEntries` and never writes a secret value:
 * keys the mask policy flags render empty behind a comment, whatever the screen
 * currently reveals. A preview step shows the exact bytes before anything leaves
 * the browser.
 */
export function EnvEditorToolbar({
    entries,
    visibleEntries,
    query,
    onQueryChange,
    revealAll,
    onToggleRevealAll,
    onApplyImport,
    route,
    filename,
}: {
    entries: readonly EnvEntry[]
    /** Key-search result: the only rows an export may include. */
    visibleEntries: readonly EnvEntry[]
    query: string
    onQueryChange: (value: string) => void
    revealAll: boolean
    onToggleRevealAll: () => void
    onApplyImport: (entries: EnvEntry[], counts: ImportCounts) => void
    /** Route or surface the export came from, written into the header. */
    route: string
    /** Filename base without date or extension. */
    filename: string
}) {
    const [importOpen, setImportOpen] = useState(false)
    const [preview, setPreview] = useState<EnvExport | null>(null)

    const openPreview = () => {
        const search = query.trim()
        setPreview(
            exportEnvRows(visibleEntries, {
                isSecret: isLikelySecretKey,
                route,
                filename,
                filters: search === '' ? undefined : { search },
                notes: [
                    `${String(visibleEntries.length)} of ${String(entries.length)} variables shown`,
                ],
            })
        )
    }

    const copyPreview = () => {
        if (!preview) return
        void navigator.clipboard
            .writeText(preview.text)
            .then(() => {
                toast.success(`Copied ${preview.filename}`)
            })
            .catch(() => {
                toast.error('Could not copy — download the file instead')
            })
    }

    const downloadPreview = () => {
        if (!preview) return
        downloadText(preview.text, preview.filename)
        toast.success(
            `Exported ${String(preview.rows)} variable${preview.rows === 1 ? '' : 's'}`
        )
        setPreview(null)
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
                onClick={openPreview}
                disabled={visibleEntries.length === 0}
                title={
                    visibleEntries.length === entries.length
                        ? `${String(entries.length)} variables`
                        : `${String(visibleEntries.length)} of ${String(entries.length)} match the search`
                }
            >
                <Download className="size-3.5" />
                Export {visibleEntries.length}{' '}
                {visibleEntries.length === 1 ? 'key' : 'keys'}
            </Button>

            <Dialog
                open={preview !== null}
                onOpenChange={(isOpen) => {
                    if (!isOpen) setPreview(null)
                }}
            >
                <DialogContent className="sm:max-w-2xl">
                    <DialogHeader>
                        <DialogTitle>Export preview</DialogTitle>
                        <DialogDescription>
                            Nothing has been written yet. Review the exact file,
                            then download or copy it.
                            {preview && preview.secrets > 0
                                ? ` ${String(preview.secrets)} secret value${preview.secrets === 1 ? '' : 's'} will be written empty.`
                                : ''}
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-2">
                        <p className="text-muted-foreground font-mono text-xs break-all">
                            {preview?.filename}
                        </p>
                        <pre className="bg-muted/40 max-h-72 overflow-auto rounded-md border p-3 font-mono text-xs whitespace-pre">
                            {preview?.text}
                        </pre>
                    </div>
                    <DialogFooter>
                        <Button
                            variant="outline"
                            onClick={() => {
                                setPreview(null)
                            }}
                        >
                            Cancel
                        </Button>
                        <Button variant="ghost" onClick={copyPreview}>
                            Copy
                        </Button>
                        <Button onClick={downloadPreview}>
                            <Download className="size-4" />
                            Download
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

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
