import Link from "next/link";
import ModeButtons from "@quilla-design/ui/ModeButtons";
import Text from "@quilla-design/ui/Text";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-content flex-1 flex-col justify-center gap-page px-gutter py-page">
      <Text as="h1" variant="display-md">
        Renova Quilla
      </Text>
      <div role="group" aria-label="Tema de color">
        <ModeButtons />
      </div>
      {process.env.NODE_ENV === "development" && (
        <Link className="mott-text-link self-start type-label-lg" href="/docs">
          Documentación de Quilla Design
        </Link>
      )}
    </main>
  );
}
