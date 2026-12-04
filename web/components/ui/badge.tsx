import { cva, type VariantProps } from "class-variance-authority";
import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export const badgeVariants = cva("inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 font-mono text-[12px] leading-4 whitespace-nowrap", {
  variants: {
    tone: {
      neutral: "bg-subtle text-muted-foreground",
      pass: "bg-pass-soft text-pass",
      fail: "bg-fail-soft text-fail",
      hint: "bg-hint-soft text-hint",
      ask: "bg-ask-soft text-ask",
      outline: "border border-border-strong text-muted-foreground",
    },
  },
  defaultVariants: { tone: "neutral" },
});

export function Badge({ className, tone, ...props }: HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}
