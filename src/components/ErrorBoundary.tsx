import { Component, ErrorInfo, ReactNode } from "react";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || "Erro inesperado na interface J.A.R.V.I.S.",
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("ErrorBoundary caught error:", error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      let friendly = this.state.message;
      try {
        const parsed = JSON.parse(this.state.message) as {
          error?: string;
          operationType?: string;
        };
        if (parsed.error) {
          friendly = `Falha ao sincronizar com o banco na nuvem (${parsed.operationType ?? "operação"}): ${parsed.error}`;
        }
      } catch {
        // Use raw message
      }

      return (
        <div className="min-h-screen bg-[#070B10] text-slate-100 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-[#0D141D] border border-cyan-500/25 rounded-xl p-6 space-y-4">
            <h1 className="font-display text-lg font-semibold text-cyan-200">
              Recuperação do Sistema J.A.R.V.I.S.
            </h1>
            <p className="text-xs text-slate-300 leading-relaxed">{friendly}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-semibold transition-colors"
            >
              Recarregar Interface
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
