"use client";
import Button from "@quilla-design/ui/Button";
import Text from "@quilla-design/ui/Text";

export default function DashboardError({ reset }) {
  return (
    <div className="stack panel">
      <Text as="h2" variant="headline-sm">
        No pudimos cargar el panel
      </Text>
      <Text variant="body-md" tone="muted">
        Revisa la conexión e inténtalo de nuevo. Si la sesión venció, vuelve a
        ingresar.
      </Text>
      <Button onClick={reset}>Reintentar</Button>
    </div>
  );
}
