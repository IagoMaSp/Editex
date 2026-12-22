// Plantillas del modo apuntes: un cuaderno (main.tex) con una clase por archivo en clases/.

export const NOTES_DIR = "clases";

/** Preámbulo para apuntes de matemática: teoremas en español y conjuntos numéricos. */
export const NOTEBOOK_TEMPLATE = String.raw`\documentclass[11pt,a4paper]{article}
\usepackage[utf8]{inputenc}
\usepackage[T1]{fontenc}
\usepackage[spanish,es-noshorthands]{babel}
\usepackage{lmodern}
\usepackage[margin=2.5cm]{geometry}
\usepackage{amsmath,amssymb,amsthm,mathtools}
\usepackage{tikz-cd}
\usepackage{hyperref}

\theoremstyle{plain}
\newtheorem{teorema}{Teorema}[section]
\newtheorem{lema}[teorema]{Lema}
\newtheorem{proposicion}[teorema]{Proposición}
\newtheorem{corolario}[teorema]{Corolario}
\theoremstyle{definition}
\newtheorem{definicion}[teorema]{Definición}
\newtheorem{ejemplo}[teorema]{Ejemplo}
\newtheorem{ejercicio}[teorema]{Ejercicio}
\theoremstyle{remark}
\newtheorem*{observacion}{Observación}

\newcommand{\N}{\mathbb{N}}
\newcommand{\Z}{\mathbb{Z}}
\newcommand{\Q}{\mathbb{Q}}
\newcommand{\R}{\mathbb{R}}
\newcommand{\C}{\mathbb{C}}

\title{Apuntes}
\author{}
\date{}

\begin{document}
\maketitle
\tableofcontents

\end{document}
`;

export function noteTemplate(date: Date): string {
  return String.raw`\section{Clase del ${date.toLocaleDateString("es")}}

`;
}

/** `clase-AAAA-MM-DD` en hora local. */
export function noteStem(date: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `clase-${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

/** Añade `\include{path}` antes de `\end{document}`; null si no hay `\end{document}`. */
export function addInclude(main: string, path: string): string | null {
  const line = `\\include{${path}}`;
  if (main.includes(line)) return main;
  const at = main.lastIndexOf("\\end{document}");
  return at < 0 ? null : `${main.slice(0, at)}${line}\n${main.slice(at)}`;
}
