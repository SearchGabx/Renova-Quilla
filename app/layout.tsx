import type { Metadata } from "next";
import "@fontsource-variable/dm-sans/standard.css";
import "./globals.css";
import Providers from "./providers";
import { THEME_SCRIPT } from "@quilla-design/theme/themeScript";

export const metadata: Metadata = {
  title: "Renova Quilla",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="es" className="h-full antialiased" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="flex min-h-full flex-col">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
