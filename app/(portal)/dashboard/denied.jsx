import Link from "next/link";
import Icon from "@quilla-design/ui/Icon";
import Text from "@quilla-design/ui/Text";

export default function AccessDenied({ href }) {
  return (
    <div className="panel stack max-w-reading">
      <Icon name="lock" size="lg" />
      <Text as="h2" variant="headline-sm">
        Esta sección no corresponde a tu rol
      </Text>
      <Text variant="body-md" tone="muted">
        El panel solo muestra las tareas de tu cuenta. Vuelve a tu inicio para
        continuar.
      </Text>
      <Link className="inline-link type-label-lg self-start" href={href}>
        Ir a mi panel
      </Link>
    </div>
  );
}
