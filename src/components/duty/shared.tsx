import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { ChevronDown, type LucideIcon } from 'lucide-react';
import type { PoolTier } from '@/lib/duty/pools';

export function RankBadge({ senior }: { senior: boolean }) {
  return senior
    ? <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-300 border-transparent hover:bg-amber-500/15">Senior</Badge>
    : <Badge variant="secondary">Junior</Badge>;
}

const TIER_TEXT: Record<PoolTier, string> = { subject: 'Teaches it', practical: 'Other practical', other: 'Not teaching' };

export function TierBadge({ tier }: { tier: PoolTier }) {
  return (
    <Badge variant="outline" className={tier !== 'subject' ? 'border-amber-500/60 text-amber-700 dark:text-amber-300' : ''}>
      {TIER_TEXT[tier]}
    </Badge>
  );
}

export function Stat({ label, value, tone }: { label: string; value: string | number; tone?: 'warn' | 'ok' }) {
  return (
    <div className="rounded-lg border p-3">
      <div className={`text-2xl font-semibold ${tone === 'warn' ? 'text-destructive' : tone === 'ok' ? 'text-emerald-600 dark:text-emerald-400' : ''}`}>{value}</div>
      <div className="text-xs text-muted-foreground">{label}</div>
    </div>
  );
}

/**
 * A card that folds to its title and a one-line summary. For settings that
 * are filled in once and then only checked, so they do not crowd the page.
 */
export function Section({ title, summary, icon: Icon, defaultOpen = false, children }: {
  title: string;
  summary?: React.ReactNode;
  icon?: LucideIcon;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Card>
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger className="flex w-full items-center justify-between gap-4 rounded-lg p-4 text-left hover:bg-muted/40 sm:px-6">
          <div className="min-w-0">
            <div className="flex items-center gap-2 font-semibold">
              {Icon && <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />}
              {title}
            </div>
            {summary && <div className="mt-0.5 truncate text-sm text-muted-foreground">{summary}</div>}
          </div>
          <span className="flex shrink-0 items-center gap-1 text-sm text-muted-foreground">
            {open ? 'Close' : 'Edit'}
            <ChevronDown className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} />
          </span>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <CardContent className="border-t pt-5">{children}</CardContent>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  );
}
