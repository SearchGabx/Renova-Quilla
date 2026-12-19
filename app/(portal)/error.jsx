"use client";
import Button from "@quilla-design/ui/Button";

export default function ErrorPage({ reset }) {
  return (
    <div className="stack panel">
      <h2>No pudimos cargar esta vista</h2>
      <p>Verifica el enlace y la conexión con el servidor.</p>
      <Button onClick={reset}>Reintentar</Button>
    </div>
  );
}
