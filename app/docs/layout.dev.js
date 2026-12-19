import DocsShell from '@/app/docs/_components/DocsShell';

// /docs solo existe en `next dev` (ver pageExtensions en next.config.ts).
export const metadata = {
    title: 'Quilla Design docs',
};

export default function DocsLayout({ children }) {
    return <DocsShell>{children}</DocsShell>;
}
