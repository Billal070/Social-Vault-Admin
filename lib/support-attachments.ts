/**
 * Support-ticket attachment policy and content sniffing.
 *
 * The browser MIME type is never trusted: the extension is checked, then the
 * actual bytes are inspected. Limits are constants so the Owner can adjust
 * them in one place.
 */

export const SUPPORT_ATTACHMENT_LIMITS = {
  maxBytesPerFile: 10 * 1024 * 1024,
  maxFilesPerMessage: 5,
  maxFilesForNewTicket: 5,
} as const;

export const SUPPORT_ATTACHMENT_EXTENSIONS = [
  'png',
  'jpg',
  'jpeg',
  'webp',
  'pdf',
  'txt',
  'docx',
  'xlsx',
  'xls',
  'csv',
] as const;

export const SUPPORT_ATTACHMENT_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
] as const;

export type SupportAttachmentMime = (typeof SUPPORT_ATTACHMENT_MIME_TYPES)[number];

export interface AttachmentCandidate {
  name: string;
  size: number;
  type?: string;
}

const BLOCKED_EXTENSIONS = new Set([
  'exe',
  'com',
  'bat',
  'cmd',
  'msi',
  'scr',
  'dll',
  'jar',
  'js',
  'mjs',
  'cjs',
  'ts',
  'tsx',
  'html',
  'htm',
  'xhtml',
  'svg',
  'xml',
  'php',
  'sh',
  'ps1',
  'py',
  'rb',
  'docm',
  'xlsm',
  'pptm',
]);

export function getAttachmentExtension(name: string): string {
  const trimmed = name.trim().toLowerCase();
  const dot = trimmed.lastIndexOf('.');
  return dot >= 0 ? trimmed.slice(dot + 1) : '';
}

export function sanitizeAttachmentFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? 'file';
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[^A-Za-z0-9._ -]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '');
  return (cleaned || 'file').slice(0, 200);
}

export function validateAttachmentCandidate(file: AttachmentCandidate): string | null {
  const extension = getAttachmentExtension(file.name);
  if (!extension) return 'Files must have a supported extension.';
  if (BLOCKED_EXTENSIONS.has(extension)) {
    return 'Executable, script, HTML, SVG and macro-enabled files are not allowed.';
  }
  if (!(SUPPORT_ATTACHMENT_EXTENSIONS as readonly string[]).includes(extension)) {
    return `Unsupported file type ".${extension}".`;
  }
  if (!Number.isFinite(file.size) || file.size <= 0) return 'The file is empty.';
  if (file.size > SUPPORT_ATTACHMENT_LIMITS.maxBytesPerFile) {
    return 'Each file must be 10 MB or smaller.';
  }
  return null;
}

export function validateAttachmentBatch(files: AttachmentCandidate[]): string | null {
  if (files.length > SUPPORT_ATTACHMENT_LIMITS.maxFilesPerMessage) {
    return `Attach at most ${SUPPORT_ATTACHMENT_LIMITS.maxFilesPerMessage} files.`;
  }
  for (const file of files) {
    const error = validateAttachmentCandidate(file);
    if (error) return `${file.name}: ${error}`;
  }
  return null;
}

function startsWith(bytes: Uint8Array, signature: number[]): boolean {
  return signature.every((value, index) => bytes[index] === value);
}

function ascii(bytes: Uint8Array, start: number, length: number): string {
  return String.fromCharCode(...bytes.slice(start, start + length));
}

function looksLikeActiveContent(text: string): boolean {
  const head = text.slice(0, 2048).trim().toLowerCase();
  return (
    head.startsWith('<!doctype html') ||
    head.startsWith('<html') ||
    head.startsWith('<?xml') ||
    head.startsWith('<svg') ||
    head.startsWith('#!') ||
    text.toLowerCase().includes('<script')
  );
}

function isMostlyText(bytes: Uint8Array): boolean {
  if (bytes.some((byte) => byte === 0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

/**
 * Returns the actual MIME type from the bytes, or a safe error. The extension
 * must agree with the detected content.
 */
export function detectSupportedMime(
  bytes: Uint8Array,
  fileName: string
): { mime: SupportAttachmentMime } | { error: string } {
  const extension = getAttachmentExtension(fileName);
  const text = isMostlyText(bytes) ? new TextDecoder('utf-8').decode(bytes) : '';

  // Reject executable / active content regardless of the claimed extension.
  if (startsWith(bytes, [0x4d, 0x5a]) || startsWith(bytes, [0x7f, 0x45, 0x4c, 0x46])) {
    return { error: 'Executable files are not allowed.' };
  }
  if (text && looksLikeActiveContent(text)) {
    return { error: 'HTML, SVG, XML and script content is not allowed.' };
  }

  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return extension === 'png' ? { mime: 'image/png' } : { error: 'Content does not match the .' + extension + ' extension.' };
  }
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) {
    return extension === 'jpg' || extension === 'jpeg'
      ? { mime: 'image/jpeg' }
      : { error: 'Content does not match the extension.' };
  }
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') {
    return extension === 'webp' ? { mime: 'image/webp' } : { error: 'Content does not match the extension.' };
  }
  if (ascii(bytes, 0, 5) === '%PDF-') {
    return extension === 'pdf' ? { mime: 'application/pdf' } : { error: 'Content does not match the extension.' };
  }
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    return extension === 'xls'
      ? { mime: 'application/vnd.ms-excel' }
      : { error: 'Content does not match the extension.' };
  }
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    const archiveText = ascii(bytes, 0, Math.min(bytes.length, 200000));
    if (extension === 'docx' && archiveText.includes('word/')) {
      return {
        mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      };
    }
    if (extension === 'xlsx' && archiveText.includes('xl/')) {
      return {
        mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      };
    }
    return { error: 'ZIP/Office content does not match the extension.' };
  }

  if (extension === 'csv' || extension === 'txt') {
    if (!text) return { error: 'Text files must be valid UTF-8 text.' };
    return { mime: extension === 'csv' ? 'text/csv' : 'text/plain' };
  }

  return { error: 'The file content is not a supported format.' };
}
