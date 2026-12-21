const pesoFormat = new Intl.NumberFormat("es-CO", { useGrouping: "always" });

export function parseCopInput(text) {
  const value = text.trim().replace(/^\$\s*/, "");
  if (!/^(?:\d+|\d{1,3}(?:[. \u00a0\u202f]\d{3})+)$/.test(value)) return null;
  const amount = Number(value.replace(/[. \u00a0\u202f]/g, ""));
  return Number.isSafeInteger(amount) ? amount : null;
}

export function formatCopEdit({ value, previous, inputType, data, caret }) {
  // En una edición normal, los puntos que ya muestra el campo pueden moverse.
  const digitEdit = inputType?.startsWith("delete") ||
    (inputType === "insertText" && /^\d+$/.test(data ?? ""));
  const candidate = digitEdit && parseCopInput(previous) !== null
    ? value.replaceAll(".", "")
    : value;
  const amount = parseCopInput(candidate);
  if (amount === null) return { value, caret };

  const formatted = pesoFormat.format(amount);
  if (formatted === value) return { value, caret };

  const digitsBefore = value.slice(0, caret).match(/\d/g)?.length ?? 0;
  const digits = [...formatted.matchAll(/\d/g)];
  let position = digitsBefore ? (digits[digitsBefore - 1]?.index ?? formatted.length - 1) + 1 : 0;
  if (inputType === "deleteContentForward" && formatted === previous && formatted[position] === ".") {
    position += 1;
  }
  return { value: formatted, caret: position };
}
