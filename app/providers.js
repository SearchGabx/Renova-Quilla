'use client';
import { ThemeProvider } from '@quilla-design/contexts/ThemeContext';
import { ToastProvider } from '@quilla-design/contexts/ToastContext';
import { AuthProvider } from '@quilla-design/contexts/authContext';

export default function Providers({ children }) {
    return (
        <ThemeProvider>
            <ToastProvider>
                <AuthProvider>{children}</AuthProvider>
            </ToastProvider>
        </ThemeProvider>
    );
}
