// The icon button the cockpit's snippets have, for code in a static page.
// Where the clipboard is refused, the code is selected for Ctrl+C instead.
const SVG = "http://www.w3.org/2000/svg";

const icon = (copied: boolean) => {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  const shapes: [string, Record<string, string>][] = copied
    ? [["path", { d: "M3 8.5l3 3 7-7" }]]
    : [
        ["rect", { x: "5", y: "5", width: "9", height: "9" }],
        ["path", { d: "M11 5V2H2v9h3" }],
      ];
  for (const [name, attributes] of shapes) {
    const shape = document.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attributes)) {
      shape.setAttribute(key, value);
    }
    svg.append(shape);
  }
  return svg;
};

/** Wraps the code in a `.code` box with a `.copy` button in its corner. */
export function addCopyButton(pre: HTMLPreElement): void {
  const wrap = document.createElement("div");
  wrap.className = "code";
  pre.before(wrap);
  wrap.append(pre);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "copy";
  button.setAttribute("aria-label", "Copy");
  button.title = "Copy";
  button.append(icon(false));
  const status = document.createElement("span");
  status.className = "hidden";
  status.setAttribute("aria-live", "polite");
  button.append(status);
  let timer: number | undefined;
  const show = (words: string, copied: boolean) => {
    status.textContent = words;
    button.firstElementChild?.replaceWith(icon(copied));
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      status.textContent = "";
      button.firstElementChild?.replaceWith(icon(false));
    }, 2000);
  };
  const select = () => {
    window.getSelection()?.selectAllChildren(pre);
    show("Selected: press Ctrl+C", false);
  };
  button.addEventListener("click", () => {
    const text = pre.textContent ?? "";
    if (navigator.clipboard) {
      navigator.clipboard
        .writeText(text)
        .then(() => show("Copied", true), select);
    } else {
      select();
    }
  });
  wrap.append(button);
}
