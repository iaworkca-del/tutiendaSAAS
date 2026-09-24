// Utilidades para armar enlaces "wa.me" (abrir WhatsApp con un mensaje ya
// escrito, sin necesitar la API de WhatsApp Business). El dueño revisa y
// presiona enviar — no se manda nada automáticamente.

// Código de marcado internacional por país (para anteponerlo a números
// guardados en formato local, ej. "0414-1234567" en Venezuela).
const DIAL_CODES: Record<string, string> = {
  AR: "54",
  BO: "591",
  BR: "55",
  CL: "56",
  CO: "57",
  EC: "593",
  GY: "592",
  PY: "595",
  PE: "51",
  SR: "597",
  UY: "598",
  VE: "58",
  BZ: "501",
  CR: "506",
  SV: "503",
  GT: "502",
  HN: "504",
  MX: "52",
  NI: "505",
  PA: "507",
  AG: "1268",
  BS: "1242",
  BB: "1246",
  CU: "53",
  DM: "1767",
  GD: "1473",
  HT: "509",
  JM: "1876",
  PR: "1787",
  DO: "1809",
  KN: "1869",
  VC: "1784",
  LC: "1758",
  TT: "1868",
  GQ: "240",
};

// Convierte un teléfono guardado en cualquier formato ("0414-123.4567",
// "+58 414 1234567"...) a puros dígitos con código de país, listo para wa.me.
export function toWhatsAppPhone(rawPhone: string, countryCode: string): string | null {
  let digits = rawPhone.replace(/\D/g, "");
  if (!digits) return null;
  const dial = DIAL_CODES[countryCode.toUpperCase()];
  if (dial && !digits.startsWith(dial)) {
    digits = digits.replace(/^0+/, "");
    digits = dial + digits;
  }
  return digits.length >= 8 ? digits : null;
}

export function buildWhatsAppUrl(phone: string, countryCode: string, message: string): string | null {
  const digits = toWhatsAppPhone(phone, countryCode);
  if (!digits) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}
