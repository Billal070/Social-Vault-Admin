'use client';

import * as React from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { CheckCircle2, LifeBuoy, MessageSquare, Send, User } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import {
  BackendNoticeLine,
  FieldError,
  PageHeader,
  SearchInput,
  SegmentedFilter,
} from '@/components/admin/shared';
import {
  useSendTicketReplyMutation,
  useSupportTicketsQuery,
  useTicketMessagesQuery,
  useUpdateSupportTicketMutation,
} from '@/lib/queries/admin-queries';
import { ticketReplySchema, type TicketReplyFormValues } from '@/lib/schemas/admin';
import { useWorkspaceStore } from '@/lib/store/workspace-store';
import { isTerminalTicketStatus } from '@/lib/format/ticket-status';
import {
  SUPPORT_ATTACHMENT_EXTENSIONS,
  validateAttachmentBatch,
} from '@/lib/support-attachments';
import { Plus, X } from 'lucide-react';
import type { TicketPriority, TicketStatus } from '@/lib/types/admin';
import { cn } from '@/lib/utils';

const STATUS_OPTIONS: { label: string; value: TicketStatus | 'all' }[] = [
  { label: 'All', value: 'all' },
  { label: 'Open', value: 'open' },
  { label: 'In Progress', value: 'in_progress' },
  { label: 'Waiting for Buyer', value: 'awaiting_buyer' },
  { label: 'Waiting for Support', value: 'waiting_for_support' },
  { label: 'Resolved', value: 'resolved' },
  { label: 'Closed', value: 'closed' },
];

function formatAttachmentBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function AttachmentItem({
  ticketId,
  attachment,
}: {
  ticketId: string;
  attachment: NonNullable<
    import('@/lib/services/repository').TicketMessageItem['attachments']
  >[number];
}) {
  const [previewUrl, setPreviewUrl] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const isImage = attachment.mimeType.startsWith('image/');
  const isExpired = Boolean(attachment.deletedAt);

  const requestUrl = async () => {
    const response = await fetch(
      `/api/admin/support/${ticketId}/attachments/${attachment.id}`,
      { method: 'POST', cache: 'no-store' }
    );
    const json = (await response.json().catch(() => ({}))) as {
      data?: { signedUrl: string; fileName: string };
    };
    return response.ok && json.data?.signedUrl ? json.data : null;
  };

  const handleDownload = async () => {
    setLoading(true);
    const file = await requestUrl();
    setLoading(false);
    if (!file) {
      toast.error('Attachment download is unavailable.');
      return;
    }
    const link = document.createElement('a');
    link.href = file.signedUrl;
    link.download = file.fileName;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const handlePreview = async () => {
    if (previewUrl) {
      setPreviewUrl(null);
      return;
    }
    setLoading(true);
    const file = await requestUrl();
    setLoading(false);
    if (!file) {
      toast.error('Attachment preview is unavailable.');
      return;
    }
    setPreviewUrl(file.signedUrl);
  };

  return (
    <li className="rounded-md border border-border bg-card/60 px-2.5 py-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate font-mono text-[11px] text-foreground">
          {attachment.fileName}{' '}
          <span className="text-muted-foreground">
            · {formatAttachmentBytes(attachment.sizeBytes)}
          </span>
        </span>
        {isExpired ? (
          <span className="shrink-0 text-[11px] text-muted-foreground">
            Expired — Retention Period Ended
          </span>
        ) : (
        <span className="flex shrink-0 items-center gap-1">
          {isImage && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-[11px]"
              onClick={() => void handlePreview()}
              disabled={loading}
            >
              {previewUrl ? 'Hide' : 'Preview'}
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-6 px-2 text-[11px]"
            onClick={() => void handleDownload()}
            disabled={loading}
          >
            Download
          </Button>
        </span>
        )}
      </div>
      {!isExpired && previewUrl && (
        <img
          src={previewUrl}
          alt={attachment.fileName}
          className="mt-2 max-h-56 rounded-md border border-border object-contain"
        />
      )}
    </li>
  );
}

export function SupportView() {
  const [search, setSearch] = React.useState('');
  const [status, setStatus] = React.useState<TicketStatus | 'all'>('open');
  const [selectedTicketId, setSelectedTicketId] = React.useState<string | null>(null);
  const [replyFiles, setReplyFiles] = React.useState<File[]>([]);
  const [replyFileError, setReplyFileError] = React.useState<string | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const [replyRequestId, setReplyRequestId] = React.useState<string | null>(null);

  const previewSkeletons = useWorkspaceStore((state) => state.previewSkeletons);
  const { data, isPending } = useSupportTicketsQuery({ search, status });
  const isLoading = isPending || previewSkeletons;
  const isConnected = data?.meta.backendStatus === 'connected';

  const tickets = data?.items ?? [];
  const selectedTicket = tickets.find((t) => t.id === selectedTicketId) ?? tickets[0] ?? null;
  const activeTicketId = selectedTicket?.id ?? null;

  const messagesQuery = useTicketMessagesQuery(activeTicketId);
  const replyMutation = useSendTicketReplyMutation();
  const updateTicketMutation = useUpdateSupportTicketMutation();

  const replyForm = useForm<TicketReplyFormValues>({
    resolver: zodResolver(ticketReplySchema),
    defaultValues: { body: '' },
  });

  const handleReplySubmit = async (values: TicketReplyFormValues) => {
    if (!activeTicketId) {
      toast.error('Select an active support ticket before sending a reply.');
      return;
    }

    const requestId = replyRequestId ?? crypto.randomUUID();
    if (!replyRequestId) setReplyRequestId(requestId);

    const res = await replyMutation.mutateAsync({
      ticketId: activeTicketId,
      body: values.body,
      nextStatus:
        selectedTicket?.status === 'waiting_for_support' ? 'in_progress' : 'awaiting_buyer',
      files: replyFiles,
      requestId,
    });

    if (res.ok) {
      toast.success('Reply sent to buyer');
      replyForm.reset();
      setReplyFiles([]);
      setReplyFileError(null);
      setReplyRequestId(null);
    } else if (res.code === 'BACKEND_NOT_CONNECTED') {
      toast.info('Live data is unavailable', { description: res.message });
    } else {
      toast.error('Failed to send reply', { description: res.message });
    }
  };

  const handleTicketUpdate = async (patch: {
    status?: TicketStatus;
    priority?: TicketPriority;
  }) => {
    if (!activeTicketId) return;
    const res = await updateTicketMutation.mutateAsync({
      ticketId: activeTicketId,
      input: patch,
    });
    if (res.ok) {
      toast.success(
        patch.status
          ? `Ticket status updated to ${patch.status.replace('_', ' ')}`
          : `Ticket priority updated to ${patch.priority}`
      );
    } else if (res.code === 'BACKEND_NOT_CONNECTED') {
      toast.info('Live data is unavailable', { description: res.message });
    } else {
      toast.error('Failed to update ticket', { description: res.message });
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Support Tickets"
        description="Split-pane buyer support workspace for order assistance, crypto deposit follow-ups, and warranty inquiries."
      />

      <BackendNoticeLine
        connected={isConnected}
        text="Buyer conversations and linked order or wallet context."
      />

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
          ) : tickets.length > 0 ? (
            <div className="divide-y divide-border">
              {tickets.map((ticket) => {
                const active = ticket.id === activeTicketId;
                return (
                  <button
                    key={ticket.id}
                    type="button"
                    onClick={() => setSelectedTicketId(ticket.id)}
                    className={cn(
                      'w-full text-left px-4 py-3.5 transition-colors hover:bg-muted/50 cursor-pointer',
                      active && 'bg-accent/60'
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-foreground truncate">
                        {ticket.subject}
                      </span>
                      <span className="font-mono text-[10px] uppercase text-muted-foreground shrink-0">
                        {ticket.priority}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-muted-foreground truncate">
                      {ticket.buyerEmail}
                      {ticket.orderReference ? ` · ${ticket.orderReference}` : ''}
                    </p>
                  </button>
                );
              })}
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
          <div className="flex items-center justify-between border-b border-border px-4 py-3 text-xs font-medium text-muted-foreground">
            <span>Conversation Thread</span>
            {selectedTicket && !isTerminalTicketStatus(selectedTicket.status) && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-[11px]"
                disabled={updateTicketMutation.isPending}
                onClick={() => handleTicketUpdate({ status: 'resolved' })}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Mark Resolved</span>
              </Button>
            )}
          </div>

          {selectedTicket ? (
            <div className="flex-1 space-y-3 overflow-y-auto p-4 max-h-[340px]">
              {(messagesQuery.data ?? []).map((msg) => (
                <div
                  key={msg.id}
                  className={cn(
                    'rounded-lg border p-3 text-xs',
                    msg.senderRole === 'owner'
                      ? 'ml-6 border-primary/25 bg-accent/50'
                      : 'mr-6 border-border bg-muted/30'
                  )}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground mb-1">
                    <span className="font-medium text-foreground">
                      {msg.senderRole === 'owner' ? 'Owner Support' : msg.senderEmail}
                    </span>
                    <span className="font-mono">
                      {new Date(msg.createdAt).toLocaleTimeString()}
                    </span>
                  </div>
                  <p className="text-foreground whitespace-pre-wrap">{msg.body}</p>
                  {(msg.attachments ?? []).length > 0 && selectedTicket && (
                    <ul className="mt-2 space-y-1.5">
                      {(msg.attachments ?? []).map((attachment) => (
                        <AttachmentItem
                          key={attachment.id}
                          ticketId={selectedTicket.id}
                          attachment={attachment}
                        />
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center">
              <MessageSquare className="h-5 w-5 text-muted-foreground" />
              <p className="mt-3 text-sm font-medium text-foreground">
                Select a ticket to inspect messages
              </p>
              <p className="mt-1 text-xs text-muted-foreground max-w-xs">
                Owner replies are sent to buyers without exposing internal vault batches or
                inventory sourcing notes.
              </p>
            </div>
          )}

          {selectedTicket && isTerminalTicketStatus(selectedTicket.status) ? (
            <div className="border-t border-border p-3.5 text-xs text-muted-foreground">
              This conversation is read-only ({selectedTicket.status}). The Buyer must open a new
              ticket for further help.
            </div>
          ) : (
          <form
            onSubmit={replyForm.handleSubmit(handleReplySubmit)}
            className="border-t border-border p-3.5 space-y-2.5"
            noValidate
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={SUPPORT_ATTACHMENT_EXTENSIONS.map((ext) => `.${ext}`).join(',')}
              className="hidden"
              onChange={(event) => {
                const next = [...replyFiles, ...Array.from(event.target.files ?? [])];
                const error = validateAttachmentBatch(
                  next.map((file) => ({ name: file.name, size: file.size, type: file.type }))
                );
                if (error) {
                  setReplyFileError(error);
                } else {
                  setReplyFiles(next);
                  setReplyFileError(null);
                }
                event.target.value = '';
              }}
            />

            {replyFiles.length > 0 && (
              <ul className="flex flex-wrap gap-1.5">
                {replyFiles.map((file, index) => (
                  <li
                    key={`${file.name}-${index}`}
                    className="flex items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2 py-1 text-[11px]"
                  >
                    <span className="max-w-[170px] truncate font-mono">{file.name}</span>
                    <span className="text-muted-foreground">
                      {Math.max(1, Math.round(file.size / 1024))} KB
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove ${file.name}`}
                      onClick={() =>
                        setReplyFiles((current) =>
                          current.filter((_, fileIndex) => fileIndex !== index)
                        )
                      }
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {replyFileError && <p className="text-xs text-destructive">{replyFileError}</p>}

            <div className="flex items-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="Attach files"
                className="h-9 w-9 shrink-0 rounded-full"
                onClick={() => fileInputRef.current?.click()}
              >
                <Plus className="h-4 w-4" />
              </Button>
              <Textarea
                rows={2}
                placeholder="Draft a buyer-safe reply..."
                aria-label="Reply to support ticket"
                className="min-w-0 flex-1"
                {...replyForm.register('body')}
              />
            </div>
            <FieldError message={replyForm.formState.errors.body?.message} />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-muted-foreground">
                Never paste raw credentials or internal Sheet links in support replies.
              </span>
              <Button
                type="submit"
                size="sm"
                variant={selectedTicket ? 'default' : 'outline'}
                disabled={!selectedTicket || replyMutation.isPending}
                className="h-8 shrink-0"
              >
                <Send className="h-3.5 w-3.5" />
                <span>{replyMutation.isPending ? 'Sending…' : 'Send Reply'}</span>
              </Button>
            </div>
          </form>
          )}
        </div>

        {/* Right Contextual Rail */}
        <div className="lg:col-span-3">
          <div className="border-b border-border px-4 py-3 text-xs font-medium text-muted-foreground">
            Linked Buyer Context
          </div>
          <div className="p-4 space-y-4">
            <div className="flex items-center gap-2.5 text-xs text-muted-foreground">
              <User className="h-4 w-4 shrink-0" />
              <span className="truncate text-foreground">
                {selectedTicket ? selectedTicket.buyerEmail : 'No buyer selected'}
              </span>
            </div>

            <div className="space-y-3 border-t border-border pt-4 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Linked Order</span>
                <span className="font-mono text-foreground">
                  {selectedTicket?.orderReference ?? '—'}
                </span>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="ticket-status-select" className="text-xs text-muted-foreground">
                  Ticket Status
                </Label>
                {selectedTicket ? (
                  <Select
                    value={selectedTicket.status}
                    disabled={
                      updateTicketMutation.isPending ||
                      isTerminalTicketStatus(selectedTicket.status)
                    }
                    onValueChange={(val) =>
                      handleTicketUpdate({ status: val as TicketStatus })
                    }
                  >
                    <SelectTrigger
                      id="ticket-status-select"
                      aria-label="Update ticket status"
                      className="h-8 text-xs"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="open">Open</SelectItem>
                      <SelectItem value="in_progress">In Progress</SelectItem>
                      <SelectItem value="awaiting_buyer">Waiting for Buyer</SelectItem>
                      <SelectItem value="waiting_for_support">Waiting for Support</SelectItem>
                      <SelectItem value="resolved">Resolved</SelectItem>
                    </SelectContent>
                  </Select>
                ) : (
                  <p className="text-foreground">—</p>
                )}
                {selectedTicket?.status === 'resolved' && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 w-full text-[11px]"
                    disabled={updateTicketMutation.isPending}
                    onClick={() => handleTicketUpdate({ status: 'closed' })}
                  >
                    Close Ticket
                  </Button>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="ticket-priority-select" className="text-xs text-muted-foreground">
                  Priority
                </Label>
                {selectedTicket ? (
                  <Select
                    value={selectedTicket.priority}
                    disabled={updateTicketMutation.isPending}
                    onValueChange={(val) =>
                      handleTicketUpdate({ priority: val as TicketPriority })
                    }
                  >
                    <SelectTrigger
                      id="ticket-priority-select"
                      aria-label="Update ticket priority"
                      className="h-8 text-xs"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="low">Low</SelectItem>
                      <SelectItem value="normal">Normal</SelectItem>
                      <SelectItem value="high">High</SelectItem>
                      <SelectItem value="urgent">Urgent</SelectItem>
                    </SelectContent>
                  </Select>
                ) : (
                  <p className="text-foreground">—</p>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
