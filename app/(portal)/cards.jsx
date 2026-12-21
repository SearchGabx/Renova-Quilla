import Link from "next/link";
import Icon from "@quilla-design/ui/Icon";
import Text from "@quilla-design/ui/Text";
import Loading from "@quilla-design/ui/Loading";
import { cop } from "@/lib/navigation";
import { TxQrButton } from "./tx-qr";

// Sin dependencias de servidor: lo usan las páginas y el filtro de cliente del directorio.

const credentialNames = {
  Active: "Credencial RENOVA activa",
  Revoked: "Credencial RENOVA revocada",
  None: "Sin credencial RENOVA",
};

export function CredentialBadge({ status, href }) {
  const active = status === "Active";
  const content = (
    <>
      <Icon name={active ? "verified" : "gpp_maybe"} size="sm" />
      {/* span y no Text: Text fija el color de texto general y borraba el on-primary-soft de la insignia */}
      <span className="type-label-md">
        {credentialNames[status] ?? credentialNames.None}
      </span>
    </>
  );
  const className =
    "inline-flex items-center gap-1 self-start rounded-full px-3 py-1 " +
    (active
      ? "bg-primary-soft text-on-primary-soft"
      : "bg-surface-mid text-text-muted");
  return href ? (
    <a
      className={className}
      href={href}
      target="_blank"
      rel="noreferrer"
      title="Ver la transacción de la credencial en Stellar Testnet"
    >
      {content}
      <Icon name="open_in_new" size="sm" />
    </a>
  ) : (
    <span className={className}>{content}</span>
  );
}

// `summary={false}` deja solo la barra: lo usan las vistas que ya muestran Figures debajo.
export function Balance({ item, summary = true }) {
  const bar = (
    <progress
      max={item.goal_cop}
      value={item.raised}
      aria-label={
        "Avance de la campaña: " +
        cop(item.raised) +
        " de " +
        cop(item.goal_cop)
      }
    />
  );
  if (!summary) return bar;
  return (
    <div className="stack">
      {bar}
      <div className="row type-body-md">
        <strong>{cop(item.raised)} recaudados</strong>
        <span>Meta {cop(item.goal_cop)}</span>
      </div>
    </div>
  );
}

// Meta, fondeado, liberado y saldo en el escrow, en COP enteros.
export function Figures({ item }) {
  const figures = [
    ["Meta", item.goal_cop],
    ["Fondeado", item.raised],
    ["Liberado", item.released],
    ["Saldo en escrow", item.balance ?? item.raised - item.released],
  ];
  return (
    <dl className="figures">
      {figures.map(([label, value]) => (
        <div key={label}>
          <dt className="type-label-md text-text-muted">{label}</dt>
          <dd className="type-title-md">{cop(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

// Enlace a una transacción confirmada con su propia modal QR (solo hash, sin llave pública).
// Sin hash (demo o pendiente) explica por qué no hay enlace.
export function TxLink({
  href,
  label,
  qrLabel,
  pending = "Sin transacción confirmada",
}) {
  if (!href)
    return (
      <Text as="span" variant="body-sm" tone="muted">
        {pending}
      </Text>
    );
  return (
    <span className="inline-flex flex-wrap items-center gap-group">
      <a
        className="inline-link inline-flex items-center gap-1"
        href={href}
        target="_blank"
        rel="noreferrer"
      >
        {label}
        <Icon name="open_in_new" size="sm" />
      </a>
      <TxQrButton href={href} label={qrLabel ?? label} />
    </span>
  );
}

const symbols = {
  Cultura: "music_note",
  Ambiente: "eco",
  Educación: "auto_stories",
};

function ListingCard({
  href, icon, label, title, heading: Heading, children, footer,
}) {
  return (
    <Link className="listing-card panel stack" href={href}>
      <div className="row">
        <span className="symbol">
          <Icon name={icon} size="lg" />
        </span>
        <Text as="span" variant="label-md" tone="muted">
          {label}
        </Text>
      </div>
      <Heading>{title}</Heading>
      <div className="mt-auto grid gap-group">
        {children}
        <div className="row type-label-md">
          {footer}
          <Icon name="arrow_outward" />
        </div>
      </div>
    </Link>
  );
}

export function ProjectCard({ item, href, heading = "h3", children }) {
  return (
    <ListingCard
      href={href}
      icon={symbols[item.category] ?? "volunteer_activism"}
      label={item.category}
      title={item.title}
      heading={heading}
      footer={
        <span>
          <strong>{cop(item.raised)}</strong> de {cop(item.goal_cop)}
        </span>
      }
    >
      <Text variant="body-md" tone="muted" className="line-clamp-2 mb-group">
        {item.public_summary}
      </Text>
      {children}
      <Balance item={item} summary={false} />
    </ListingCard>
  );
}

export function OrganizationCard({ item }) {
  const label = item.credential_status === "Active"
    ? "Acreditada"
    : credentialNames[item.credential_status];
  return (
    <ListingCard
      href={"/organizations/" + item.id}
      icon="groups"
      label={label}
      title={item.name}
      heading="h2"
      footer={
        <span>{item.project_count === 1 ? "1 proyecto" : `${item.project_count} proyectos`}</span>
      }
    />
  );
}

/*
  Recorrido del aporte. DirectToOrg fondea el escrow de una vez; ViaFoundation pasa por la cuenta puente
  (Recibido en Fundación) y solo suma al proyecto cuando tesorería lo traslada (Protegido en escrow).
*/
export function BridgeSteps({ channel, status }) {
  const funded = status === "EscrowFunded";
  const steps =
    channel === "ViaFoundation"
      ? [
          ["Recibido en Fundación", "La cuenta puente de Reciclando Sonrisas recibió el aporte.", true],
          [
            "Protegido en escrow",
            funded
              ? "La Fundación trasladó el aporte al escrow del proyecto."
              : "Pendiente: la Fundación aún no traslada el aporte al escrow.",
            funded,
          ],
        ]
      : [
          [
            "Protegido en escrow",
            funded
              ? "El aporte llegó directo al escrow del proyecto."
              : "Pendiente de confirmación en Stellar Testnet.",
            funded,
          ],
        ];
  return (
    <ol className="stack" aria-label="Estado del aporte">
      {steps.map(([title, detail, done]) => (
        <li key={title} className="flex items-start gap-group">
          <span className={done ? "text-primary" : "text-text-muted"}>
            <Icon name={done ? "check_circle" : "radio_button_unchecked"} />
          </span>
          <span className="stack gap-tight">
            <strong className="type-title-sm">
              {title}
              <span className="sr-only">{done ? " (completado)" : " (pendiente)"}</span>
            </strong>
            <span className="type-body-sm text-text-muted">{detail}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

// Estado de carga de las páginas públicas (Loading ya trae role="status").
export function PageLoading() {
  return (
    <div className="flex min-h-[50dvh] w-full flex-1 items-center justify-center py-layout">
      <Loading size="md" />
    </div>
  );
}

export function EmptyPanel({ children }) {
  return (
    <div className="panel">
      <Text variant="body-md" tone="muted">
        {children}
      </Text>
    </div>
  );
}

export function ProjectList({ items, base = "/projects/", empty, heading }) {
  if (!items.length)
    return <EmptyPanel>{empty ?? "No hay proyectos disponibles."}</EmptyPanel>;
  return (
    <div className="cards">
      {items.map((item) => (
        <ProjectCard key={item.id} item={item} href={base + item.id} heading={heading} />
      ))}
    </div>
  );
}
