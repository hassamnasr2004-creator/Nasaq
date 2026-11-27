import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const raw = error instanceof Error ? error.message : String(error);
    let friendly = 'حدث خطأ غير متوقع أثناء الاتصال بقاعدة البيانات السحابية.';
    if (raw.includes('Quota exceeded')) {
      friendly = 'تم الوصول إلى الحد اليومي المجاني لقاعدة البيانات، سيتم إعادة التعيين تلقائياً غداً.';
    } else if (raw.includes('Missing or insufficient permissions')) {
      friendly = 'تعذر إتمام العملية بسبب صلاحيات الوصول السحابي. يرجى إعادة تسجيل الدخول.';
    }
    return { hasError: true, message: friendly };
  }

  componentDidCatch(error: unknown) {
    console.error('App ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          dir="rtl"
          className="min-h-screen bg-[#F6F6F4] text-[#111113] flex items-center justify-center p-6"
        >
          <div className="max-w-md w-full bg-white rounded-[28px] border border-black/[0.08] p-7 text-center shadow-[0_18px_48px_rgba(17,17,19,0.06)] space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-[#FDF2F2] text-[#C9342B] flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h2 className="font-display text-lg font-extrabold">تعذر تحميل الخزانة</h2>
            <p className="text-sm text-[#6E6E73] leading-relaxed">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full h-11 rounded-2xl bg-[#111113] hover:bg-[#232327] text-white font-display text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors"
            >
              <RotateCcw className="w-4 h-4" />
              <span>إعادة المحاولة</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
