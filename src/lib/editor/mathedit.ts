// Editor visual de fórmulas (MathLive), al estilo Mathcha: clic en una fórmula dibujada o Ctrl+M.
import { MathfieldElement } from "mathlive";
import { EditorSelection, Prec, StateEffect, StateField, type Extension } from "@codemirror/state";
import { EditorView, keymap, showTooltip, type Tooltip } from "@codemirror/view";
import { findMath, getMathMacros, type MathRange } from "./math";

MathfieldElement.fontsDirectory = null; // las fuentes KaTeX ya las carga katex.min.css
MathfieldElement.soundsDirectory = null;

/** Abre el editor sobre una fórmula existente (con `inner`) o, sin `inner`, para insertar una nueva en `from`. */
export const editMath = StateEffect.define<MathRange | null>({
  map: (r, ch) =>
    r && {
      ...r,
      from: ch.mapPos(r.from),
      to: ch.mapPos(r.to),
      inner: r.inner && [ch.mapPos(r.inner[0]), ch.mapPos(r.inner[1])],
    },
});

function commit(view: EditorView, range: MathRange, tex: string) {
  if (range.inner) {
    const [a, b] = range.inner;
    const after = range.to + tex.length - (b - a);
    view.dispatch({ changes: { from: a, to: b, insert: tex }, selection: EditorSelection.cursor(after), effects: editMath.of(null), userEvent: "input.math" });
  } else {
    const insert = range.display ? `\\[${tex}\\]` : `$${tex}$`;
    view.dispatch({ changes: { from: range.from, insert }, selection: EditorSelection.cursor(range.from + insert.length), effects: editMath.of(null), userEvent: "input.math" });
  }
}

function tooltip(range: MathRange): Tooltip {
  return {
    pos: range.from,
    above: false,
    create(view) {
      const dom = document.createElement("div");
      dom.className = "cm-math-editor";
      const mf = new MathfieldElement();
      mf.value = range.inner ? view.state.sliceDoc(range.inner[0], range.inner[1]) : "";
      mf.mathVirtualKeyboardPolicy = "manual";
      let done = false;
      const close = (tex: string | null) => {
        if (done) return;
        done = true;
        if (tex === null) view.dispatch({ effects: editMath.of(null) });
        else commit(view, range, tex);
        // Después del evento: si no, el Enter que guarda también llega al editor como salto de línea.
        setTimeout(() => view.focus());
      };
      // `change` = Enter o perder el foco con el valor cambiado.
      mf.addEventListener("change", () => close(mf.value.trim() ? mf.value : null));
      mf.addEventListener(
        "keydown",
        (e) => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          close(null);
        },
        { capture: true },
      );
      const hint = document.createElement("div");
      hint.className = "cm-math-editor-hint";
      hint.textContent = "Enter guarda · Esc cancela · / fracción · \\ comando LaTeX";
      dom.append(mf, hint);
      const mount = () => {
        // Las macros del preámbulo (\R, \sen...) se ven igual que en la vista previa; MathLive solo las acepta montado.
        const own = Object.entries(getMathMacros()).map(([k, v]) => [k.slice(1), v]);
        mf.macros = { ...mf.macros, ...Object.fromEntries(own) };
        mf.focus();
      };
      return { dom, mount };
    },
  };
}

const editorField = StateField.define<{ range: MathRange; tooltip: Tooltip } | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(editMath)) return e.value && { range: e.value, tooltip: tooltip(e.value) };
    // Cualquier otra edición o clic en el texto cierra el editor sin guardar.
    if (!value || tr.docChanged || tr.selection) return null;
    return value;
  },
  provide: (f) => showTooltip.from(f, (v) => v?.tooltip ?? null),
});

/** Ctrl+M: editar la fórmula bajo el cursor o insertar una nueva. */
function openAtCursor(view: EditorView): boolean {
  const sel = view.state.selection.main;
  const found = sel.empty ? findMath(view.state, sel.head) : null;
  if (found && !found.inner) return false; // entornos: se editan como código
  view.dispatch({ effects: editMath.of(found ?? { from: sel.from, to: sel.from, tex: "", display: false }) });
  return true;
}

export const mathEditor: Extension = [
  editorField,
  Prec.high(keymap.of([{ key: "Mod-m", run: openAtCursor }])),
  // Ctrl+Shift+M es la paleta de símbolos (App.svelte): que CodeMirror no la tome por Ctrl+M (p. ej. con Bloq Mayús).
  Prec.highest(EditorView.domEventHandlers({ keydown: (e) => e.code === "KeyM" && e.shiftKey && (e.ctrlKey || e.metaKey) })),
  EditorView.baseTheme({
    ".cm-math-editor": { padding: "8px", minWidth: "320px", maxWidth: "640px" },
    ".cm-math-editor math-field": { display: "block", width: "100%", fontSize: "1.25em" },
    ".cm-math-editor-hint": { marginTop: "6px", fontSize: "var(--fs-xs)", color: "var(--text-muted)" },
  }),
];
