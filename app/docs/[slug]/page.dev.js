import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import DocPage from '@/app/docs/_components/DocPage';
import { DOC_ITEMS, findDoc } from '@/app/docs/_content/nav';

export function generateStaticParams() {
    return DOC_ITEMS.map(({ slug }) => ({ slug }));
}

export async function generateMetadata({ params }) {
    const { slug } = await params;
    return { title: `${findDoc(slug)?.title ?? 'Docs'} | Quilla Design docs` };
}

async function DocContent({ params }) {
    const { slug } = await params;
    if (!findDoc(slug)) notFound();
    return <DocPage slug={slug} />;
}

export default function Page({ params }) {
    return (
        <Suspense fallback={null}>
            <DocContent params={params} />
        </Suspense>
    );
}
