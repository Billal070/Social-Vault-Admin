'use client';

import * as React from 'react';
import type { LucideIcon } from 'lucide-react';
import { Eye, Search } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { isSupabasePublicConfigured } from '@/lib/supabase/config';
import { useWorkspaceStore } from '@/lib/store/workspace-store';

export function PageHeader({
  title,
  description,
  actions,
  showSkeletonToggle = true,
}: {
  title: string;
  description: string;
  actions?: React.ReactNode;
  showSkeletonToggle?: boolean;
}) {
  const configured = isSupabasePublicConfigured();
  const previewSkeletons = useWorkspaceStore((state) => state.previewSkeletons);
  const togglePreviewSkeletons = useWorkspaceStore((state) => state.togglePreviewSkeletons);

  return (
    <div className="flex flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-end sm:justify-between">
      <div className="space-y-1 min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground text-balance">
          {title}
        </h1>
        <p className="text-sm text-muted-foreground max-w-2xl">{description}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        {showSkeletonToggle && !configured && (
          <Button
            type="button"
            variant={previewSkeletons ? 'secondary' : 'ghost'}
            size="sm"
            onClick={togglePreviewSkeletons}
            aria-pressed={previewSkeletons}
            className="h-9 text-xs"
          >
            <Eye className="h-3.5 w-3.5" />
            <span>{previewSkeletons ? 'Exit Loading Preview' : 'Preview Loading State'}</span>
          </Button>
        )}
        {actions}
      </div>
    </div>
  );
}

export interface MetricItem {
  label: string;
  value: string;
  context: string;
}

export function MetricGrid({
  items,
  isLoading,
}: {
  items: MetricItem[];
  isLoading?: boolean;
}) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {items.map((item) => (
        <div
          key={item.label}
          className="rounded-xl border border-border bg-card p-5 transition-colors"
        >
          <p className="text-xs font-medium text-muted-foreground">{item.label}</p>
          {isLoading ? (
            <div className="mt-3 space-y-2">
              <Skeleton className="h-7 w-24" />
              <Skeleton className="h-3.5 w-36" />
            </div>
          ) : (
            <>
              <p className="mt-2 font-mono text-2xl font-semibold tracking-tight text-foreground tabular-nums">
                {item.value}
              </p>
              <p className="mt-1.5 text-xs text-muted-foreground">{item.context}</p>
            </>
          )}
        </div>
      ))}
    </div>
  );
}

export interface SegmentedOption<T extends string> {
  label: string;
  value: T;
}

export function SegmentedFilter<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
}: {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-muted p-1"
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            aria-pressed={active}
            className={cn(
              'h-7 rounded-md px-3 text-xs font-medium whitespace-nowrap shrink-0 transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              active
                ? 'bg-card text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function SearchInput({
  value,
  onChange,
  placeholder,
  ariaLabel,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  ariaLabel: string;
  className?: string;
}) {
  return (
    <div className={cn('relative w-full sm:max-w-xs', className)}>
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className="pl-9"
      />
    </div>
  );
}

export interface DataColumn {
  key: string;
  label: string;
  align?: 'left' | 'right';
}

export function DataTablePanel({
  columns,
  isLoading,
  isEmpty,
  emptyIcon: EmptyIcon,
  emptyTitle,
  emptyDescription,
  emptyAction,
  skeletonRows = 5,
  children,
}: {
  columns: DataColumn[];
  isLoading: boolean;
  isEmpty: boolean;
  emptyIcon: LucideIcon;
  emptyTitle: string;
  emptyDescription: string;
  emptyAction?: React.ReactNode;
  skeletonRows?: number;
  children?: React.ReactNode;
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            {columns.map((column) => (
              <TableHead
                key={column.key}
                className={column.align === 'right' ? 'text-right' : 'text-left'}
              >
                {column.label}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {isLoading ? (
            Array.from({ length: skeletonRows }).map((_, rowIndex) => (
              <TableRow key={`skeleton-${rowIndex}`} className="hover:bg-transparent">
                {columns.map((column, colIndex) => (
                  <TableCell
                    key={`${column.key}-${rowIndex}`}
                    className={column.align === 'right' ? 'text-right' : 'text-left'}
                  >
                    <Skeleton
                      className={cn(
                        'h-4',
                        colIndex === 0 ? 'w-36' : 'w-20',
                        column.align === 'right' && 'ml-auto'
                      )}
                    />
                  </TableCell>
                ))}
              </TableRow>
            ))
          ) : isEmpty ? (
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={columns.length} className="h-auto p-0">
                <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-border bg-muted/60 text-muted-foreground">
                    <EmptyIcon className="h-5 w-5" />
                  </div>
                  <h2 className="mt-4 text-sm font-semibold text-foreground">
                    {emptyTitle}
                  </h2>
                  <p className="mt-1.5 max-w-md text-xs leading-relaxed text-muted-foreground">
                    {emptyDescription}
                  </p>
                  {emptyAction && <div className="mt-5">{emptyAction}</div>}
                </div>
              </TableCell>
            </TableRow>
          ) : (
            children
          )}
        </TableBody>
      </Table>
    </div>
  );
}

export function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p role="alert" className="text-xs text-destructive mt-1">
      {message}
    </p>
  );
}

export function BackendNoticeLine({
  text,
  connected = false,
}: {
  text: string;
  connected?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/45 px-4 py-2.5 text-xs text-muted-foreground">
      <span>{text}</span>
      <span className="font-mono text-[11px] text-foreground/80">
        {connected ? 'Supabase backend: connected' : 'Supabase backend: not connected'}
      </span>
    </div>
  );
}
