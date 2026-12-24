import { Component, type ErrorInfo, type ReactNode } from 'react';
import { ErrorState } from '../ui';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

/** Ranh giới bắt lỗi render React để tránh màn hình trắng khi phát sinh ngoại lệ không mong muốn */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || 'Lỗi hiển thị giao diện không xác định.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[EcoClass ErrorBoundary]', error, info.componentStack);
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center eco-canvas-grid p-6">
          <div className="w-full max-w-xl">
            <ErrorState
              title="Giao diện gặp sự cố hiển thị"
              message={this.state.message}
              code="UI_RENDER_ERROR"
              onRetry={() => {
                this.setState({ hasError: false, message: '' });
                window.location.assign('/');
              }}
            />
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
