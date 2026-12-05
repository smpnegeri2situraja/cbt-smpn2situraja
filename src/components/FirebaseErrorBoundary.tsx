import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface FirebaseErrorBoundaryState {
  hasError: boolean;
  message: string;
  details: string | null;
}

export class FirebaseErrorBoundary extends React.Component<
  { children: React.ReactNode },
  FirebaseErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = {
      hasError: false,
      message: '',
      details: null,
    };
  }

  static getDerivedStateFromError(error: Error): FirebaseErrorBoundaryState {
    let message = error?.message || 'Terjadi kesalahan pada koneksi database Firebase.';
    let details: string | null = null;

    try {
      const parsed = JSON.parse(message);
      if (parsed && parsed.operationType && parsed.error) {
        message = `Operasi Firebase (${parsed.operationType}) gagal pada path "${parsed.path || '-'}": ${parsed.error}`;
        details = JSON.stringify(parsed, null, 2);
      }
    } catch {
      // Not a JSON FirestoreErrorInfo string
    }

    return {
      hasError: true,
      message,
      details,
    };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('FirebaseErrorBoundary caught error:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
          <div className="max-w-lg w-full bg-white rounded-2xl border-2 border-rose-300 p-6 shadow-xl space-y-4 text-slate-800">
            <div className="flex items-center space-x-3">
              <div className="w-11 h-11 rounded-xl bg-rose-100 border border-rose-300 text-rose-600 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div>
                <h2 className="text-base font-black text-slate-900">
                  Gangguan Layanan Aplikasi / Firebase
                </h2>
                <p className="text-xs text-slate-600">
                  Sistem menangkap galat saat mengakses data.
                </p>
              </div>
            </div>

            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-900 font-medium leading-relaxed">
              {this.state.message}
            </div>

            {this.state.details && (
              <pre className="p-3 bg-slate-900 text-slate-200 rounded-xl text-[10px] font-mono overflow-x-auto max-h-40">
                {this.state.details}
              </pre>
            )}

            <button
              type="button"
              onClick={() => this.setState({ hasError: false, message: '', details: null })}
              className="w-full py-2.5 rounded-xl bg-purple-700 hover:bg-purple-800 text-white font-bold text-xs flex items-center justify-center space-x-2 cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Muat Ulang Tampilan</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
