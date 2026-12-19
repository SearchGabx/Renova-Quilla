# quilla-design/

Quilla Design reúne los componentes, el tema, las animaciones y las utilidades de `mott-design-components`, el proyecto original de @danelmott (ISC). Importa sus módulos con el alias `@quilla-design/`.

```js
import Button from '@quilla-design/ui/Button';
import Modal from '@quilla-design/modals/Modal';
import { useTheme } from '@quilla-design/contexts/ThemeContext';
import { cn } from '@quilla-design/utils/cn';
```

```
ui/          Button, Icon, GoogleIcon, Avatar, Text, Input, Select, ChipSelect, ComposerField, Loading, DragScroll, ProfileGradient, SwatchGrid, ModeButtons, PasswordField, FormError, Toast
layout/      Navbar, PrettyBackground
modals/      Modal (base), FullscreenModal, ThemeModal, OptionsModal, SettingsModal, LogoutModal, OnboardingModal
  auth/      AuthModal
services/    la lógica (hooks) de los componentes y de las modales grandes
theme/       paleta M3, roles de color, estilos y script de inicio del tema
contexts/    proveedores de tema, notificaciones y sesión
animations/  movimiento, animaciones de modales, velo (scrim), cortina, LoadingFlash
gestures/    cerrar las modales arrastrando (prop `swipeToClose`) y su motor de arrastre
hooks/       useAsyncAction, useModalLayer
utils/       cn, maskEmail, fetcher, scrollLock
```

Ejecuta `npm run dev` y abre http://localhost:3000/docs para ver los ejemplos interactivos.

Los flujos de cuenta requieren un backend Laravel con Sanctum y Fortify. Para conectarlo, configura `NEXT_PUBLIC_API_URL` con su URL, `NEXT_PUBLIC_ROOT_PATH` con la ruta tras cerrar sesión, `NEXT_PUBLIC_REDIRECT_PATH` con la ruta tras iniciar sesión y `NEXT_PUBLIC_GOOGLE_AUTH_URL` con la URL de inicio de OAuth de Google en el backend.
