# @deployer/ui/dashboard

The dashboard design system. Every screen of `apps/dashboard` is built from these primitives, so
the seven sections look and behave like one product. Read this once, then copy from the recipes.

```tsx
import {
    PageFrame,
    PageHeader,
    Button,
    DataTable /* … */,
} from '@deployer/ui/dashboard'
```

- **Shipped as source.** `package.json` maps `./dashboard` to `src/dashboard/index.ts`; there is no
  build step and no `dist`. Edits show up in `next dev` immediately. (The setup wizard in the same
  package is still consumed built; do not confuse the two.)
- **No `next/*` in the package.** Components that render navigation take a `link` prop (a
  `LinkComponent`); components that wrap one element take `asChild`. In the app pass `AppLink`
  from `@/lib/app-link`.
- **Everything is a client component** (`'use client'` where it uses hooks or Radix); pure pieces
  (`PageHeader`, `Stack`, formatters) work anywhere.
- **Tokens only.** Colours are the CSS variables from `apps/dashboard/src/app/globals.css`
  (`bg-card`, `text-muted-foreground`, `border-border`, `bg-live-soft`, `text-fault`…). No hex.
- **The root font size is 16px** (set in `globals.css`), so Tailwind's scale is true: spacing is
  on the 8px grid (`gap-2` = 8, `p-4` = 16, `h-9` = 36), `text-sm` is the 14/20 body, `text-xs`
  the 12/16 meta, `text-xl` the 20/28 section title. Body text is never below 14; 12 is for
  meta only (timestamps, counts, tooltips).
- **One radius** (`rounded-lg`, 8px), **rules not shadows**, a global 2px focus ring
  (`:focus-visible`; never `outline-none` it away), motion only to answer an action (the global
  `prefers-reduced-motion` rule stops everything else).
- **Copy:** sentence case, buttons say what they do ("Roll back to v2.13.2"), errors say what
  broke and what to try and never apologise, no emoji, no ALL-CAPS labels.

## Choosing the right piece

| You need to…                             | Use                                                             |
| ---------------------------------------- | --------------------------------------------------------------- |
| Title a page                             | `PageHeader` inside `PageFrame` (exactly one `h1` per page)     |
| Group content                            | `Panel` (bordered) or `Section` (no border)                     |
| Show a list of things                    | `DataTable` + `Pagination` (never hand-rolled `<table>`)        |
| Show facts about one thing               | `KeyValueList` in a `padded` `Panel`                            |
| Show a state                             | `StatusMark` (word + shape); counts: `CountBadge`               |
| Show an id / hash                        | `MonoId` (monospace + copy). Monospace is for machine text only |
| Show a time / size / duration            | `Time` / `Bytes` / `Duration` / `Num`                           |
| Create or edit something                 | `FormSheet` (forms live in sheets, not modals)                  |
| Confirm something destructive            | `ConfirmDialog`                                                 |
| Give information that needs a decision   | `Dialog`                                                        |
| Switch a view without changing the URL   | `SegmentedControl`                                              |
| Switch a view that has its own URL       | `SectionTabs`                                                   |
| Tell the user a read failed              | `ReadError` (whole thing) or `NotChecked` (one source)          |
| Tell the user a list is empty            | `EmptyState` (what it would hold + the next action)             |
| Tell the user an action worked or failed | `useMutationToast` (app) or `notify`                            |

## Layout

**`PageFrame({ width?: 'default' | 'narrow', className, children })`** Vertical rhythm of a page
(24px between blocks). `narrow` caps the width for form pages. The shell already provides the page
width and gutters.

**`PageHeader({ title, description?, actions?, breadcrumbs?, meta?, className })`** The page's only
`h1` (Barlow 28/32). `actions`: the primary action first. `meta`: status or id under the title.

```tsx
<PageHeader
    title="api-gateway"
    meta={<StatusMark tone="live" word="Live" />}
    breadcrumbs={
        <Breadcrumbs
            link={AppLink}
            items={[
                { label: 'Projects', href: '/projects' },
                { label: 'api-gateway' },
            ]}
        />
    }
    actions={<Button variant="primary">New release</Button>}
/>
```

**`Breadcrumbs({ items: Crumb[], link? })`** `Crumb = { label, href? }`; the last crumb is the current
page, not a link.

**`Panel({ title?, meta?, description?, actions?, footer?, padded?, as?: 'h2' | 'h3', className, children })`**
Bordered surface with an optional header. Lists and tables go in edge to edge; `padded` adds 16px for
prose, forms and key/value lists. `meta` is a quiet count or qualifier ("3 of 41").

**`Section({ title, description?, actions?, as?, className, children })`** A titled block without a
surface, for grouping inside a page or a padded panel.

**`Stack({ gap?, … })`, `Cluster({ gap?, … })`, `Grid({ cols?: 1|2|3|4, gap?, … })`** Spacing helpers.
`gap` is one of `1 2 3 4 6 8` (4–32px). `Cluster` is a wrapping row (buttons, filters); `Grid` is one
column on a phone, up to `cols` on desktop. Anything else: use Tailwind directly.

**`SplitPane({ list, detail, detailOpen, onBack?, backLabel?, emptyDetail?, listWidth?, className })`**
List left, detail right from `lg`. Below `lg` only one shows: the list, or the detail with a
"Back to list" button when `detailOpen`. Selection is yours (use a URL param).

**`SectionTabs({ items: TabItem[], current, link?, label, className })`** Route-based tabs:
`TabItem = { href, label, count?, exact? }`. The tab matching `current` (the pathname) gets
`aria-current="page"`; the most specific match wins; `exact` stops a parent tab from claiming its
children. Scrolls sideways on a phone. Helpers: `pickCurrentTab(items, current)`, `normalizePath`.

## Data

**`DataTable<Row>`** The one table. Rows and cells run through **TanStack Table v9** (core row model; sorting
and paging stay server-owned). Each table registers with TanStack Devtools under its caption in development.
Props (see `DataTableProps`):

- `columns: DataTableColumn<Row>[]`: `{ id, header, cell(row, index), align?: 'start'|'end', primary?, sortable?, width?, hideBelow?: 'sm'|'md'|'lg', className? }`. Mark exactly one `primary` column (left, bold, stays visible when the table scrolls sideways, holds the row's main link). Right-align numbers with `align: 'end'`.
- `rows`, `getRowId`, `caption` (required accessible name).
- `sort?: SortState | null`, `onSortChange?` Controlled; the table never sorts. Header click cycles ascending, descending, none.
- `loading?`, `skeletonRows?` Skeleton with the same columns and row height.
- `error?`, `notChecked?`, `empty?` Slots that REPLACE the rows. Priority: error, notChecked, loading, empty. Pass `ReadError`, `NotChecked`, `EmptyState`. `error={failed && <ReadError … />}` is fine (falsy is ignored).
- `rowActions?: (row) => ActionMenuItem[]`, `rowActionsLabel?`, `link?` The kebab menu, always the last column.
- `onRowClick?` Pointer convenience only; put a real link in the primary cell for keyboard users.
- `selection?: { selected: ReadonlySet<string>, onSelectedChange(next), rowLabel?, isSelectable? }`, `bulkActions?` Checkbox column, select-all for the page, a bulk bar replaces the toolbar while something is selected.
- `toolbar?`, `footer?`, `maxHeight?` (default `70dvh`; the table scrolls inside itself so the header sticks; `'none'` lets the page scroll), `minWidth?` (default 640; below that it scrolls sideways inside its own region, never the page).

**`Pagination({ offset, limit, total?, count?, onOffsetChange, onLimitChange?, limits?, disabled? })`**
"21–40 of 133", Previous, Next, optional rows-per-page. Without `total` pass `count` (rows on this
page). Pure helpers: `pageRange`, `rangeLabel`, `clampOffset` (pull an offset past the end back to
the last page).

**`KeyValueList({ items: KeyValueItem[], empty?, className })`** `KeyValueItem = { label, value, mono?, hidden? }`.
A `dl`; missing values show an em dash; `mono` renders a string as a `MonoId`.

**`StatusMark({ tone, word, className })`** A state as a shape and a word. `tone`: `live` (filled disc),
`motion` (half disc, orange: work in flight and nothing else), `fault` (triangle), `idle` (ring).
**`StatusBadge`** same on a tinted pill. **`DeploymentStatusMark({ status })`**,
**`HealthStatusMark({ status })`** take the raw API string through the shared word tables
(`deploymentStatus`, `healthStatus`, `DEPLOYMENT_STATUS`, `HEALTH_STATUS`, `worstTone(tones)`).

**`Badge`** neutral label ("Preview"). **`CountBadge({ count })`** neutral number; `undefined` renders nothing, never 0.

**`Time({ value, mode?: 'relative'|'absolute', className })`** "4 minutes ago" in the row, absolute UTC in the
tooltip (and the reverse for `absolute`). One shared 30 s ticker keeps all of them fresh. Invalid or missing
input shows an em dash. Pure: `formatRelative(date, now?)`.

**`Bytes({ value, decimals? })`**, **`Duration({ ms })`**, **`Num({ value })`** Formatted spans with the exact value
in the tooltip; unreadable input is an em dash, never `0`/`NaN`. Pure functions: `formatBytes` (`1.5 KiB`),
`formatDuration` (`420 ms`, `4.2 s`, `42 s`, `3m 05s`, `2h 04m`, `3d 4h`), `formatNumber`, `formatCompact`,
`formatUtc`, `toDate`, `shortId`, `lowerFirst`, `initials`, `PLACEHOLDER`.

**`CopyButton({ value, label? })`** Copies (falls back to `execCommand` on plain http), shows a check, announces "Copied".
**`MonoId({ value, short?, copy?, label?, className })`** Monospace id with a copy button; `short` shows 8 characters (or `short` characters), title and copy keep the full value.

**`CodeBlock({ code, label, lang?, wrap?, copy?, maxHeight?, className })`** A command, config or certificate; scrolls inside itself. Syntax colouring is **TanStack Highlight** (`@tanstack/highlight`), class-based and themed by the app's CSS tokens; `lang` defaults to `plaintext` so unknown payloads are never mis-coloured.

**`LogViewer({ lines: LogLine[], label, lineNumbers?, query?, maxLines?, height?, defaultFollow?, defaultWrap?, emptyLabel?, className })`**
`LogLine = { id?, text, at?, level?: 'debug'|'info'|'warn'|'error' }`. Follow-tail switch (turns itself off when you scroll up),
wrap switch, case-insensitive literal highlight for `query`, caps at `maxLines` (5,000) keeping the newest. Rows are
virtualized with **TanStack Virtual**, so a long build log keeps a flat DOM.
Helpers: `parseLogText(text)`, `detectLevel`, `splitHighlight(text, query)`.

## Input

**`Button({ variant?: 'primary'|'secondary'|'quiet'|'danger', size?: 'sm'|'md'|'lg', loading?, iconStart?, asChild?, … })`**
One primary per view. `loading` shows a spinner, disables, sets `aria-busy` (keep the label). `asChild` renders your child
as the button: `<Button asChild><AppLink href="/x">Go</AppLink></Button>` (`loading`/`iconStart` are ignored then).
`buttonVariants` is exported for non-button elements.

**`IconButton({ 'aria-label': string, variant?, size?: 'sm'|'md', tooltip?, asChild?, … })`** Icon only; the label is required by
the type and doubles as the tooltip. `<IconButton aria-label="Refresh"><RefreshCw /></IconButton>`.

**`Field({ label, hint?, error?, required?, optional?, group?, hideLabel?, className, children })`** Wires the label, hint and error to the
one control inside it (`htmlFor`, `aria-describedby`, `aria-invalid`, `required`); never pass ids. `group` is for radio groups and
segmented controls. Errors say what to do ("Enter a name").

**`TextInput({ mono?, … })`**, **`Textarea({ mono?, rows?, … })`** Native props; wired by `Field`. `mono` for machine text.
**`Select({ value, onValueChange, options: SelectOption[], placeholder?, disabled?, … })`** `SelectOption = { value (non-empty), label, description?, disabled? }`.
**`Switch({ checked, onCheckedChange, label?, description?, … })`** immediate on/off setting; without `label` pass `aria-label`.
**`Checkbox({ checked: boolean|'indeterminate', onCheckedChange, label?, description?, … })`** a form value; also row selection.
**`RadioGroup({ value, onValueChange, options: RadioOption[], … })`** all options visible; put it in `<Field group>`.
**`SegmentedControl({ value, onValueChange, options, size?, 'aria-label' })`** two to five views/filters; always one selected.
**`SearchInput({ value, onValueChange, debounceMs?, placeholder?, … })`** clear button, Escape clears; with `debounceMs` it commits after a pause (TanStack Pacer debouncer, cancelled on clear/unmount) and never snaps back while typing.
**`FileDrop({ onFiles, accept?, multiple?, label?, hint?, disabled? })`** pick or drop files; uploading is yours.

**Forms use TanStack Form.** `useFormState({ initial, rules?, validate?, spec? })` wraps `useForm` and returns `values, set, setValues, bind(key), error(key),
errors, isValid, dirty, submitting, submit(onValid), setServerErrors, reset, visible(key), required(key), note(key), payload()`.
Errors show after a field is left or after the first submit attempt; submit focuses the first invalid field.
`rules.required(msg)`, `minLength`, `maxLength`, `matches`, `email` plus the strict ones (`slug`, `domain`, `repository`,
`gitRef`, `relativePath`, `httpPath`, `port`, `imageRef`, `envKey`, `cron`) build per-field rules (`validateFields`, `hasErrors`,
`isDirty` are the pure parts).

**A form with states uses `spec`, not inline conditionals.** A service can be an application, a worker or a database, from git
or an image: which fields exist, which are required and which rules apply all depend on that. `spec: { initial, fields }` gives
each field `visible(values)`, `required(values)`, `rules`, and an optional `note`; then `form.visible('image')` renders the field
only where it exists, `form.required('port')` marks it in that state, hidden fields are **cleared** on change (so a stale
repository cannot be resubmitted after switching to an image), validation skips them, and `form.payload()` returns only the
fields that exist. `normalizeForm`, `validateSpec`, `payloadOf`, `isVisible` are the pure parts (`lib/form-spec/form-spec.ts`). Prefer one
extra typed control (engine picker, cron builder, image/reference picker) over a text input that accepts anything.
`Form` and `FormActions` give the house rhythm for a form outside a sheet.

## Overlay

**`Dialog` / `DialogTrigger` / `DialogClose` / `DialogContent({ title, description?, hideTitle?, footer?, size?: 'sm'|'md'|'lg' })`**
Controlled (`open`, `onOpenChange`). `title` is required. Not for forms.

**`ConfirmDialog({ open, onOpenChange, title, consequence, confirmLabel, onConfirm, destructive?, confirmPhrase?, pending?, children? })`**
`alertdialog`, focus starts on Cancel, the cancel button always says "Cancel". `title` names the object ("Delete project api-gateway?"),
`consequence` says what happens, `confirmLabel` is the verb. `confirmPhrase` adds type-to-confirm. `onConfirm` may be async: spinner,
closes on resolve, stays open if it throws (report the failure from the mutation).

**`Sheet` / `SheetTrigger` / `SheetClose` / `SheetContent({ title, description?, footer?, size?, side?, onSubmit? })`** panel at the
logical end edge (right in LTR, left in RTL). `side="start"` is the opposite edge; `left`/`right` still work as deprecated aliases
(`left` → `start`, `right` → `end`, via `normalizeSheetSide`).
**`FormSheet({ open, onOpenChange, title, description?, submitLabel, onSubmit, pending?, submitDisabled?, error?, size?, side?, children })`**
The form-in-a-sheet: Cancel + the submit verb, `pending` spinner, blocks closing mid-request, `error` is a form-level failure.
**`DirProvider({ dir?, locale?, children })`** + **`dirForLocale(locale)`**: syncs `<html dir>` from a resolved direction/locale
(`ar`/`he`/`fa`/`ur` → `rtl`, everything else `ltr`) without forcing one when neither prop is given. Primitives use logical utilities
(`ms-`/`me-`/`ps-`/`pe-`/`start-`/`end-`/`text-start`/`text-end`) and flip directional icons with `rtl:rotate-180`, so they mirror under `dir="rtl"`.

**`DropdownMenu`, `DropdownMenuTrigger`, `DropdownMenuContent`, `DropdownMenuItem({ tone?: 'default'|'danger' })`, `DropdownMenuCheckboxItem`,
`DropdownMenuRadioGroup`, `DropdownMenuRadioItem`, `DropdownMenuLabel`, `DropdownMenuSeparator`, `DropdownMenuGroup`** Radix menu, styled.
**`ActionMenu({ items: ActionMenuItem[], label?, link?, align?, disabled? })`** the kebab: `ActionMenuItem = { label, onSelect? | href?, icon?, tone?, disabled?, separatorBefore? }`.
Safe items first, destructive last behind `separatorBefore`; destructive items open a `ConfirmDialog`.

**`Popover` / `PopoverTrigger` / `PopoverContent` / `PopoverAnchor` / `PopoverClose`** small floating panel (filters, quick edit).
**`Tooltip({ content, children, side?, align?, delayDuration? })`** label for a focusable trigger; never the only place a fact lives.
**`CommandPalette({ open, onOpenChange, groups: CommandGroup[], placeholder?, emptyLabel?, loading? })`** the shell only (the app wires entries in
`components/shell/command-menu.tsx`). `CommandGroup = { heading, items: CommandItem[] }`, `CommandItem = { id, label, hint?, icon?, keywords?, shortcut?, onSelect }`.
**`useCommandShortcut(onTrigger)`** ⌘K / Ctrl+K.

## Feedback

**`EmptyState({ title, hint?, action?, icon?, className })`** what the list would hold and the next action.
**`ReadError({ what, onRetry? })`** "Couldn’t read {what}"; a failed read is not an empty list.
**`NotChecked({ sources: string[], onRetry?, children? })`** partial failure banner naming the sources; renders nothing for `[]`. (`listSources` is the pure sentence.)
**`Skeleton`, `SkeletonRows({ rows? })`, `SkeletonCard({ lines? })`** placeholders shaped like what loads.
**`InlineAlert({ tone?: 'info'|'warn'|'danger', title?, action?, children })`** word + icon + tint; `danger`/`warn` are announced.
**`Banner({ tone?, action?, onDismiss?, children })`** full-width strip for a page-wide condition.
**`toast`** (sonner) and **`notify`**: `notify.success(message, description?)`, `notify.failure(label, error?)` ("Couldn’t {label}" + what the API said),
`notify.info`, `notify.promise`. `failureTitle(label)` and `errorMessage(error)` are the pure parts. The `<Toaster />` is mounted in `providers.tsx`.

## Misc

**`Avatar({ name, src?, size? })`** initials (`initials(name)`); the name is the accessible label.
**`ProgressBar({ value, label, tone?, showValue? })`** determinate only (0–100, clamped). `tone` defaults to `motion` (work in flight); use `idle`/`live`/`fault` for capacity bars. Unknown progress is a status word, not a stripe.
**`Sparkline({ values, label, width?, height?, tone?, area? })`** pure SVG; `label` says what the shape means. `sparklineGeometry` is the pure part.
**`Disclosure({ title, meta?, defaultOpen?, open?, onOpenChange? })`**, **`Accordion({ items: AccordionItem[], type?, defaultValue? })`**.
**`Kbd`**, **`Shortcut({ keys })`**, **`VisuallyHidden`**, **`Spinner({ size?, label? })`** (with `label` it is announced; without it is decoration).
**`Logo({ tone?, className?, title? })`**, **`Mark({ ... })`** the brand: DEPLOYER in drawn signage capitals, and the D alone. Size with a height class (`h-6`); the width follows. `tone="auto"` follows the theme; `tone="on-ink"` for surfaces that are Ink in both themes (the rail, the sign-in panel). `title={null}` when the word is already beside it. Generated by `brand/build.py`: edit the geometry there, not in `misc/logo.tsx`.
**`cn(...)`**, **`DefaultLink`**, **`copyText`**, **`phraseMatches`** utilities.

## Recipes

App helpers used below (`useUrlState`, `param`, `useMutationToast`, `AppLink`) are documented in `apps/dashboard/src/lib/README.md`.
Procedure names (`orpc.releases…`) are illustrative: copy the real ones from your contract.

### 1. A list page: URL state + DataTable + Pagination + every state

```tsx
'use client'

import { useUrlState } from '@/lib/use-url-state'
import { param } from '@/lib/url-state'
import { AppLink } from '@/lib/app-link'
import { useReleases } from '@/domains/releases/hooks'
import {
    Bytes,
    Button,
    DataTable,
    DeploymentStatusMark,
    EmptyState,
    NotChecked,
    PageFrame,
    PageHeader,
    Pagination,
    ReadError,
    SearchInput,
    SegmentedControl,
    Time,
} from '@deployer/ui/dashboard'

const STATUSES = ['all', 'live', 'failed'] as const
const LIST = {
    q: param.string(),
    status: param.oneOf(STATUSES, 'all'),
    sort: param.sort({ id: 'createdAt', direction: 'desc' }),
    offset: param.int(0, { min: 0 }),
    limit: param.int(20, { min: 1, max: 100 }),
}

export default function ReleasesPage() {
    const { state, set, reset } = useUrlState(LIST, { resetKeys: ['offset'] }) // a filter change returns to page 1
    const query = useReleases(state) // the domain hook maps url state to the procedure input
    const data = query.data

    return (
        <PageFrame>
            <PageHeader
                title="Releases"
                actions={<Button variant="primary">New release</Button>}
            />
            <DataTable
                caption="Releases"
                rows={data?.items ?? []}
                getRowId={(r) => r.id}
                columns={[
                    {
                        id: 'name',
                        header: 'Name',
                        primary: true,
                        sortable: true,
                        cell: (r) => (
                            <AppLink
                                href={`/releases/${r.id}`}
                                className="hover:underline"
                            >
                                {r.name}
                            </AppLink>
                        ),
                    },
                    {
                        id: 'status',
                        header: 'Status',
                        cell: (r) => <DeploymentStatusMark status={r.status} />,
                    },
                    {
                        id: 'size',
                        header: 'Image size',
                        align: 'end',
                        hideBelow: 'md',
                        cell: (r) => <Bytes value={r.imageBytes} />,
                    },
                    {
                        id: 'createdAt',
                        header: 'Started',
                        align: 'end',
                        sortable: true,
                        cell: (r) => <Time value={r.createdAt} />,
                    },
                ]}
                sort={state.sort}
                onSortChange={(sort) => set({ sort })}
                toolbar={
                    <div className="flex flex-wrap items-center gap-3">
                        <SearchInput
                            className="max-w-xs"
                            aria-label="Search releases"
                            value={state.q}
                            onValueChange={(q) => set({ q })}
                            debounceMs={250}
                        />
                        <SegmentedControl
                            aria-label="Status"
                            value={state.status}
                            onValueChange={(status) =>
                                set({
                                    status: status as (typeof STATUSES)[number],
                                })
                            }
                            options={STATUSES.map((s) => ({
                                value: s,
                                label:
                                    s === 'all'
                                        ? 'All'
                                        : s === 'live'
                                          ? 'Live'
                                          : 'Failed',
                            }))}
                        />
                    </div>
                }
                loading={query.isPending}
                error={
                    query.isError && !data ? (
                        <ReadError
                            what="releases"
                            onRetry={() => void query.refetch()}
                        />
                    ) : undefined
                }
                notChecked={
                    data?.notChecked.includes('releases') ? (
                        <NotChecked
                            sources={['releases']}
                            onRetry={() => void query.refetch()}
                        />
                    ) : undefined
                }
                empty={
                    <EmptyState
                        title="No releases match"
                        hint="Change the filters, or ship a service to see its release here."
                        action={<Button onClick={reset}>Clear filters</Button>}
                    />
                }
                rowActions={(r) => [
                    { label: 'View logs', href: `/releases/${r.id}/logs` },
                    {
                        label: 'Roll back',
                        onSelect: () => askRollback(r),
                        separatorBefore: true,
                        tone: 'danger',
                    },
                ]}
                rowActionsLabel={(r) => `Actions for ${r.name}`}
                link={AppLink}
                footer={
                    <Pagination
                        offset={state.offset}
                        limit={state.limit}
                        total={data?.total}
                        disabled={query.isFetching}
                        onOffsetChange={(offset) => set({ offset })}
                        onLimitChange={(limit) => set({ limit, offset: 0 })}
                    />
                }
            />
        </PageFrame>
    )
}
```

Notes: keep previous rows on screen while refetching (`placeholderData: keepPreviousData` in the hook) and use `loading` only for the first load.
Clamp the page when the list shrinks: `clampOffset(state.offset, state.limit, data?.total)`.

### 2. A detail page with SectionTabs

```tsx
// app/(app)/projects/[id]/layout.tsx
'use client'
import { usePathname } from 'next/navigation'
import { AppLink } from '@/lib/app-link'
import {
    Breadcrumbs,
    PageFrame,
    PageHeader,
    SectionTabs,
    StatusMark,
} from '@deployer/ui/dashboard'

export default function ProjectLayout({
    children,
    params,
}: {
    children: React.ReactNode
    params: { id: string }
}) {
    const pathname = usePathname()
    const base = `/projects/${params.id}`
    return (
        <PageFrame>
            <PageHeader
                title="api-gateway"
                meta={<StatusMark tone="live" word="Live" />}
                breadcrumbs={
                    <Breadcrumbs
                        link={AppLink}
                        items={[
                            { label: 'Projects', href: '/projects' },
                            { label: 'api-gateway' },
                        ]}
                    />
                }
            />
            <SectionTabs
                label="Project"
                current={pathname}
                link={AppLink}
                items={[
                    { href: base, label: 'Overview', exact: true },
                    { href: `${base}/releases`, label: 'Releases', count: 12 },
                    { href: `${base}/logs`, label: 'Logs' },
                    { href: `${base}/config`, label: 'Config' },
                ]}
            />
            {children}
        </PageFrame>
    )
}
```

(In Next 16 `params` is a Promise in server layouts; use `useParams()` in a client layout as above, or `use(params)`.)

### 3. A form in a sheet, with validation and a mutation toast

```tsx
'use client'
import { orpc } from '@/lib/orpc'
import { useMutationToast } from '@/lib/use-mutation-toast'
import {
    errorMessage,
    Field,
    FormSheet,
    rules,
    TextInput,
    useFormState,
} from '@deployer/ui/dashboard'

export function NewProjectSheet({
    open,
    onOpenChange,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const form = useFormState({
        initial: { name: '', repo: '' },
        rules: {
            name: [
                rules.required('Enter a project name'),
                rules.matches(
                    /^[a-z0-9-]+$/,
                    'Use lowercase letters, numbers and dashes'
                ),
            ],
            repo: [rules.required('Enter the repository URL')],
        },
    })
    const create = useMutationToast({
        label: 'Create project', // the button's label; the failure toast reuses the verb
        success: 'Project created',
        mutationFn: (values: { name: string; repo: string }) =>
            client.projects.create(values),
        invalidate: [orpc.projects.key()],
        onSuccess: () => {
            form.reset()
            onOpenChange(false)
        },
    })

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) form.reset()
                onOpenChange(next)
            }}
            title="New project"
            description="A project groups the services you ship together."
            submitLabel="Create project"
            pending={create.pending}
            onSubmit={form.submit((values) => {
                create.mutate(values)
            })}
            error={create.error ? errorMessage(create.error) : undefined}
        >
            <Field
                label="Name"
                hint="Lowercase, no spaces."
                error={form.error('name')}
                required
            >
                <TextInput {...form.bind('name')} autoComplete="off" />
            </Field>
            <Field label="Repository URL" error={form.error('repo')} required>
                <TextInput {...form.bind('repo')} mono inputMode="url" />
            </Field>
        </FormSheet>
    )
}
```

Field-level server errors: `form.setServerErrors({ name: 'That name is taken' })` (cleared as the field is edited).

### 4. A destructive confirm

```tsx
const [target, setTarget] = useState<Project | null>(null)
const remove = useMutationToast({
  label: 'Delete project', success: 'Project deleted',
  mutationFn: (id: string) => client.projects.delete({ id }),
  invalidate: [orpc.projects.key()],
})

<ConfirmDialog
  open={target !== null}
  onOpenChange={(open) => { if (!open) setTarget(null) }}
  title={`Delete project ${target?.name ?? ''}?`}
  consequence="Its services and every release are removed. This cannot be undone."
  confirmLabel="Delete project"
  confirmPhrase={target?.name}
  onConfirm={() => (target ? remove.mutateAsync(target.id) : undefined)}   // awaited: closes on success, stays open on failure
  pending={remove.pending}
/>
```

Here `mutateAsync` is right: the dialog awaits it and swallows the rejection (the toast already told the user).

### 5. A live log view

```tsx
'use client'
const [q, setQ] = useState('')
const logs = useQuery({ ...orpc.services.logs.queryOptions({ input: { id } }), refetchInterval: 2_000, placeholderData: keepPreviousData })
const lines = useMemo(() => parseLogText(logs.data?.text ?? ''), [logs.data?.text])

<Panel title="Logs" meta={`${lines.length} lines`} actions={<SearchInput className="w-56" aria-label="Search logs" value={q} onValueChange={setQ} debounceMs={200} />}>
  {logs.isError && lines.length === 0
    ? <ReadError what="the logs" onRetry={() => void logs.refetch()} />
    : <LogViewer label="Service logs" lines={lines} query={q} lineNumbers className="border-0 rounded-none" />}
</Panel>
```

## TanStack integrations

The dashboard's interactive primitives are TanStack libraries, with the same public API the pages
already use:

| Concern                  | Library                    | Where                                                                            |
| ------------------------ | -------------------------- | -------------------------------------------------------------------------------- |
| Table model (rows/cells) | `@tanstack/react-table` v9 | `data/data-table.tsx`                                                            |
| Forms                    | `@tanstack/react-form`     | `input/use-form-state.ts`                                                        |
| Debouncing (search)      | `@tanstack/react-pacer`    | `input/search-input.tsx`                                                         |
| Log row windowing        | `@tanstack/react-virtual`  | `data/log-viewer.tsx`                                                            |
| Syntax highlighting      | `@tanstack/highlight`      | `data/code-block.tsx`                                                            |
| Charts                   | `@tanstack/charts`         | `apps/dashboard/src/components/charts/metric-chart.tsx`                          |
| Keyboard shortcuts       | `@tanstack/react-hotkeys`  | `apps/dashboard/src/components/shell/use-go-to-keys.ts`, `domains/tree/store.ts` |

Development builds mount one `<TanStackDevtools>` host in `apps/dashboard/src/components/devtools.tsx`
with the **Table, Form, Pacer, Hotkeys** and **Query** panels. Charts, Virtual
and Highlight have no official devtools packages, so their components publish a record to
`lib/devtools-registry/devtools-registry.ts` and the dashboard renders **Charts**, **Virtual** and **Highlight**
panels in the same shell (`devtools-custom.tsx`). The host and its plugins are absent from
production builds.

`DataTable` calls `useTanStackTableDevtools` for every instance (keyed by caption); forms register
through `useForm`; the Pacer panel observes the search debouncers; the Hotkeys panel lists the
registered `g`-sequences, `?`, and `Mod+Z`. `Sparkline` stays a plain SVG: it has no axes, no
interaction and no scale, so a chart engine would only add weight.

## Tests

Pure parts have specs next to them (`*.spec.ts`, vitest): formatters, status model, form rules, sort/selection/pagination models, log parsing,
sparkline geometry, confirm phrase, tab matching, toast wording. Components are not unit-tested here; verify them in the browser at 1440 and
375 wide, keyboard only.
