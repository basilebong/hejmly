const INVISIBLE = /(?!‍)[\p{Cc}\p{Cf}]/gu;

export const cleanText = (raw: string): string =>
  raw.normalize("NFC").replace(/\s+/gu, " ").replace(INVISIBLE, "").replace(/ {2,}/g, " ").trim();

export const DESCRIPTION_MAX = 200;

export const truncate = (text: string, max: number): string => {
  if (text.length <= max) return text;
  let out = "";
  for (const point of text) {
    if (out.length + point.length > max) break;
    out += point;
  }
  return out;
};
