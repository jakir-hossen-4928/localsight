import * as Dialog from "@radix-ui/react-dialog";
import { AnimatePresence, motion } from "framer-motion";
import { X } from "lucide-react";
import {
  forwardRef,
  type ButtonHTMLAttributes,
  type ComponentPropsWithRef,
  type ReactNode,
} from "react";
import { cn } from "@/lib/utils";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "icon";
};

export function Button({
  className,
  variant = "secondary",
  size = "md",
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        "inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-lg text-sm font-medium transition-all duration-150 outline-hidden focus-visible:ring-3 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-45",
        variant === "primary" &&
          "bg-primary text-primary-foreground shadow-xs hover:bg-primary-hover active:scale-[0.98]",
        variant === "secondary" &&
          "border border-border bg-card text-foreground shadow-xs hover:border-border-strong hover:bg-secondary",
        variant === "ghost" && "text-muted-foreground hover:bg-secondary hover:text-foreground",
        variant === "danger" &&
          "border border-critical/20 bg-critical-soft text-critical hover:bg-critical/10",
        size === "sm" && "h-8 px-3 text-xs",
        size === "md" && "h-9 px-3.5",
        size === "icon" && "size-9 p-0",
        className,
      )}
      {...props}
    />
  );
}

export function Panel({ className, ...props }: ComponentPropsWithRef<"div">) {
  return (
    <div
      className={cn("rounded-xl border border-border bg-card shadow-panel", className)}
      {...props}
    />
  );
}

export function PanelHeader({
  title,
  description,
  action,
  className,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex min-h-14 items-center justify-between gap-3 border-b border-border px-4 py-3",
        className,
      )}
    >
      <div className="min-w-0">
        <h2 className="truncate text-sm font-semibold tracking-[-0.01em] text-foreground">
          {title}
        </h2>
        {description ? (
          <p className="mt-0.5 truncate text-xs text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {action}
    </div>
  );
}

export function Badge({
  children,
  tone = "neutral",
  className,
}: {
  children: ReactNode;
  tone?: "neutral" | "success" | "info" | "warning" | "critical";
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-[10px] font-medium tracking-[0.04em] uppercase",
        tone === "neutral" && "border-border bg-secondary text-muted-foreground",
        tone === "success" && "border-success/20 bg-success-soft text-success",
        tone === "info" && "border-info/20 bg-info-soft text-info",
        tone === "warning" && "border-warning/20 bg-warning-soft text-warning",
        tone === "critical" && "border-critical/20 bg-critical-soft text-critical",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function StatusDot({
  state = "offline",
  pulse = false,
}: {
  state?: "online" | "offline" | "busy" | "warning";
  pulse?: boolean;
}) {
  return (
    <span
      className={cn(
        "relative inline-block size-2 shrink-0 rounded-full",
        state === "online" && "bg-success",
        state === "offline" && "bg-muted-foreground/45",
        state === "busy" && "bg-info",
        state === "warning" && "bg-warning",
        pulse && "status-pulse",
      )}
    />
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  compact = false,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center px-6 text-center",
        compact ? "py-8" : "min-h-56 py-12",
      )}
    >
      <div className="mb-3 flex size-10 items-center justify-center rounded-xl border border-border bg-secondary text-muted-foreground">
        {icon}
      </div>
      <h3 className="text-sm font-medium text-foreground">{title}</h3>
      <p className="mt-1.5 max-w-xs text-xs leading-5 text-muted-foreground">{description}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function Switch({
  checked,
  onCheckedChange,
  disabled,
  label,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        "relative h-5 w-9 shrink-0 cursor-pointer rounded-full border transition-colors duration-200 outline-hidden focus-visible:ring-3 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-45",
        checked ? "border-primary bg-primary" : "border-border-strong bg-muted",
      )}
    >
      <span
        className={cn(
          "absolute top-0.5 size-3.5 rounded-full bg-card shadow-xs transition-transform duration-200",
          checked ? "translate-x-4" : "translate-x-0.5",
        )}
      />
    </button>
  );
}

export function Modal({
  open,
  onOpenChange,
  title,
  description,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <AnimatePresence>
        {open ? (
          <Dialog.Portal forceMount>
            <Dialog.Overlay asChild>
              <motion.div
                className="fixed inset-0 z-50 bg-overlay backdrop-blur-[2px]"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
              />
            </Dialog.Overlay>
            <Dialog.Content asChild>
              <motion.div
                className="fixed top-1/2 left-1/2 z-50 max-h-[88vh] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border border-border bg-card shadow-modal outline-hidden"
                initial={{ opacity: 0, scale: 0.97, y: 8 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.98, y: 4 }}
                transition={{ duration: 0.2 }}
              >
                <div className="flex items-start justify-between border-b border-border px-5 py-4">
                  <div>
                    <Dialog.Title className="text-base font-semibold text-foreground">
                      {title}
                    </Dialog.Title>
                    {description ? (
                      <Dialog.Description className="mt-1 text-xs leading-5 text-muted-foreground">
                        {description}
                      </Dialog.Description>
                    ) : null}
                  </div>
                  <Dialog.Close asChild>
                    <Button size="icon" variant="ghost" aria-label="Close dialog">
                      <X className="size-4" />
                    </Button>
                  </Dialog.Close>
                </div>
                {children}
              </motion.div>
            </Dialog.Content>
          </Dialog.Portal>
        ) : null}
      </AnimatePresence>
    </Dialog.Root>
  );
}

export function Meter({
  value,
  tone = "info",
}: {
  value: number | null;
  tone?: "info" | "success" | "warning";
}) {
  return (
    <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
      <motion.div
        className={cn(
          "h-full rounded-full",
          tone === "info" && "bg-info",
          tone === "success" && "bg-success",
          tone === "warning" && "bg-warning",
        )}
        initial={false}
        animate={{ width: value === null ? "0%" : `${Math.max(0, Math.min(100, value))}%` }}
        transition={{ duration: 0.3 }}
      />
    </div>
  );
}
