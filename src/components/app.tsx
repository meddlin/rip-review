// Building blocks shared by every page, on top of the shadcn components in ./ui.
import type { ComponentProps, ReactNode } from 'react'
import { CircleAlert, CircleCheck, Info, Loader2, TriangleAlert, type LucideIcon } from 'lucide-react'
import { cn } from '~/lib/utils'

/** The title of a page, with an optional line under it and buttons on the right. */
export function PageHeader({ title, description, icon: Icon, actions, className }: { title: ReactNode; description?: ReactNode; icon?: LucideIcon; actions?: ReactNode; className?: string }) {
  return (
    <header className={cn('mb-6 flex flex-wrap items-start gap-x-6 gap-y-3', className)}>
      <div className="flex min-w-0 flex-1 items-start gap-3">
        {Icon && (
          <span className="mt-0.5 hidden size-10 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-foreground sm:flex">
            <Icon className="size-5" />
          </span>
        )}
        <div className="min-w-0 space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight break-words">{title}</h1>
          {description && <div className="max-w-3xl text-sm text-muted-foreground">{description}</div>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  )
}

/** A card holding one part of a page, with a heading. `step` numbers the parts of a review page. */
export function Section({
  title,
  description,
  icon: Icon,
  step,
  actions,
  children,
  className,
  bodyClassName,
  ...props
}: Omit<ComponentProps<'section'>, 'title'> & { title?: ReactNode; description?: ReactNode; icon?: LucideIcon; step?: number; actions?: ReactNode; bodyClassName?: string }) {
  return (
    <section className={cn('rounded-xl border bg-card text-card-foreground shadow-xs', className)} {...props}>
      {(title || actions) && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-5 py-3.5">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            {step !== undefined && (
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">{step}</span>
            )}
            {Icon && step === undefined && <Icon className="size-4 shrink-0 text-muted-foreground" />}
            <div className="min-w-0">
              {title && <h2 className="font-semibold leading-tight">{title}</h2>}
              {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
            </div>
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className={cn('p-5', bodyClassName)}>{children}</div>
    </section>
  )
}

/** A smaller heading inside a page, between groups of cards. */
export function SectionHeading({ children, count, className, icon: Icon }: { children: ReactNode; count?: number; className?: string; icon?: LucideIcon }) {
  return (
    <h2 className={cn('mt-8 mb-3 flex items-center gap-2 text-sm font-semibold tracking-wide text-muted-foreground uppercase first:mt-0', className)}>
      {Icon && <Icon className="size-4" />}
      {children}
      {count !== undefined && <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium tabular-nums normal-case">{count}</span>}
    </h2>
  )
}

const TONES = {
  warn: { icon: TriangleAlert, className: 'border-warning/25 bg-warning-soft text-warning' },
  bad: { icon: CircleAlert, className: 'border-destructive/25 bg-danger-soft text-destructive' },
  info: { icon: Info, className: 'border-primary/20 bg-info-soft text-accent-foreground' },
  ok: { icon: CircleCheck, className: 'border-success/25 bg-success-soft text-success' },
} as const

/** A coloured box for a warning, a problem, a hint or good news. Links and lists inside it are styled. */
export function Notice({ tone = 'warn', title, children, className, icon = true, ...props }: Omit<ComponentProps<'div'>, 'title'> & { tone?: keyof typeof TONES; title?: ReactNode; icon?: boolean }) {
  const { icon: Icon, className: toneClass } = TONES[tone]
  return (
    <div
      data-slot="notice"
      data-tone={tone}
      className={cn(
        'flex gap-3 rounded-lg border px-4 py-3 text-sm [overflow-wrap:anywhere] [&_a]:font-medium [&_a]:underline [&_a]:underline-offset-2 [&_ul]:mt-1.5 [&_ul]:list-disc [&_ul]:space-y-0.5 [&_ul]:pl-5',
        toneClass,
        className,
      )}
      {...props}
    >
      {icon && <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />}
      <div className="min-w-0 flex-1 space-y-1">
        {title && <div className="font-semibold">{title}</div>}
        <div className="text-current/90">{children}</div>
      </div>
    </div>
  )
}

/** An error message under a form or button. */
export function ErrorText({ children, className, ...props }: ComponentProps<'div'>) {
  return (
    <div className={cn('flex items-start gap-1.5 text-sm whitespace-pre-wrap text-destructive', className)} {...props}>
      <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{children}</span>
    </div>
  )
}

/** A label above its input. The label wraps the control, so it names it without an id. */
export function Field({ label, hint, children, className }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </label>
  )
}

/** A checkbox (or radio) with its text beside it. */
export function CheckField({ children, className, ...input }: Omit<ComponentProps<'input'>, 'type'> & { type?: 'checkbox' | 'radio' }) {
  return (
    <label className={cn('inline-flex cursor-pointer items-center gap-2 text-sm select-none has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60', className)}>
      <input type="checkbox" {...input} className="size-4 shrink-0 cursor-pointer rounded accent-primary" />
      <span>{children}</span>
    </label>
  )
}

/** For an empty list: an icon, a line saying so, and what to do about it. */
export function EmptyState({ icon: Icon, title, children, className }: { icon: LucideIcon; title: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed bg-card/50 px-6 py-10 text-center', className)}>
      <span className="mb-1 flex size-12 items-center justify-center rounded-full bg-accent text-accent-foreground">
        <Icon className="size-6" />
      </span>
      <div className="font-medium">{title}</div>
      {children && <div className="max-w-md text-sm text-muted-foreground">{children}</div>}
    </div>
  )
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn('size-4 animate-spin', className)} aria-hidden />
}

/** A bar that slides back and forth: something is happening, but how far along isn't known. */
export function IndeterminateBar({ className, label }: { className?: string; label: string }) {
  return (
    <div className={cn('h-1.5 overflow-hidden rounded-full bg-primary/15', className)} role="progressbar" aria-label={label}>
      <div className="h-full w-[35%] animate-slide rounded-full bg-primary" />
    </div>
  )
}

/** A row of buttons where one is chosen (aria-pressed), like tabs. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  size = 'default',
  className,
}: {
  options: readonly (readonly [T, ReactNode])[]
  value: T
  onChange: (v: T) => void
  label: string
  size?: 'sm' | 'default'
  className?: string
}) {
  return (
    <div role="group" aria-label={label} className={cn('inline-flex flex-wrap gap-1 rounded-lg bg-muted p-1', className)}>
      {options.map(([v, text]) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-md font-medium whitespace-nowrap text-muted-foreground transition-all hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-sm [&_svg]:size-4',
            size === 'sm' ? 'h-7 px-2.5 text-xs' : 'h-8 px-3 text-sm',
          )}
        >
          {text}
        </button>
      ))}
    </div>
  )
}

/** File paths and other text best read in a fixed-width font. */
export function Mono({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn('font-mono text-[0.82rem] break-all', className)}>{children}</span>
}
