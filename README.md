# Renova Quilla

```bash
npm ci
npm run dev
```

La aplicación se abre en http://localhost:3000. El catálogo de componentes de [Quilla Design](quilla-design/README.md) está disponible en http://localhost:3000/docs durante el desarrollo.

Importa los componentes con el alias `@quilla-design/`.

```tsx
import Button from "@quilla-design/ui/Button";
```

Si cambias la semilla de color en `quilla-design/theme/palette.js`, ejecuta `npm run theme` para regenerar la paleta en CSS.
