"use client";
import { useId, useRef, useState } from "react";
import { Allura, Playfair_Display } from "next/font/google";
import Button from "@quilla-design/ui/Button";
import Text from "@quilla-design/ui/Text";
import RenovaMark from "../renova-mark";
import { ReportFrame } from "../reports/report-dialog";
import "./certificate-print.css";

const serif = Playfair_Display({
  subsets: ["latin"],
  variable: "--font-certificate-serif",
});
const script = Allura({
  subsets: ["latin"],
  weight: "400",
  variable: "--font-certificate-script",
});

const statusLabel = {
  completed: "En revisión",
  approved: "Aceptado",
  rejected: "Rechazado",
};

const certificateDate = new Intl.DateTimeFormat("es-CO", {
  timeZone: "America/Bogota",
  dateStyle: "long",
});

const disclaimer =
  "Renova emitió este certificado porque la organización marcó el curso como terminado. La fundación revisa cada certificado. La Credencial RENOVA se emite por separado cuando los tres cursos están aceptados.";

function PrintCorner({ className }) {
  return (
    <svg className={className} viewBox="0 0 32 32" aria-hidden="true">
      <path
        d="M2 30V10M10 2h20M2 10c0-4.4 3.6-8 8-8M2 10c3 0 5-2 5-4.5S5.5 2 4 2 2 3 2 4.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1"
        strokeLinecap="round"
      />
    </svg>
  );
}

function PrintSeal({ markId }) {
  const topId = markId + "-top";
  const bottomId = markId + "-bottom";
  return (
    <div className="course-certificate-print-seal">
      <svg viewBox="0 0 160 160" aria-hidden="true">
        <circle cx="80" cy="80" r="74" fill="none" stroke="currentColor" strokeWidth="1.6" />
        <circle cx="80" cy="80" r="68" fill="none" stroke="currentColor" strokeWidth="0.7" />
        <circle cx="80" cy="80" r="42" fill="none" stroke="currentColor" strokeWidth="0.7" />
        <defs>
          <path id={topId} d="M28,80 A52,52 0 0,1 132,80" />
          <path id={bottomId} d="M34,94 A46,46 0 1,0 126,94" />
        </defs>
        <text>
          <textPath href={"#" + topId} startOffset="50%" textAnchor="middle">
            RENOVAQUILLA · ACADEMIA
          </textPath>
        </text>
        <text>
          <textPath href={"#" + bottomId} startOffset="50%" textAnchor="middle">
            · CREDENCIAL ·
          </textPath>
        </text>
      </svg>
      <RenovaMark className="renova-mark course-certificate-print-seal-mark" />
    </div>
  );
}

function PrintCertificate({
  organization,
  courseName,
  folio,
  issued,
  label,
  rejectionReason,
}) {
  const sealId = useId().replace(/:/g, "");
  return (
    <div
      className={
        "course-certificate-print " + serif.variable + " " + script.variable
      }
      aria-hidden="true"
    >
      <div className="course-certificate-print-frame">
        <div className="course-certificate-print-inner" />
        <PrintCorner className="course-certificate-print-corner is-tl" />
        <PrintCorner className="course-certificate-print-corner is-tr" />
        <PrintCorner className="course-certificate-print-corner is-bl" />
        <PrintCorner className="course-certificate-print-corner is-br" />

        <div className="course-certificate-print-brand">
          <RenovaMark className="renova-mark course-certificate-print-mark" title="RenovaQuilla" />
          <p className="course-certificate-print-name">RenovaQuilla</p>
          <p className="course-certificate-print-kicker">Academia · Reciclando Sonrisas</p>
        </div>

        <p className="course-certificate-print-title">Certificado de curso</p>
        <div className="course-certificate-print-rule" />

        <div className="course-certificate-print-hero">
          <p className="course-certificate-print-label">Folio</p>
          <p className="course-certificate-print-folio">{folio}</p>
          <p className="course-certificate-print-course">{courseName}</p>
          <span className="course-certificate-print-status">{label}</span>
        </div>

        <dl className="course-certificate-print-facts">
          <div>
            <dt>Organización</dt>
            <dd>{organization}</dd>
          </div>
          <div>
            <dt>Curso</dt>
            <dd>{courseName}</dd>
          </div>
          <div>
            <dt>Fecha de emisión</dt>
            <dd>
              <time dateTime={issued.toISOString()}>
                {certificateDate.format(issued)}
              </time>
            </dd>
          </div>
        </dl>

        {rejectionReason && (
          <p className="course-certificate-print-reject">
            Motivo del rechazo · {rejectionReason}
          </p>
        )}

        <div className="course-certificate-print-signs">
          <PrintSeal markId={sealId} />
          <div className="course-certificate-print-sign">
            <p className="course-certificate-print-autograph">A. Benavides</p>
            <p>Dirección General</p>
            <p>RenovaQuilla</p>
          </div>
          <div className="course-certificate-print-sign">
            <p className="course-certificate-print-autograph">M. Rivera</p>
            <p>Dirección Académica</p>
            <p>RenovaQuilla</p>
          </div>
        </div>

        <p className="course-certificate-print-note">{disclaimer}</p>
      </div>
    </div>
  );
}

export default function CourseCertificate({
  organization,
  courseName,
  folio,
  issuedAt,
  status,
  rejectionReason,
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);
  if (!folio || !issuedAt) return null;

  const issued = new Date(issuedAt);
  const label = statusLabel[status] ?? status;

  return (
    <>
      <Button
        ref={triggerRef}
        quiet
        shape="pill"
        className="w-fit justify-self-start"
        onClick={() => setOpen(true)}
      >
        Ver certificado
      </Button>
      <ReportFrame
        open={open}
        onClose={() => setOpen(false)}
        triggerRef={triggerRef}
        title="Certificado de curso"
        variant="certificate"
        leading={
          <div className="course-certificate-brand">
            <RenovaMark
              className="renova-mark course-certificate-mark"
              title="RenovaQuilla"
            />
            <div className="grid gap-tight">
              <p className="type-title-md">RenovaQuilla</p>
              <Text variant="body-sm" tone="muted">
                Academia · Reciclando Sonrisas
              </Text>
            </div>
          </div>
        }
      >
        <section className="course-certificate-body" aria-label="Datos del certificado">
          <div className="course-certificate-hero">
            <Text variant="label-md" tone="muted">
              Folio
            </Text>
            <p className="course-certificate-folio type-emphasis tabular-nums">
              {folio}
            </p>
            <p className="type-title-lg">{courseName}</p>
            <span
              className={
                "receipt-status course-certificate-seal" +
                (status === "approved"
                  ? " bg-primary-soft! text-on-primary-soft!"
                  : status === "rejected"
                    ? " bg-danger-soft! text-danger!"
                    : "")
              }
            >
              {label}
            </span>
          </div>
          <dl className="course-certificate-facts">
            <div>
              <dt className="type-label-md text-text-muted">Organización</dt>
              <dd className="type-title-md">{organization}</dd>
            </div>
            <div>
              <dt className="type-label-md text-text-muted">Curso</dt>
              <dd className="type-title-md">{courseName}</dd>
            </div>
            <div>
              <dt className="type-label-md text-text-muted">Fecha de emisión</dt>
              <dd className="type-title-md">
                <time dateTime={issued.toISOString()}>
                  {certificateDate.format(issued)}
                </time>
              </dd>
            </div>
          </dl>
        {status === "rejected" && rejectionReason && (
          <section className="course-certificate-reject">
            <h3>Motivo del rechazo</h3>
            <Text variant="body-md">{rejectionReason}</Text>
          </section>
        )}
        </section>
        <footer className="course-certificate-footer">
          <Text variant="body-sm" tone="muted">
            {disclaimer}
          </Text>
        </footer>
        <PrintCertificate
          organization={organization}
          courseName={courseName}
          folio={folio}
          issued={issued}
          label={label}
          rejectionReason={status === "rejected" ? rejectionReason : null}
        />
      </ReportFrame>
      {open && <style>{"@page { margin: 0; }"}</style>}
    </>
  );
}
