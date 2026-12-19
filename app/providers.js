'use client';
import { ThemeProvider } from '@quilla-design/contexts/ThemeContext';
import { ToastProvider } from '@quilla-design/contexts/ToastContext';

export default function Providers({ children }) {
    return (
        <ThemeProvider>
            <ToastProvider>
                {children}
            </ToastProvider>
        </ThemeProvider>
    );
}
