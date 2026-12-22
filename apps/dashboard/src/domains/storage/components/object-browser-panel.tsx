'use client'

import {
    Download,
    Folder,
    Link2,
    RefreshCw,
    Trash2,
    Upload,
} from 'lucide-react'
import { useState } from 'react'

import type {
    ServicesStorageObject,
    ServicesStorageObjectStat,
} from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    Bytes,
    Checkbox,
    CopyButton,
    DataTable,
    EmptyState,
    Field,
    InlineAlert,
    KeyValueList,
    Panel,
    ReadError,
    SkeletonCard,
    TextInput,
    Time,
    errorMessage,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { isForbiddenError } from '@/lib/errors/http-errors'

import { storageCopy } from '../copy'
import {
    useBucketObjectDelete,
    useBucketObjectDownload,
    useBucketObjects,
    useBucketObjectPresignGet,
    useBucketObjectPresignPut,
    useBucketObjectStat,
    useBucketObjectUpload,
} from '../hooks'
import {
    OBJECT_DOWNLOAD_MAX_BYTES,
    OBJECT_UPLOAD_MAX_BYTES,
    downloadDisplayBytes,
    isObjectStorageUnavailable,
    objectDeleteGuard,
    objectDisplayBytes,
    objectListQuery,
    objectMetadataRows,
    objectPresignSummary,
    objectPrefixCrumbs,
    normalizeObjectPrefix,
    uploadBodyGuard,
    validateObjectBrowserKey,
} from '../model'

const PAGE_LIMIT = 100

function readFileBase64(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => {
            const result = reader.result
            if (typeof result !== 'string') {
                reject(new Error(storageCopy.objectBrowser.uploadReadError))
                return
            }
            const comma = result.indexOf(',')
            resolve(comma >= 0 ? result.slice(comma + 1) : result)
        }
        reader.onerror = () => {
            reject(new Error(storageCopy.objectBrowser.uploadReadError))
        }
        reader.readAsDataURL(file)
    })
}

/**
 * Object browser for one bucket.
 *
 * Every action is a real runtime operation against the bucket backend: a list
 * failure is shown as a failure (never as an empty bucket), a delete needs an
 * explicit confirmation and optional ETag guard, and inline download/upload
 * enforce the runtime's byte limits.
 */
export function ObjectBrowserPanel({
    bucketId,
    bucketStatus,
}: {
    bucketId: string
    bucketStatus: string
}) {
    const copy = storageCopy.objectBrowser
    const [prefixInput, setPrefixInput] = useState('')
    const [prefix, setPrefix] = useState('')
    const [prefixError, setPrefixError] = useState<string | null>(null)
    const [continuationToken, setContinuationToken] = useState<string | null>(
        null
    )
    const [selectedKey, setSelectedKey] = useState('')
    const [uploadKey, setUploadKey] = useState('')
    const [uploadFile, setUploadFile] = useState<File | null>(null)
    const [uploadContentType, setUploadContentType] = useState('')
    const [expirySeconds, setExpirySeconds] = useState('900')
    const [deleteConfirmed, setDeleteConfirmed] = useState(false)
    const [expectedEtag, setExpectedEtag] = useState('')
    const [localError, setLocalError] = useState<string | null>(null)

    const listQuery = useBucketObjects(
        bucketId,
        objectListQuery({
            prefix,
            delimiter: '/',
            continuationToken,
            limit: PAGE_LIMIT,
        })
    )
    const statQuery = useBucketObjectStat(bucketId, selectedKey)
    const download = useBucketObjectDownload(bucketId)
    const upload = useBucketObjectUpload(bucketId)
    const presignGet = useBucketObjectPresignGet(bucketId)
    const presignPut = useBucketObjectPresignPut(bucketId)
    const remove = useBucketObjectDelete(bucketId)

    const stat = statQuery.data
    const list = listQuery.data
    const presignResult = presignGet.data ?? presignPut.data

    const openPrefix = (next: string): void => {
        const normalized = normalizeObjectPrefix(next)
        if (!normalized.ok) {
            setPrefixError(normalized.reason)
            return
        }
        setPrefixError(null)
        setPrefix(normalized.value)
        setPrefixInput(normalized.value)
        setContinuationToken(null)
        setSelectedKey('')
        setDeleteConfirmed(false)
    }

    const selectObject = (key: string, nextEtag?: string): void => {
        setSelectedKey(key)
        setDeleteConfirmed(false)
        setExpectedEtag(nextEtag ?? '')
        setLocalError(null)
    }

    const submitUpload = async (): Promise<void> => {
        const keyCheck = validateObjectBrowserKey(uploadKey)
        if (!keyCheck.ok) {
            setLocalError(keyCheck.reason)
            return
        }
        if (uploadFile === null) {
            setLocalError(copy.uploadNoFile)
            return
        }
        if (uploadFile.size > OBJECT_UPLOAD_MAX_BYTES) {
            setLocalError(copy.uploadTooLarge(String(OBJECT_UPLOAD_MAX_BYTES)))
            return
        }
        let base64 = ''
        try {
            base64 = await readFileBase64(uploadFile)
        } catch {
            setLocalError(copy.uploadReadError)
            return
        }
        const guard = uploadBodyGuard(base64)
        if (!guard.ok) {
            setLocalError(guard.reason)
            return
        }
        setLocalError(null)
        const type = uploadContentType.trim()
        upload.mutate({
            key: keyCheck.value,
            bodyBase64: guard.bodyBase64,
            ...(type === '' ? {} : { contentType: type }),
        })
    }

    const sign = (kind: 'get' | 'put'): void => {
        if (selectedKey === '') return
        const expiresSeconds = Number.parseInt(expirySeconds, 10)
        if (!Number.isInteger(expiresSeconds) || expiresSeconds < 1) {
            setLocalError(copy.presignExpiryLabel)
            return
        }
        setLocalError(null)
        if (kind === 'get') {
            presignGet.mutate({ key: selectedKey, expiresSeconds })
        } else {
            const type = uploadContentType.trim()
            presignPut.mutate({
                key: selectedKey,
                expiresSeconds,
                ...(type === '' ? {} : { contentType: type }),
            })
        }
    }

    const guard = objectDeleteGuard({
        key: selectedKey,
        confirmed: deleteConfirmed,
        expectedEtag,
    })

    const tooLargeForInline =
        stat?.sizeBytes !== null &&
        stat?.sizeBytes !== undefined &&
        stat.sizeBytes > OBJECT_DOWNLOAD_MAX_BYTES

    const columns: DataTableColumn<ServicesStorageObject>[] = [
        {
            id: 'key',
            header: copy.columns.key,
            primary: true,
            cell: (object) => (
                <button
                    type="button"
                    className="text-left font-mono text-xs hover:underline"
                    onClick={() => {
                        selectObject(object.key, object.etag ?? '')
                    }}
                >
                    {object.key}
                </button>
            ),
        },
        {
            id: 'size',
            header: copy.columns.size,
            align: 'end',
            cell: (object) => <Bytes value={object.sizeBytes} />,
        },
        {
            id: 'etag',
            header: copy.columns.etag,
            hideBelow: 'md',
            cell: (object) => (
                <span className="font-mono text-xs">
                    {object.etag ?? copy.notReported}
                </span>
            ),
        },
        {
            id: 'actions',
            header: copy.columns.actions,
            cell: (object) => (
                <div className="flex flex-wrap gap-1">
                    <Button
                        variant="quiet"
                        size="sm"
                        onClick={() => {
                            selectObject(object.key, object.etag ?? '')
                        }}
                    >
                        {copy.actions.stat}
                    </Button>
                    <Button
                        variant="quiet"
                        size="sm"
                        onClick={() => {
                            selectObject(object.key, object.etag ?? '')
                            download.mutate(object.key)
                        }}
                    >
                        {copy.actions.download}
                    </Button>
                    <Button
                        variant="quiet"
                        size="sm"
                        onClick={() => {
                            selectObject(object.key, object.etag ?? '')
                        }}
                    >
                        {copy.actions.delete}
                    </Button>
                </div>
            ),
        },
    ]

    const crumbs = objectPrefixCrumbs(prefix)
    const error = listQuery.error ?? statQuery.error

    return (
        <Panel title={copy.title} description={copy.description} padded>
            <div className="space-y-5">
                <div className="flex flex-wrap items-end gap-3">
                    <Field
                        label={copy.prefixLabel}
                        hint={copy.prefixHint}
                        error={prefixError ?? undefined}
                        className="min-w-64 flex-1"
                    >
                        <TextInput
                            value={prefixInput}
                            placeholder={copy.prefixPlaceholder}
                            onChange={(event) => {
                                setPrefixInput(event.target.value)
                                setPrefixError(null)
                            }}
                            onKeyDown={(event) => {
                                if (event.key === 'Enter') {
                                    openPrefix(prefixInput)
                                }
                            }}
                        />
                    </Field>
                    <Button
                        variant="secondary"
                        onClick={() => {
                            openPrefix(prefixInput)
                        }}
                    >
                        {copy.applyPrefix}
                    </Button>
                    <Button
                        variant="secondary"
                        loading={listQuery.isFetching}
                        onClick={() => {
                            void listQuery.refetch()
                        }}
                    >
                        <RefreshCw aria-hidden />
                        {copy.reload}
                    </Button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <Button
                        variant="quiet"
                        size="sm"
                        onClick={() => {
                            openPrefix('')
                        }}
                    >
                        {copy.root}
                    </Button>
                    {crumbs.map((crumb) => (
                        <Button
                            key={crumb.prefix}
                            variant="quiet"
                            size="sm"
                            onClick={() => {
                                openPrefix(crumb.prefix)
                            }}
                        >
                            <Folder aria-hidden />
                            {crumb.label}
                        </Button>
                    ))}
                    <Badge>{bucketStatus}</Badge>
                </div>

                {isObjectStorageUnavailable(error) ? (
                    <InlineAlert tone="warn" title={copy.unavailableTitle}>
                        {copy.unavailableBody}
                    </InlineAlert>
                ) : null}
                {isForbiddenError(error) ? (
                    <InlineAlert tone="warn" title={copy.forbiddenTitle}>
                        {copy.forbiddenBody}
                    </InlineAlert>
                ) : null}

                {listQuery.isPending ? <SkeletonCard lines={4} /> : null}

                {listQuery.isError && listQuery.data === undefined ? (
                    <InlineAlert tone="danger" title={copy.listErrorTitle}>
                        {errorMessage(listQuery.error)}
                    </InlineAlert>
                ) : null}

                {list !== undefined ? (
                    <div className="space-y-4">
                        {list.commonPrefixes.length > 0 ? (
                            <div className="space-y-2">
                                <h3 className="text-sm font-medium">
                                    {copy.folders}
                                </h3>
                                <div className="flex flex-wrap gap-2">
                                    {list.commonPrefixes.map((common) => (
                                        <Button
                                            key={common}
                                            variant="secondary"
                                            size="sm"
                                            onClick={() => {
                                                openPrefix(common)
                                            }}
                                        >
                                            <Folder aria-hidden />
                                            {common}
                                        </Button>
                                    ))}
                                </div>
                            </div>
                        ) : null}

                        <DataTable
                            caption={copy.objects}
                            rows={list.objects}
                            getRowId={(object) => object.key}
                            columns={columns}
                            pending={listQuery.isFetching}
                            empty={
                                <EmptyState
                                    icon={Folder}
                                    title={copy.empty}
                                    hint={copy.emptyHint}
                                />
                            }
                            maxHeight="none"
                        />

                        <div className="flex flex-wrap items-center gap-2">
                            {continuationToken !== null ? (
                                <Button
                                    variant="quiet"
                                    size="sm"
                                    onClick={() => {
                                        setContinuationToken(null)
                                    }}
                                >
                                    {copy.firstPage}
                                </Button>
                            ) : null}
                            {list.isTruncated ? (
                                <Button
                                    variant="secondary"
                                    size="sm"
                                    disabled={
                                        list.nextContinuationToken === null
                                    }
                                    onClick={() => {
                                        setContinuationToken(
                                            list.nextContinuationToken
                                        )
                                    }}
                                >
                                    {copy.nextPage}
                                </Button>
                            ) : null}
                        </div>
                    </div>
                ) : null}

                <div className="grid gap-4 lg:grid-cols-2">
                    <section className="space-y-3">
                        <h3 className="text-sm font-medium">
                            {copy.metadataTitle}
                        </h3>
                        <p className="text-muted-foreground text-sm">
                            {copy.metadataHint}
                        </p>
                        {selectedKey === '' ? (
                            <p className="text-muted-foreground text-sm">
                                {copy.selectHint}
                            </p>
                        ) : statQuery.isPending ? (
                            <SkeletonCard lines={3} />
                        ) : stat !== undefined ? (
                            <ObjectStatView
                                stat={stat}
                                onDownload={() => {
                                    download.mutate(stat.key)
                                }}
                                onSignGet={() => {
                                    sign('get')
                                }}
                                onSignPut={() => {
                                    sign('put')
                                }}
                                downloadPending={download.pending}
                                presignPending={
                                    presignGet.pending || presignPut.pending
                                }
                            />
                        ) : statQuery.isError ? (
                            <InlineAlert tone="danger" title={copy.readError}>
                                {errorMessage(statQuery.error)}
                            </InlineAlert>
                        ) : null}
                    </section>

                    <UploadSection
                        uploadKey={uploadKey}
                        setUploadKey={setUploadKey}
                        contentType={uploadContentType}
                        setContentType={setUploadContentType}
                        onFile={(file) => {
                            setUploadFile(file)
                            if (file !== null && uploadKey.trim() === '') {
                                setUploadKey(file.name)
                            }
                        }}
                        submitPending={upload.pending}
                        onSubmit={() => {
                            void submitUpload()
                        }}
                        error={upload.error}
                    />
                </div>

                {localError !== null ? (
                    <InlineAlert tone="danger" title={copy.readError}>
                        {localError}
                    </InlineAlert>
                ) : null}

                {download.error !== null ? (
                    <InlineAlert tone="danger" title={copy.downloadTitle}>
                        {errorMessage(download.error)}
                    </InlineAlert>
                ) : null}

                {download.data !== undefined ? (
                    <div className="space-y-2">
                        <h3 className="text-sm font-medium">
                            {copy.downloadResultTitle}
                        </h3>
                        <KeyValueList
                            items={[
                                {
                                    label: copy.columns.key,
                                    value: download.data.key,
                                    mono: true,
                                },
                                {
                                    label: copy.columns.size,
                                    value: objectDisplayBytes(
                                        downloadDisplayBytes(download.data)
                                    ),
                                },
                                {
                                    label: copy.columns.etag,
                                    value: download.data.etag ?? '',
                                    mono: true,
                                },
                            ]}
                        />
                    </div>
                ) : null}

                {upload.data !== undefined ? (
                    <InlineAlert tone="info" title={copy.uploadResultTitle}>
                        {copy.uploadDone(upload.data.key)}
                    </InlineAlert>
                ) : null}

                <section className="space-y-3">
                    <h3 className="text-sm font-medium">{copy.presignTitle}</h3>
                    <p className="text-muted-foreground text-sm">
                        {copy.presignDescription}
                    </p>
                    <InlineAlert tone="warn" title={copy.presignWarning}>
                        {copy.presignWarning}
                    </InlineAlert>
                    <div className="flex flex-wrap items-end gap-3">
                        <Field label={copy.presignExpiryLabel}>
                            <TextInput
                                value={expirySeconds}
                                onChange={(event) => {
                                    setExpirySeconds(event.target.value)
                                }}
                            />
                        </Field>
                        <Button
                            variant="secondary"
                            disabled={selectedKey === ''}
                            loading={presignGet.pending}
                            onClick={() => {
                                sign('get')
                            }}
                        >
                            <Link2 aria-hidden />
                            {copy.presignGet}
                        </Button>
                        <Button
                            variant="primary"
                            disabled={selectedKey === ''}
                            loading={presignPut.pending}
                            onClick={() => {
                                sign('put')
                            }}
                        >
                            <Upload aria-hidden />
                            {copy.presignPut}
                        </Button>
                    </div>
                    {presignGet.error !== null || presignPut.error !== null ? (
                        <InlineAlert tone="danger" title={copy.presignTitle}>
                            {errorMessage(presignGet.error ?? presignPut.error)}
                        </InlineAlert>
                    ) : null}
                    {presignResult !== undefined ? (
                        <PresignView
                            summary={objectPresignSummary(presignResult)}
                        />
                    ) : null}
                </section>

                <section className="space-y-3">
                    <h3 className="text-sm font-medium">{copy.deleteTitle}</h3>
                    <p className="text-muted-foreground text-sm">
                        {copy.deleteDescription}
                    </p>
                    <Field
                        label={copy.deleteEtagLabel}
                        hint={copy.deleteEtagHint}
                    >
                        <TextInput
                            value={expectedEtag}
                            onChange={(event) => {
                                setExpectedEtag(event.target.value)
                            }}
                            disabled={selectedKey === ''}
                        />
                    </Field>
                    <Checkbox
                        checked={deleteConfirmed}
                        onCheckedChange={setDeleteConfirmed}
                        label={copy.deleteConfirmLabel}
                        disabled={selectedKey === ''}
                    />
                    {!guard.ok && selectedKey !== '' ? (
                        <p className="text-muted-foreground text-sm">
                            {guard.reason}
                        </p>
                    ) : null}
                    <Button
                        variant="danger"
                        loading={remove.pending}
                        disabled={!guard.ok}
                        onClick={() => {
                            if (!guard.ok) return
                            remove.mutate({
                                key: guard.key,
                                ...(guard.expectedEtag === null
                                    ? {}
                                    : { expectedEtag: guard.expectedEtag }),
                            })
                        }}
                    >
                        <Trash2 aria-hidden />
                        {copy.deleteSubmit}
                    </Button>
                    {remove.error !== null ? (
                        <InlineAlert tone="danger" title={copy.deleteTitle}>
                            {errorMessage(remove.error)}
                        </InlineAlert>
                    ) : null}
                </section>
            </div>
        </Panel>
    )
}

function ObjectStatView({
    stat,
    onDownload,
    onSignGet,
    onSignPut,
    downloadPending,
    presignPending,
}: {
    stat: ServicesStorageObjectStat
    onDownload: () => void
    onSignGet: () => void
    onSignPut: () => void
    downloadPending: boolean
    presignPending: boolean
}) {
    const copy = storageCopy.objectBrowser
    const tooLarge =
        stat.sizeBytes !== null && stat.sizeBytes > OBJECT_DOWNLOAD_MAX_BYTES
    return (
        <div className="space-y-3">
            <KeyValueList
                items={objectMetadataRows(stat).map((row) => ({
                    label: row.label,
                    value: row.value,
                    mono: row.mono,
                }))}
            />
            <div className="text-muted-foreground text-sm">
                {copy.downloadTitle}: {objectDisplayBytes(stat.sizeBytes)}
            </div>
            {tooLarge ? (
                <InlineAlert tone="warn" title={copy.downloadTitle}>
                    {copy.downloadTooLarge(String(OBJECT_DOWNLOAD_MAX_BYTES))}
                </InlineAlert>
            ) : null}
            <div className="flex flex-wrap gap-2">
                <Button
                    variant="secondary"
                    size="sm"
                    loading={downloadPending}
                    disabled={tooLarge}
                    onClick={onDownload}
                >
                    <Download aria-hidden />
                    {copy.downloadSubmit}
                </Button>
                <Button
                    variant="quiet"
                    size="sm"
                    loading={presignPending}
                    onClick={onSignGet}
                >
                    <Link2 aria-hidden />
                    {copy.presignGet}
                </Button>
                <Button
                    variant="quiet"
                    size="sm"
                    loading={presignPending}
                    onClick={onSignPut}
                >
                    <Upload aria-hidden />
                    {copy.presignPut}
                </Button>
            </div>
        </div>
    )
}

function UploadSection({
    uploadKey,
    setUploadKey,
    contentType,
    setContentType,
    onFile,
    submitPending,
    onSubmit,
    error,
}: {
    uploadKey: string
    setUploadKey: (value: string) => void
    contentType: string
    setContentType: (value: string) => void
    onFile: (file: File | null) => void
    submitPending: boolean
    onSubmit: () => void
    error: unknown
}) {
    const copy = storageCopy.objectBrowser
    return (
        <section className="space-y-3">
            <h3 className="text-sm font-medium">{copy.uploadTitle}</h3>
            <p className="text-muted-foreground text-sm">
                {copy.uploadDescription}
            </p>
            <Field label={copy.uploadKeyLabel} hint={copy.uploadKeyHint}>
                <TextInput
                    value={uploadKey}
                    placeholder={copy.uploadKeyPlaceholder}
                    onChange={(event) => {
                        setUploadKey(event.target.value)
                    }}
                />
            </Field>
            <Field
                label={copy.uploadFileLabel}
                hint={copy.uploadFileHint(String(OBJECT_UPLOAD_MAX_BYTES))}
            >
                <input
                    type="file"
                    aria-label={copy.uploadFileLabel}
                    className="text-sm"
                    onChange={(event) => {
                        onFile(event.target.files?.[0] ?? null)
                    }}
                />
            </Field>
            <Field label={copy.uploadContentTypeLabel}>
                <TextInput
                    value={contentType}
                    placeholder={copy.uploadContentTypePlaceholder}
                    onChange={(event) => {
                        setContentType(event.target.value)
                    }}
                />
            </Field>
            <Button
                variant="primary"
                loading={submitPending}
                onClick={onSubmit}
            >
                <Upload aria-hidden />
                {copy.uploadSubmit}
            </Button>
            {error !== null && error !== undefined ? (
                <InlineAlert tone="danger" title={copy.uploadTitle}>
                    {errorMessage(error)}
                </InlineAlert>
            ) : null}
        </section>
    )
}

function PresignView({
    summary,
}: {
    summary: ReturnType<typeof objectPresignSummary>
}) {
    const copy = storageCopy.objectBrowser
    return (
        <div className="space-y-3">
            <KeyValueList
                items={[
                    { label: copy.methodLabel, value: summary.method },
                    {
                        label: copy.expiresLabel,
                        value: <Time value={summary.expiresAt} />,
                    },
                    ...summary.headers.map((header) => ({
                        label: header.name,
                        value: header.value,
                    })),
                ]}
            />
            <Field label={copy.presignedUrlLabel}>
                <div className="flex gap-2">
                    <TextInput
                        readOnly
                        value={summary.url}
                        className="font-mono text-xs"
                        onFocus={(event) => {
                            event.currentTarget.select()
                        }}
                    />
                    <CopyButton
                        value={summary.url}
                        label={copy.copySignedUrl}
                    />
                </div>
            </Field>
        </div>
    )
}
