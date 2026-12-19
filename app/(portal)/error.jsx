"use client";
import Button from "@quilla-design/ui/Button";
import Text from "@quilla-design/ui/Text";

export default function ErrorPage({ reset }) {
  return (
    <div className="stack panel">
      <Text as="h2" variant="headline-sm">
        No pudimos cargar esta vista
      </Text>
      <Text variant="body-md" tone="muted">
        Verifica el enlace y la conexión con el servidor.
      </Text>
      <Button onClick={reset}>Reintentar</Button>
    </div>
  );
}
