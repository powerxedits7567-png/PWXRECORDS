import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export default class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    message: '',
  };

  public static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error.message || 'An unexpected error occurred.',
    };
  }

  public componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Dashboard error:', error, info);
  }

  public render() {
    if (this.state.hasError) {
      return (
        <div className="mx-auto my-12 w-[min(640px,calc(100%-32px))] rounded-2xl border border-red-400/30 bg-[#021c0d]/85 p-8 text-center text-[#f4fff8]">
          <h2 className="text-2xl font-bold text-white">Something went wrong</h2>
          <p className="mt-2 break-words text-sm text-[#b5dcc3]">{this.state.message}</p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, message: '' })}
            className="mt-5 inline-flex min-h-[42px] items-center rounded-xl bg-[#d6ff4d] px-5 py-2 text-sm font-extrabold text-[#05260e] hover:bg-white"
          >
            Try again
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
