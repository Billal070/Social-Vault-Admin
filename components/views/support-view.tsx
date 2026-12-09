'use client';

import * as React from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { LifeBuoy, MessageSquare, Send, User } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import {
  BackendNoticeLine,
  FieldError,
  PageHeader,
  SearchInput,
  SegmentedFilter,
} from '@/components/admin/shared';
import { useSupportTicketsQuery } from '@/lib/queries/admin-queries';
import {
  ticketReplySchema,
  type TicketReplyFormValues,
} from '@/lib/schemas/admin';
import { useWorkspaceStore } from '@/lib/store/workspace-store';
import type { TicketStatus } from '@/lib/types/admin';

const STATUS_OPTIONS: { label: string; value: TicketStatus | 'all' }[] = [
  { label: 'All', value: 'all' },
  { label: 'Open', value: 'open' },
  { label: 'Awaiting Buyer', value: 'awaiting_buyer' },
  { label: 'Resolved', value: 'resolved' },
];

export function SupportView() {
  const [search, setSearch] = React.useState('');
  const [status, setStatus] = React.useState<TicketStatus | 'all'>('open');

  const previewSkeletons = useWorkspaceStore((state) => state.previewSkeletons);
  const { data, isPending } = useSupportTicketsQuery({ search, status });
  const isLoading = isPending || previewSkeletons;

  const replyForm = useForm<TicketReplyFormValues>({
    resolver: zodResolver(ticketReplySchema),
    defaultValues: { body: '' },
  });

  const handleReplySubmit = () => {
    toast.info('Reply schema validated', {
      description:
        'Select an active buyer ticket once Supabase PostgreSQL messaging is connected.',
    });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Support Tickets"
        description="Split-pane buyer support workspace for order assistance, crypto deposit follow-ups, and warranty inquiries."
      />

      <BackendNoticeLine text="Buyer conversations and linked order/wallet context load once Supabase PostgreSQL messaging tables are connected." />

      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Search ticket subject, buyer email, or order ref..."
          ariaLabel="Search support tickets"
        />
        <SegmentedFilter
          ariaLabel="Filter support tickets by status"
          options={STATUS_OPTIONS}
          value={status}
          onChange={setStatus}
        />
      </div>

      <div className="grid grid-cols-1 overflow-hidden rounded-xl border border-border bg-card lg:grid-cols-12 min-h-[460px]">
        {/* Left Ticket Queue */}
        <div className="border-b border-border lg:col-span-4 lg:border-b-0 lg:border-r">
          <div className="border-b border-border px-4 py-3 text-xs font-medium text-muted-foreground">
            Ticket Queue · {data?.totalCount ?? 0} conversations
          </div>

          {isLoading ? (
            <div className="divide-y divide-border">
              {Array.from({ length: 4 }).map((_, index) => (
                <div key={`ticket-sk-${index}`} className="space-y-2 p-4">
                  <Skeleton className="h-4 w-44" />
                  <Skeleton className="h-3 w-32" />
                </div>
              ))}
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-border bg-muted/60 text-muted-foreground">
                <LifeBuoy className="h-4 w-4" />
              </div>
              <p className="mt-3 text-sm font-medium text-foreground">
                No tickets in this queue
              </p>
              <p className="mt-1 text-xs text-muted-foreground max-w-xs">
                Incoming buyer support requests will list here with priority and order links.
              </p>
            </div>
          )}
        </div>

        {/* Center Conversation Thread */}
        <div className="flex flex-col justify-between border-b border-border lg:col-span-5 lg:border-b-0 lg:border-r">
          <div className="border-b border-border px-4 py-3 text-xs font-medium text-muted-foreground">
            Conversation Thread
          </div>

          <div className="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center">
            <MessageSquare className="h-5 w-5 text-muted-foreground" />
            <p className="mt-3 text-sm font-medium text-foreground">
              Select a ticket to inspect messages
            </p>
            <p className="mt-1 text-xs text-muted-foreground max-w-xs">
              Owner replies are sent to buyers without exposing internal vault batches or inventory sourcing notes.
            </p>
          </div>

          <form
            onSubmit={replyForm.handleSubmit(handleReplySubmit)}
            className="border-t border-border p-3.5 space-y-2.5"
            noValidate
          >
            <Textarea
              rows={2}
              placeholder="Draft a buyer-safe reply (requires an active ticket once connected)..."
              aria-label="Reply to support ticket"
              {...replyForm.register('body')}
            />
            <FieldError message={replyForm.formState.errors.body?.message} />
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-muted-foreground">
                Never paste raw credentials or internal Sheet links in support replies.
              </span>
              <Button type="submit" size="sm" variant="outline" className="h-8">
                <Send className="h-3.5 w-3.5" />
                <span>Validate Reply</span>
              </Button>
            </div>
          </form>
        </div>

        {/* Right Contextual Rail */}
        <div className="lg:col-span-3">
          <div className="border-b border-border px-4 py-3 text-xs font-medium text-muted-foreground">
            Linked Buyer Context
          </div>
          <div className="p-4 space-y-4">
            <div className="flex items-center gap-2.5 text-xs text-muted-foreground">
              <User className="h-4 w-4 shrink-0" />
              <span>No buyer selected</span>
            </div>
            <div className="space-y-2.5 border-t border-border pt-4 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">USD Wallet Balance</span>
                <span className="font-mono tabular-nums text-foreground">—</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Linked Order</span>
                <span className="font-mono text-foreground">—</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Account Standing</span>
                <span className="text-foreground">—</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
