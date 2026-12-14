import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectSupportedMime,
  sanitizeAttachmentFilename,
  SUPPORT_ATTACHMENT_LIMITS,
  validateAttachmentBatch,
  validateAttachmentCandidate,
} from './support-attachments.ts';

function bytes(values: number[], text = ''): Uint8Array {
  const textBytes = new TextEncoder().encode(text);
  const out = new Uint8Array(values.length + textBytes.length);
  out.set(values, 0);
  out.set(textBytes, values.length);
  return out;
}

const ZIP = [0x50, 0x4b, 0x03, 0x04];

test('valid images, PDF and Office documents are detected from content', () => {
  assert.deepEqual(
    detectSupportedMime(bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]), 'a.png'),
    { mime: 'image/png' }
  );
  assert.deepEqual(detectSupportedMime(bytes([0xff, 0xd8, 0xff, 1]), 'a.jpg'), {
    mime: 'image/jpeg',
  });
  assert.deepEqual(detectSupportedMime(bytes([], '%PDF-1.7 body'), 'a.pdf'), {
    mime: 'application/pdf',
  });
  assert.deepEqual(detectSupportedMime(bytes(ZIP, 'word/document.xml'), 'a.docx'), {
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
  assert.deepEqual(detectSupportedMime(bytes(ZIP, 'xl/workbook.xml'), 'a.xlsx'), {
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  assert.deepEqual(detectSupportedMime(bytes([], 'col1,col2\n1,2'), 'a.csv'), {
    mime: 'text/csv',
  });
});

test('spoofed extensions and active content are rejected', () => {
  assert.ok('error' in detectSupportedMime(bytes([0xff, 0xd8, 0xff, 1]), 'a.png'));
  assert.ok(
    'error' in detectSupportedMime(bytes([], '<!doctype html><html><script>x</script>'), 'a.txt')
  );
  assert.ok('error' in detectSupportedMime(bytes([], '<svg xmlns="http://www.w3.org/2000/svg"/>'), 'a.txt'));
  assert.ok('error' in detectSupportedMime(bytes([0x4d, 0x5a], 'MZ'), 'a.pdf'));
  assert.ok('error' in detectSupportedMime(bytes(ZIP, 'random/'), 'a.xlsx'));
});

test('file limits, blocked extensions and batch count are enforced', () => {
  assert.match(
    validateAttachmentCandidate({ name: 'a.exe', size: 10 }) ?? '',
    /not allowed/
  );
  assert.match(
    validateAttachmentCandidate({ name: 'a.png', size: SUPPORT_ATTACHMENT_LIMITS.maxBytesPerFile + 1 }) ?? '',
    /10 MB/
  );
  assert.equal(validateAttachmentCandidate({ name: 'a.png', size: 10 }), null);

  const six = Array.from({ length: 6 }, (_, index) => ({ name: `a${index}.png`, size: 10 }));
  assert.match(validateAttachmentBatch(six) ?? '', /at most 5/i);
});

test('filenames are sanitized against traversal and control characters', () => {
  assert.equal(sanitizeAttachmentFilename('../../etc/passwd'), 'passwd');
  assert.equal(sanitizeAttachmentFilename('..\\..\\evil.png'), 'evil.png');
  assert.equal(sanitizeAttachmentFilename('a\u0000b.png'), 'ab.png');
  assert.equal(sanitizeAttachmentFilename(''), 'file');
});
