const months = ['january','february','march','april','may','june','july','august','september','october','november','december'];
function monthNumber(raw: string) {
  const name = raw.toLowerCase();
  return months.findIndex(month => month === name || month.slice(0,3) === name) + 1;
}
export function inferYearFromText(text: string): number | null {
  const year = text.match(/(?:^|[^a-z\d])((?:19|20)\d{2})(?![a-z\d])/i);
  return year ? Number(year[1]) : null;
}
export function isValidCalendarDate(y: number, m: number, d: number): boolean {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
export function parseLectureDate(raw: string, opts: {referenceDate?: Date; fallbackYear?: number} = {}): string | null {
  const ref = opts.referenceDate ?? new Date();
  let year = opts.fallbackYear ?? ref.getFullYear(), month: number, day: number;
  let implicit = false;
  const s = raw.trim();
  let match;
  if ((match = /^(\d{4})[-年](\d{1,2})[-月](\d{1,2})日?$/.exec(s))) {
    [year, month, day] = match.slice(1).map(Number);
  } else if ((match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s))) {
    [day, month, year] = match.slice(1).map(Number);
  } else if ((match = /^([a-z]+)\s+(\d{1,2}),?\s+(\d{4})$/i.exec(s))) {
    month = monthNumber(match[1]);
    day = +match[2]; year = +match[3];
  } else if ((match = /^(\d{1,2})\s+([a-z]+)\s+(\d{4})$/i.exec(s))) {
    day = +match[1]; month = monthNumber(match[2]); year = +match[3];
  } else if ((match = /^(?:周[一二三四五六日天]\s*)?(\d{1,2})\s*[,，]\s*(\d{1,2})月$/.exec(s))) {
    day = +match[1]; month = +match[2]; implicit = true;
  } else if ((match = /^(\d{1,2})月\s*(\d{1,2})日$/.exec(s))) {
    month = +match[1]; day = +match[2]; implicit = true;
  } else return null;
  if (implicit && opts.fallbackYear === undefined &&
      Date.UTC(year, month-1, day) > Date.UTC(ref.getFullYear(), ref.getMonth(), ref.getDate()+1)) year--;
  if (!isValidCalendarDate(year, month, day)) return null;
  return [year, String(month).padStart(2,'0'), String(day).padStart(2,'0')].join('-');
}
