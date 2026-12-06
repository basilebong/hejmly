const INVISIBLE = /(?!‍)[\p{Cc}\p{Cf}]/gu;

export const cleanText = (raw: string): string =>
  raw.normalize("NFC").replace(/\s+/gu, " ").replace(INVISIBLE, "").replace(/ {2,}/g, " ").trim();

export const DESCRIPTION_MAX = 200;

export const truncate = (text: string, max: number): string => {
  const points = [...text];
  return points.length <= max ? text : points.slice(0, max).join("");
};
