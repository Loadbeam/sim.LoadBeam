// Colours code samples when a page is built, so pages ship no highlighter.
// Every character of the input comes out once, escaped, in order: the copy
// buttons read textContent, and a test holds the output to that.

/** @typedef {[string | null, string]} Token A class name, or none, and its text. */

const ESCAPES = new Map([
  ["&", "&amp;"],
  ["<", "&lt;"],
  [">", "&gt;"],
  ['"', "&quot;"],
  ["'", "&#39;"],
]);
const UNESCAPES = new Map([...ESCAPES].map(([char, entity]) => [entity, char]));

/** @param {string} text */
export function escapeHtml(text) {
  return text.replace(/[&<>"']/g, (char) => ESCAPES.get(char) ?? char);
}

/** @param {string} html */
export function unescapeHtml(html) {
  return html.replace(
    /&(?:amp|lt|gt|quot|#39);/g,
    (entity) => UNESCAPES.get(entity) ?? entity,
  );
}

/**
 * Splits text with one sticky pattern whose named groups are the classes.
 * Text no group matches stays plain.
 * @param {string} text
 * @param {RegExp} pattern a sticky pattern of named groups
 * @returns {Token[]}
 */
function scan(text, pattern) {
  /** @type {Token[]} */
  const tokens = [];
  let plain = "";
  let at = 0;
  while (at < text.length) {
    pattern.lastIndex = at;
    const match = pattern.exec(text);
    const name = match?.groups
      ? Object.keys(match.groups).find(
          (key) => match.groups?.[key] !== undefined,
        )
      : undefined;
    if (!match || !name || match[0] === "") {
      plain += text[at];
      at += 1;
      continue;
    }
    if (plain) tokens.push([null, plain]);
    plain = "";
    tokens.push([name, match[0]]);
    at += match[0].length;
  }
  if (plain) tokens.push([null, plain]);
  return tokens;
}

const LITERAL = /^(?:-?\d+(?:\.\d+)?|true|false|null)$/;

/**
 * Where a YAML comment starts: a # at the start or after a space, outside
 * quotes. The length of the text when there is none.
 * @param {string} text
 */
function commentStart(text) {
  let quote = "";
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quote) {
      if (char === "\\" && quote === '"') i += 1;
      else if (char === quote) quote = "";
    } else if (char === '"' || char === "'") quote = char;
    else if (char === "#" && (i === 0 || /\s/.test(text[i - 1] ?? ""))) {
      return i;
    }
  }
  return text.length;
}

/** @param {string} line @returns {Token[]} */
function yamlLine(line) {
  const key = line.match(/^(\s*(?:- +)?)([\w$./-]+|"[^"]*")(:)(?=\s|$)/);
  /** @type {Token[]} */
  const tokens = [];
  let rest = line;
  if (key) {
    tokens.push(
      [null, key[1] ?? ""],
      ["key", key[2] ?? ""],
      [null, key[3] ?? ""],
    );
    rest = line.slice(key[0].length);
  }
  const space = rest.match(/^\s*/)?.[0] ?? "";
  const after = rest.slice(space.length);
  const cut = commentStart(after);
  const body = after.slice(0, cut).replace(/\s+$/, "");
  const comment = after.slice(body.length);
  tokens.push([null, space]);
  if (LITERAL.test(body)) tokens.push(["literal", body]);
  else
    tokens.push(
      ...scan(
        body,
        /(?<string>"(?:[^"\\]|\\.)*"|'[^']*')|(?<variable>\$\{\{.*?\}\}|\$\{[^}]*\})/y,
      ),
    );
  if (comment) {
    const lead = comment.match(/^\s*/)?.[0] ?? "";
    tokens.push([null, lead], ["comment", comment.slice(lead.length)]);
  }
  return tokens;
}

/** @param {string} line @returns {Token[]} */
function shellLine(line) {
  /** @type {Token[]} */
  const tokens = [];
  let command = true;
  for (const [name, text] of scan(
    line,
    /(?<comment>(?<=^|\s)#.*)|(?<string>"(?:[^"\\]|\\.)*"|'[^']*')|(?<variable>\$\{[^}]*\}|\$\w+)|(?<operator>&&|\|\||[|;])|(?<flag>(?<=^|\s)--?[\w-]+)|(?<word>[^\s"'|;&$]+)/y,
  )) {
    if (name === "word") {
      tokens.push([command ? "command" : null, text]);
      command = false;
    } else {
      tokens.push([name, text]);
      if (name === "operator") command = true;
    }
  }
  return tokens;
}

/** @param {string} code @returns {Token[]} */
function json(code) {
  return scan(
    code,
    /(?<key>"(?:[^"\\]|\\.)*"(?=\s*:))|(?<string>"(?:[^"\\]|\\.)*")|(?<literal>-?\b\d+(?:\.\d+)?\b|\btrue\b|\bfalse\b|\bnull\b)/y,
  );
}

/** @param {string} code @returns {Token[]} */
function groovy(code) {
  return scan(
    code,
    /(?<comment>\/\/.*)|(?<string>"(?:[^"\\]|\\.)*"|'[^']*')|(?<literal>\b(?:true|false|null)\b)/y,
  );
}

/** @param {(line: string) => Token[]} each @returns {(code: string) => Token[]} */
const byLine = (each) => (code) =>
  code.split("\n").flatMap((line, index) => {
    /** @type {Token[]} */
    const start = index ? [[null, "\n"]] : [];
    return [...start, ...each(line)];
  });

const LANGUAGES = new Map([
  ["yaml", byLine(yamlLine)],
  ["yml", byLine(yamlLine)],
  ["sh", byLine(shellLine)],
  ["shell", byLine(shellLine)],
  ["json", json],
  ["groovy", groovy],
]);

/**
 * Escaped HTML for a code sample, with a span round each token. A language
 * this does not know comes back escaped and plain.
 * @param {string} code
 * @param {string | undefined} language
 */
export function highlight(code, language) {
  const tokenize = language ? LANGUAGES.get(language) : undefined;
  if (!tokenize) return escapeHtml(code);
  return tokenize(code)
    .filter(([, text]) => text !== "")
    .map(([name, text]) =>
      name && name !== "word" && name !== "operator"
        ? `<span class="tok-${name}">${escapeHtml(text)}</span>`
        : escapeHtml(text),
    )
    .join("");
}
