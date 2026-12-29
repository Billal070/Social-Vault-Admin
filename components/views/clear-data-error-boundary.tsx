'use client';

import * as React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface ClearDataErrorBoundaryProps {
  children: React.ReactNode;
}

interface ClearDataErrorBoundaryState {
  hasError: boolean;
  message: string;
}

/**
 * Localized error boundary for the Clear Data tab only. Prevents a rendering
 * failure in this section from blanking the rest of the Admin Settings page.
 */
export class ClearDataErrorBoundary extends React.Component<
  ClearDataErrorBoundaryProps,
  ClearDataErrorBoundaryState
> {
  constructor(props: ClearDataErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: unknown): ClearDataErrorBoundaryState {
    return {
      hasError: true,
      message:
        error instanceof Error && error.message
          ? error.message
          : 'An unexpected error occurred while rendering Clear Data.',
    };
  }

  componentDidCatch(error: unknown) {
    console.error('[clear-data] Render error', error);
  }

  private handleReset = () => {
    this.setState({ hasError: false, message: '' });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="space-y-3 rounded-xl border border-destructive/40 bg-destructive/10 p-5 text-xs text-destructive"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="space-y-1">
              <p className="font-semibold">Clear Data could not be displayed</p>
              <p className="text-[11px]">
                No cleanup action was executed. Reload this section to try again.
              </p>
              <p className="font-mono text-[11px] opacity-80">{this.state.message}</p>
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8"
            onClick={this.handleReset}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reload Clear Data
          </Button>
        </div>
      );
    }

    return this.props.children;
  }
}
