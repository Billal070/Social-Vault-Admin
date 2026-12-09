import type { Metadata } from 'next';
import { AppProviders } from '@/components/providers/app-providers';
import './globals.css';

export const metadata: Metadata = {
  title: 'Social Vault Admin',
  description: 'Owner administration dashboard for the Social Vault digital marketplace.',
  openGraph: {
    title: 'Social Vault Admin',
    description: 'Owner administration dashboard for the Social Vault digital marketplace.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Social Vault Admin',
    description: 'Owner administration dashboard for the Social Vault digital marketplace.',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600&family=JetBrains+Mono:wght@400;500;600&family=Plus+Jakarta+Sans:wght@500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body suppressHydrationWarning>
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
