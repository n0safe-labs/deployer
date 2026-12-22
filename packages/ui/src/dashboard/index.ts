/**
 * @deployer/ui/dashboard — the dashboard design system.
 *
 * Shipped as TypeScript SOURCE (see the `./dashboard` entry in package.json `exports`): no build
 * step, edits show up in `next dev` at once. It never imports `next/*`; the app passes its own
 * link component (`link={AppLink}`) or uses `asChild`.
 *
 * Read ./README.md for every export, props and recipes.
 */

// lib
export { cn } from './lib/cn'
export { DefaultLink } from './lib/default-link'
export { copyText } from './lib/clipboard'
export {
    chartDevtools,
    DevtoolsRegistry,
    highlightDevtools,
    virtualDevtools,
    type DevtoolsField,
    type DevtoolsRecord,
} from './lib/devtools-registry/devtools-registry'
export { phraseMatches } from './lib/confirm/confirm'
export {
    formatBytes,
    formatCompact,
    formatDuration,
    formatNumber,
    formatUtc,
    initials,
    lowerFirst,
    PLACEHOLDER,
    shortId,
    toDate,
} from './lib/format/format'
export {
    hasErrors,
    isDirty,
    rules,
    validateFields,
    type FormErrors,
    type Rule,
    type Rules,
} from './lib/form-model/form-model'
export {
    isRequired,
    isVisible,
    normalizeForm,
    payloadOf,
    validateSpec,
    visibleKeys,
    type FormField,
    type FormSpec,
} from './lib/form-spec/form-spec'
export {
    DEPLOYMENT_STATUS,
    deploymentStatus,
    HEALTH_STATUS,
    healthStatus,
    worstTone,
    type StatusModel,
} from './lib/status/status'
export type { AlertTone, LinkComponent, Tone } from './lib/types'

// layout
export { Breadcrumbs, type Crumb } from './layout/breadcrumbs'
export { DirProvider } from './layout/dir-provider'
export {
    dirForLocale,
    RTL_BASE_LANGUAGES,
    type TextDirection,
} from './layout/direction'
export { PageFrame, PageHeader } from './layout/page-frame'
export { Panel, Section } from './layout/panel'
export { SectionTabs } from './layout/section-tabs'
export {
    normalizePath,
    pickCurrentTab,
    type TabItem,
} from './layout/section-tabs-model'
export { SplitPane } from './layout/split-pane'
export { Cluster, Grid, Stack, type Gap } from './layout/stack'

// data
export { Badge, CountBadge } from './data/badge'
export { CodeBlock } from './data/code-block'
export { CopyButton } from './data/copy-button'
export {
    DataTable,
    type DataTableColumn,
    type DataTableProps,
    type DataTableSelection,
} from './data/data-table'
export {
    ariaSort,
    nextSort,
    parseSort,
    selectionState,
    serializeSort,
    toggleAll,
    toggleId,
    type SelectionState,
    type SortDirection,
    type SortState,
} from './data/data-table-model/data-table-model'
export { KeyValueList, type KeyValueItem } from './data/key-value-list'
export {
    detectLevel,
    parseLogText,
    splitHighlight,
    type LogLevel,
    type LogLine,
} from './data/log-model/log-model'
export { LogViewer } from './data/log-viewer'
export { MonoId } from './data/mono-id'
export { Pagination } from './data/pagination'
export {
    clampOffset,
    pageRange,
    rangeLabel,
    type PageRange,
} from './data/pagination-model/pagination-model'
export { Bytes, Duration, Num } from './data/quantities'
export {
    DeploymentStatusMark,
    HealthStatusMark,
    StatusBadge,
    StatusMark,
} from './data/status-mark'
export { formatRelative, Time } from './data/time/time'

// input
export { Button, buttonVariants, type ButtonProps } from './input/button'
export { Checkbox } from './input/checkbox'
export { Field } from './input/field'
export { useFieldControl } from './input/field-context'
export { FileDrop } from './input/file-drop'
export { Form, FormActions } from './input/form'
export { IconButton, type IconButtonProps } from './input/icon-button'
export { RadioGroup, type RadioOption } from './input/radio-group'
export { SearchInput } from './input/search-input'
export {
    SegmentedControl,
    type SegmentedOption,
} from './input/segmented-control'
export { Select, type SelectOption } from './input/select'
export { Switch } from './input/switch'
export { Textarea, TextInput } from './input/text-input'
export {
    useFormState,
    type FormState,
    type UseFormStateOptions,
} from './input/use-form-state'

// overlay
export {
    CommandPalette,
    useCommandShortcut,
    type CommandGroup,
    type CommandItem,
} from './overlay/command-palette'
export { ConfirmDialog } from './overlay/confirm-dialog'
export {
    Dialog,
    DialogClose,
    DialogContent,
    DialogTrigger,
    type DialogSize,
} from './overlay/dialog'
export {
    ActionMenu,
    DropdownMenu,
    DropdownMenuCheckboxItem,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
    type ActionMenuItem,
} from './overlay/dropdown-menu'
export {
    Popover,
    PopoverAnchor,
    PopoverClose,
    PopoverContent,
    PopoverTrigger,
} from './overlay/popover'
export {
    FormSheet,
    normalizeSheetSide,
    SHEET_SIDE_CLASS,
    Sheet,
    SheetClose,
    SheetContent,
    SheetTrigger,
    type SheetSide,
    type SheetSize,
} from './overlay/sheet'
export { Tooltip } from './overlay/tooltip'

// feedback
export { Banner } from './feedback/banner'
export {
    DeferredLoading,
    PendingRegion,
    StaleMarker,
    useDeferredBusy,
    type DeferredShape,
} from './feedback/deferred'
export {
    DEFERRED_BUSY_MS,
    shouldPaintDeferred,
    staleSinceLabel,
    type StaleMoment,
} from './feedback/deferred-model/deferred-model'
export { EmptyState } from './feedback/empty-state'
export { InlineAlert } from './feedback/inline-alert'
export { listSources, NotChecked } from './feedback/not-checked/not-checked'
export { ReadError } from './feedback/read-error'
export { Missing } from './feedback/missing'
export { Skeleton, SkeletonCard, SkeletonRows } from './feedback/skeleton'
export {
    errorMessage,
    failureTitle,
    notify,
    toast,
} from './feedback/toast/toast'

// misc
export { Avatar } from './misc/avatar'
export { Accordion, Disclosure, type AccordionItem } from './misc/disclosure'
export { Kbd, Shortcut } from './misc/kbd'
export { Logo, Mark, type LogoTone } from './misc/logo'
export { clampPercent, ProgressBar } from './misc/progress-bar'
export { Sparkline } from './misc/sparkline'
export { sparklineGeometry } from './misc/sparkline-model'
export { Spinner } from './misc/spinner'
export { VisuallyHidden } from './misc/visually-hidden'
