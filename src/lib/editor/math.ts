// Vista previa de fórmulas con KaTeX: al poner el cursor (o el ratón) sobre matemáticas.
import katex from "katex";
import { editMath } from "./mathedit";
import "katex/dist/katex.min.css";
import { RangeSetBuilder, StateField, type EditorState, type Extension } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, hoverTooltip, showTooltip, type DecorationSet, type Tooltip } from "@codemirror/view";

export interface MathRange {
  from: number;
  to: number;
  tex: string;
  display: boolean;
  /** Contenido sin delimitadores; solo en $, \[, \( (los entornos se traducen para KaTeX y no se pueden reescribir). */
  inner?: [number, number];
}

/** Entornos matemáticos y cómo traducirlos a algo que KaTeX entienda. */
const ENVS: Record<string, string | null> = {
  equation: null,
  displaymath: null,
  math: null,
  align: "aligned",
  flalign: "aligned",
  alignat: "aligned",
  gather: "gathered",
  multline: "gathered",
  eqnarray: "array",
};
const ENV_NAMES = Object.keys(ENVS).flatMap((e) => [e, `${e}*`]);
const ENV_RE = new RegExp(`\\\\(begin|end)\\{(${ENV_NAMES.map((e) => e.replace("*", "\\*")).join("|")})\\}`, "g");
const WINDOW = 6000;

let macros: Record<string, string> = {};

/** Macros del documento (\newcommand, \DeclareMathOperator...) para que KaTeX las conozca. */
export function setMathMacros(m: Record<string, string>) {
  macros = m;
}

export function getMathMacros(): Record<string, string> {
  return macros;
}

/** Contenido de un grupo `{...}` balanceado que empieza en `start` (posición de `{`). */
function group(text: string, start: number): [string, number] | null {
  if (text[start] !== "{") return null;
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (c === "\\") i++;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return [text.slice(start + 1, i), i + 1];
  }
  return null;
}

export function parseMacros(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /\\(?:re)?newcommand\*?\s*\{?\\([A-Za-z]+)\}?\s*(?:\[(\d)\])?\s*(?:\[[^\]]*\])?\s*(?=\{)|\\DeclareMathOperator\*?\s*\{\\([A-Za-z]+)\}\s*(?=\{)|\\def\s*\\([A-Za-z]+)\s*(?:#\d)*\s*(?=\{)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const body = group(text, re.lastIndex);
    if (!body) continue;
    if (m[1]) out[`\\${m[1]}`] = body[0];
    else if (m[3]) out[`\\${m[3]}`] = `\\operatorname{${body[0]}}`;
    else if (m[4]) out[`\\${m[4]}`] = body[0];
    re.lastIndex = body[1];
  }
  return out;
}

function toKatex(env: string, body: string): string {
  const base = env.replace("*", "");
  let content = body
    .replace(/\\label\s*\{[^}]*\}/g, "")
    .replace(/\\(nonumber|notag)\b/g, "")
    .replace(/\\tag\*?\s*\{[^}]*\}/g, "");
  if (base === "alignat") content = content.replace(/^\s*\{\d+\}/, "");
  const target = ENVS[base];
  if (!target) return content;
  if (target === "array") return `\\begin{array}{rcl}${content}\\end{array}`;
  return `\\begin{${target}}${content}\\end{${target}}`;
}

/** Entornos matemáticos completos de `doc` (que empieza en `offset`), en orden. */
function* envs(doc: string, offset: number): Generator<MathRange> {
  let open: { env: string; at: number; inner: number } | null = null;
  const re = new RegExp(ENV_RE);
  let m: RegExpExecArray | null;
  while ((m = re.exec(doc))) {
    const at = offset + m.index;
    if (m[1] === "begin") open = { env: m[2], at, inner: at + m[0].length };
    else if (open && m[2] === open.env) {
      yield { from: open.at, to: at + m[0].length, tex: toKatex(open.env, doc.slice(open.inner - offset, at - offset)), display: true };
      open = null;
    }
  }
}

/** \[...\], $$...$$, \(...\) y $...$ de `doc` (que empieza en `offset`), en orden. */
function* delimited(doc: string, offset: number): Generator<MathRange> {
  let i = 0;
  while (i < doc.length) {
    const c = doc[i];
    if (c === "%") {
      const nl = doc.indexOf("\n", i);
      if (nl < 0) break;
      i = nl + 1;
      continue;
    }
    let open = "";
    let close = "";
    if (c === "\\" && (doc[i + 1] === "[" || doc[i + 1] === "(")) {
      open = doc.slice(i, i + 2);
      close = doc[i + 1] === "[" ? "\\]" : "\\)";
    } else if (c === "\\") {
      i += 2;
      continue;
    } else if (c === "$") {
      open = doc[i + 1] === "$" ? "$$" : "$";
      close = open;
    }
    if (!open) {
      i++;
      continue;
    }
    // Busca el cierre saltando escapes.
    let j = i + open.length;
    let end = -1;
    while (j < doc.length) {
      if (doc[j] === "\\" && doc.slice(j, j + close.length) !== close) {
        j += 2;
        continue;
      }
      if (doc.startsWith(close, j)) {
        end = j;
        break;
      }
      // Las fórmulas en línea no cruzan párrafos.
      if (open === "$" && doc[j] === "\n" && doc[j + 1] === "\n") break;
      j++;
    }
    if (end < 0) {
      i += open.length;
      continue;
    }
    const stop = end + close.length;
    yield { from: offset + i, to: offset + stop, tex: doc.slice(i + open.length, end), display: open === "$$" || open === "\\[", inner: [offset + i + open.length, offset + end] };
    i = stop;
  }
}

/** Primera fórmula que contiene `pos`; corta en cuanto las fórmulas empiezan después. */
function containing(it: Iterable<MathRange>, pos: number): MathRange | null {
  for (const r of it) {
    if (r.from > pos) break;
    if (pos <= r.to) return r;
  }
  return null;
}

/** Todas las fórmulas no vacías de `text` (que empieza en `offset`); los entornos ganan a `$` solapados. */
export function scanMath(text: string, offset: number): MathRange[] {
  const out = [...envs(text, offset)];
  for (const r of delimited(text, offset)) if (!out.some((e) => r.from < e.to && e.from < r.to)) out.push(r);
  return out.filter((r) => r.tex.trim()).sort((a, b) => a.from - b.from);
}



export function findMath(state: EditorState, pos: number): MathRange | null {
  // Solo una ventana alrededor del cursor: barato incluso en documentos grandes.
  const from = Math.max(0, pos - WINDOW);
  // Empezar el escaneo de $ en un inicio de línea evita desfasar los pares.
  const start = state.doc.lineAt(from).from;
  const to = Math.min(state.doc.length, pos + WINDOW);
  const text = state.sliceDoc(start, to);
  const found = containing(envs(text, start), pos) ?? containing(delimited(text, start), pos);
  return found && found.tex.trim() ? found : null;
}

function render(range: MathRange, tag = "div", cls = "cm-math-preview"): HTMLElement {
  const dom = document.createElement(tag);
  dom.className = cls;
  katex.render(range.tex, dom, {
    displayMode: range.display,
    throwOnError: false,
    strict: "ignore",
    trust: false,
    macros: { ...macros },
  });
  return dom;
}

function tooltipFor(range: MathRange): Tooltip {
  return { pos: range.to, above: false, strictSide: false, arrow: true, create: () => ({ dom: render(range) }) };
}

const cursorMath = (enabled: () => boolean) =>
  StateField.define<{ range: MathRange; tooltip: Tooltip } | null>({
    create: () => null,
    update(value, tr) {
      if (!tr.docChanged && !tr.selection) return value;
      const sel = tr.state.selection.main;
      if (!enabled() || !sel.empty) return null;
      const range = findMath(tr.state, sel.head);
      if (!range) return null;
      // Mismo contenido: reutilizar el tooltip para no re-renderizar.
      if (value && value.range.tex === range.tex && value.range.from === range.from) return value;
      return { range, tooltip: tooltipFor(range) };
    },
    provide: (f) => showTooltip.from(f, (v) => v?.tooltip ?? null),
  });

class MathWidget extends WidgetType {
  constructor(readonly range: MathRange) {
    super();
  }
  eq(other: MathWidget) {
    return other.range.tex === this.range.tex && other.range.display === this.range.display;
  }
  toDOM(view: EditorView) {
    const dom = render(this.range, "span", this.range.display ? "cm-math-inline cm-math-block" : "cm-math-inline");
    dom.addEventListener("mousedown", (e) => {
      // El widget puede reutilizarse tras otras ediciones: buscar la fórmula en su posición actual.
      const range = findMath(view.state, view.posAtDOM(dom));
      if (e.button !== 0 || e.altKey || !range?.inner) return; // Alt+clic (o entornos): ver el código
      e.preventDefault();
      view.dispatch({ effects: editMath.of(range) });
    });
    return dom;
  }
  ignoreEvent() {
    return false; // el clic llega al editor y coloca el cursor, que revela el código
  }
}

/** Fórmulas dibujadas en el propio texto (modo apuntes); la que toca el cursor o la selección se ve como código. */
const inlineMath = (enabled: () => boolean) => {
  const build = (state: EditorState, ranges: MathRange[]): DecorationSet => {
    if (!enabled()) return Decoration.none;
    const sel = state.selection.ranges;
    const b = new RangeSetBuilder<Decoration>();
    for (const r of ranges) {
      if (sel.some((s) => s.from <= r.to && s.to >= r.from)) continue;
      b.add(r.from, r.to, Decoration.replace({ widget: new MathWidget(r) }));
    }
    return b.finish();
  };
  // shortcut: escanea el documento entero en cada cambio; si pesa en documentos enormes, limitar al viewport.
  return StateField.define<{ ranges: MathRange[]; deco: DecorationSet }>({
    create(state) {
      const ranges = scanMath(state.doc.toString(), 0);
      return { ranges, deco: build(state, ranges) };
    },
    update(value, tr) {
      if (!tr.docChanged && !tr.selection) return value;
      const ranges = tr.docChanged ? scanMath(tr.state.doc.toString(), 0) : value.ranges;
      return { ranges, deco: build(tr.state, ranges) };
    },
    provide: (f) => [EditorView.decorations.from(f, (v) => v.deco), EditorView.atomicRanges.from(f, (v) => () => v.deco)],
  });
};

export function mathPreview(enabled: () => boolean, inline: () => boolean): Extension {
  return [
    cursorMath(enabled),
    inlineMath(inline),
    hoverTooltip(
      (view, pos) => {
        // Con las fórmulas ya dibujadas en el texto, el tooltip al pasar el ratón sobra.
        if (!enabled() || inline()) return null;
        const range = findMath(view.state, pos);
        const head = view.state.selection.main.head;
        // Si el cursor ya está dentro, ya se muestra la vista previa.
        if (!range || (head >= range.from && head <= range.to)) return null;
        return { ...tooltipFor(range), pos: range.from, end: range.to, above: true };
      },
      { hoverTime: 350 },
    ),
    EditorView.baseTheme({
      ".cm-math-preview": {
        padding: "8px 14px",
        maxWidth: "640px",
        overflowX: "auto",
        fontSize: "1.15em",
        color: "var(--text-strong)",
      },
      ".cm-math-preview .katex-display": { margin: "0" },
      ".cm-math-inline": {
        cursor: "pointer",
        color: "var(--text-strong)",
        fontSize: "1.1em",
        padding: "0 2px",
        borderRadius: "var(--radius-sm)",
        transition: "background var(--duration) var(--ease)",
      },
      ".cm-math-inline:hover": { background: "var(--bg-hover)" },
      ".cm-math-block": {
        display: "block",
        textAlign: "center",
        fontSize: "1.2em",
        padding: "10px 8px",
        margin: "2px 0",
        borderRadius: "var(--radius)",
        overflowX: "auto",
        overflowY: "hidden",
      },
      ".cm-math-block .katex-display": { margin: "0" },
      ".cm-math-inline .katex-error": { color: "var(--danger)", fontFamily: "var(--font-mono)", fontSize: "0.85em" },
    }),
  ];
}
