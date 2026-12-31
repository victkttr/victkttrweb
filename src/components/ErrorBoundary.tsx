import React from 'react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'Erro inesperado ao carregar a página.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('Application ErrorBoundary caught:', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-white text-black flex items-center justify-center p-8">
          <div className="max-w-md w-full border border-neutral-200 p-8 space-y-5">
            <p className="text-[11px] uppercase tracking-[0.16em] text-neutral-500">victkttr</p>
            <h1 className="text-xl font-medium tracking-tight text-black">
              Algo interrompeu a exibição
            </h1>
            <p className="text-sm text-neutral-600 leading-relaxed">
              Não foi possível concluir o carregamento neste momento. Recarregue a página para tentar novamente.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-5 py-2.5 bg-black text-white text-xs uppercase tracking-[0.14em] hover:bg-neutral-800 transition-colors cursor-pointer"
            >
              Recarregar
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
