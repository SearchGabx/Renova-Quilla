import { XMLBuilder, XMLParser } from "fast-xml-parser";
import { z } from "zod";
import { ApiError, check } from "./db";

const money = z.number().int().positive().max(2_000_000_000);

export const nit = z.string().regex(/^\d{6,12}$/);

export const lineItem = z.object({
  description: z.string().trim().min(2).max(150),
  amount_cop: money,
});

const supportXmlParser = new XMLParser({
  ignoreAttributes: false,
  parseTagValue: false,
  processEntities: false,
  trimValues: true,
  isArray: (name) => name === "items",
});

// Rechaza DOCTYPE y declaraciones de entidad (XXE / expansión de entidades).
const externalEntity = /<!DOCTYPE|<!ENTITY/i;

const supportXmlSchema = z.object({
  support: z.object({
    doc_type: z.enum(["quote", "invoice"]),
    supplier_nit: nit,
    campaign_id: z.uuid(),
    milestone_id: z.uuid(),
    items: z
      .array(
        z.object({
          description: z.string().trim().min(2).max(150),
          amount_cop: z.coerce.number().int().positive().max(2_000_000_000),
        }),
      )
      .min(1)
      .max(50),
    subtotal: z.coerce.number().int().nonnegative(),
    total: z.coerce.number().int().positive(),
  }),
});

export function buildSupportXml({
  doc_type,
  supplier_nit,
  campaign_id,
  milestone_id,
  items,
  subtotal,
  total,
}) {
  return new XMLBuilder().build({
    support: {
      doc_type,
      supplier_nit,
      campaign_id,
      milestone_id,
      items,
      subtotal,
      total,
    },
  });
}

export function parseSupportXml(xml, { campaignId, milestoneId }) {
  check(
    !externalEntity.test(xml),
    "El XML no puede declarar entidades o DOCTYPE.",
    400,
  );
  let doc;
  try {
    doc = supportXmlParser.parse(xml);
  } catch {
    throw new ApiError(400, "XML mal formado.");
  }
  const parsed = supportXmlSchema.safeParse(doc);
  check(parsed.success, "El XML no cumple el esquema de soporte.", 400);
  const { support } = parsed.data;
  const subtotal = support.items.reduce((sum, item) => sum + item.amount_cop, 0);
  check(
    support.subtotal === subtotal,
    "El subtotal no coincide con la suma de los ítems.",
    400,
  );
  check(
    support.total >= support.subtotal,
    "El total debe ser mayor o igual al subtotal.",
    400,
  );
  check(
    support.campaign_id === campaignId,
    "La campaña del XML no coincide.",
    400,
  );
  check(
    support.milestone_id === milestoneId,
    "El hito del XML no coincide.",
    400,
  );
  return {
    doc_type: support.doc_type,
    supplier_nit: support.supplier_nit,
    items: support.items,
    subtotal: support.subtotal,
    total: support.total,
  };
}

export function assertNoPii(text) {
  check(
    !/@|https?:\/\/|www\.|\d{6,}/i.test(text),
    "Retira datos personales o enlaces del soporte.",
    400,
  );
}

const imageSignatures = [
  [
    "image/jpeg",
    (bytes) =>
      bytes.length >= 3 &&
      bytes[0] === 0xff &&
      bytes[1] === 0xd8 &&
      bytes[2] === 0xff,
  ],
  [
    "image/png",
    (bytes) =>
      bytes.length >= 8 &&
      bytes
        .subarray(0, 8)
        .equals(
          Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        ),
  ],
  [
    "image/webp",
    (bytes) =>
      bytes.length >= 12 &&
      bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
      bytes.subarray(8, 12).toString("ascii") === "WEBP",
  ],
];

export function detectImageType(bytes) {
  for (const [mime, matches] of imageSignatures)
    if (matches(bytes)) return mime;
  return null;
}
