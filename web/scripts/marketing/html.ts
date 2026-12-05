// A tiny HTML templating helper for the static marketing pages. Interpolated values are escaped unless
// wrapped in raw(); arrays are joined. No framework: these pages carry the design kit's own scripts,
// which must not be hydrated by React.
export class Raw {
  value: string;
  constructor(value: string) { this.value = value; }
  toString() { return this.value; }
}

export const raw = (s: string) => new Raw(s);

export const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

function render(v: unknown): string {
  if (v === null || v === undefined || v === false) return "";
  if (v instanceof Raw) return v.value;
  if (Array.isArray(v)) return v.map(render).join("");
  return esc(v);
}

export function html(strings: TemplateStringsArray, ...values: unknown[]): Raw {
  let out = strings[0] ?? "";
  values.forEach((v, i) => { out += render(v) + (strings[i + 1] ?? ""); });
  return new Raw(out);
}
