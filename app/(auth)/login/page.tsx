import { Suspense } from 'react';
import { LoginPreviewView } from '@/components/views/login-preview-view';

export default function OwnerLoginPreviewPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-background" />}>
      <LoginPreviewView />
    </Suspense>
  );
}
