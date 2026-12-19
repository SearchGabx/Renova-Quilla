# quilla-design/

Quilla Design reúne los componentes, el tema, las animaciones y las utilidades de `mott-design-components`, el proyecto original de @danelmott (ISC). Importa sus módulos con el alias `@quilla-design/`.

```js
import Button from '@quilla-design/ui/Button';
import Modal from '@quilla-design/modals/Modal';
import { useTheme } from '@quilla-design/contexts/ThemeContext';
import { cn } from '@quilla-design/utils/cn';
```

```
ui/          Button, Icon, Avatar, Text, Input, Select, ChipSelect, ComposerField, Loading, DragScroll, ProfileGradient, SwatchGrid, ModeButtons, PasswordField, FormError, Toast
layout/      Navbar, PrettyBackground
modals/      Modal (base), FullscreenModal, ThemeModal, OptionsModal, LogoutModal, OnboardingModal
services/    la lógica (hooks) de los componentes y de las modales grandes
theme/       paleta M3, roles de color, estilos y script de inicio del tema
contexts/    proveedores de tema, notificaciones
animations/  movimiento, animaciones de modales, velo (scrim), cortina, LoadingFlash
gestures/    cerrar las modales arrastrando (prop `swipeToClose`) y su motor de arrastre
hooks/       useAsyncAction, useModalLayer
utils/       cn, maskEmail, scrollLock
```

Ejecuta `npm run dev` y abre http://localhost:3000/docs para ver los ejemplos interactivos.

La aplicación gestiona el acceso en /login y /register con la API de Next.js.
