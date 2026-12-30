// loadbeam explain: what a setting means, in the terminal. Everything comes
// from SETTINGS, so it matches what the stack file accepts.
import { COUNTRIES } from "@loadbeam/engine/scenarios/countries.ts";
import {
  didYouMean,
  findSetting,
  SECTIONS,
  SETTINGS,
  type Setting,
} from "./settings.ts";

/** Words wrapped to a terminal's usual width, each line indented. */
function wrap(text: string, indent: string, width = 76): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    if (line && indent.length + line.length + 1 + word.length > width) {
      lines.push(indent + line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(indent + line);
  return lines;
}

/** The locations customers can be in, by the name a stack file uses. */
export const LOCATIONS = Object.entries(COUNTRIES).map(([id, { name }]) => ({
  id,
  name,
}));

function one(setting: Setting): string {
  const rows: [string, string | undefined][] = [
    ["AWS name", setting.aws],
    ["Terraform", setting.terraform],
    ["Values", setting.values],
    ["Default", setting.default],
  ];
  const out = [
    `${setting.path}: ${setting.label}`,
    ...wrap(setting.help, "  "),
    "",
    ...rows
      .filter((row): row is [string, string] => row[1] !== undefined)
      .map(([name, value]) => `  ${name.padEnd(10)} ${value}`),
  ];
  if (setting.path === "load.shares") {
    out.push(
      "",
      `  ${LOCATIONS.length} customer locations, by the name to write for country:`,
    );
    for (const { id, name } of LOCATIONS) {
      out.push(`    ${id.padEnd(22)} ${name}`);
    }
  }
  if (setting.related && setting.related.length > 0) {
    out.push("", `  Related: ${setting.related.join(", ")}`);
  }
  return `${out.join("\n")}\n`;
}

function section(name: string, label: string): string {
  const inside = SETTINGS.filter(({ path }) => path.startsWith(`${name}.`));
  const width =
    Math.max(...inside.map(({ path }) => path.length)) - name.length;
  const out = [
    `${name}: ${label}`,
    "",
    ...inside.map(
      ({ path, label: what, values }) =>
        `  ${path.slice(name.length + 1).padEnd(width)}  ${what}: ${values}`,
    ),
    "",
    `Run loadbeam explain ${name}.<setting> for more, or loadbeam help for the commands.`,
  ];
  return `${out.join("\n")}\n`;
}

function sections(): string {
  const width = Math.max(...SECTIONS.map(({ name }) => name.length));
  return `${[
    "A stack file has these sections:",
    "",
    ...SECTIONS.map(({ name, label }) => `  ${name.padEnd(width)}  ${label}`),
    "",
    "Run loadbeam explain <section> to list its settings, or",
    "loadbeam explain <section>.<setting> for one. loadbeam help lists",
    "the commands.",
  ].join("\n")}\n`;
}

/** For scripts and agents: the same as the text, as data. */
function asJson(setting: Setting): object {
  return {
    path: setting.path,
    label: setting.label,
    help: setting.help,
    aws: setting.aws ?? null,
    terraform: setting.terraform ?? null,
    values: setting.values,
    default: setting.default ?? null,
    ...(setting.kind === "number"
      ? { min: setting.min, max: setting.max, whole: setting.whole }
      : {}),
    ...(setting.kind === "choice" ? { choices: setting.choices } : {}),
    ...(setting.path === "load.shares"
      ? {
          locations: LOCATIONS,
          // Its 0.12 name, kept for one minor release as renames are.
          places: LOCATIONS,
        }
      : {}),
    related: setting.related ?? [],
  };
}

/** What explain prints, or why it cannot. */
export function explain(
  name: string | undefined,
  json: boolean,
): { text: string } | { problem: string } {
  if (name === undefined) {
    return {
      text: json
        ? `${JSON.stringify({ sections: SECTIONS }, null, 2)}\n`
        : sections(),
    };
  }
  const part = SECTIONS.find((each) => each.name === name);
  const setting = findSetting(name);
  if (part && !setting) {
    const inside = SETTINGS.filter(({ path }) => path.startsWith(`${name}.`));
    return {
      text: json
        ? `${JSON.stringify({ section: part.name, label: part.label, settings: inside.map(asJson) }, null, 2)}\n`
        : section(part.name, part.label),
    };
  }
  if (!setting) {
    return {
      problem: `A stack file has no setting ${name}.${didYouMean(name)}`,
    };
  }
  // Found by its AWS name: say what the file calls it first.
  const lead =
    setting.path === name || json
      ? ""
      : `${name} is ${setting.path} in a stack file.\n\n`;
  return {
    text: json
      ? `${JSON.stringify(asJson(setting), null, 2)}\n`
      : `${lead}${one(setting)}`,
  };
}
