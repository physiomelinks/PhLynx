/**
 * Keeps a CUFLynx workflow's module files as they were where a CUFLynx export would change only how they're written:
 * a git-tracked working dir then shows the model's changes, not every module rewritten.
 *
 * @typedef {import('../../utils/parameters/parse').Param} Param
 */
import { childElements, parseXml } from "../../utils/xmlDom";
import { closeUnits, extractUnitDefinitions } from "../../utils/units";
import { STANDARD_UNITS } from "../../utils/constants";
import { isIdentityFactor, unitsFactor } from "../math/unitRescale";
import { parseParametersText } from "../../utils/parameters/parse";
import { parametersJson } from "../../utils/parameters/write";

// One <units> definition, by name.
const UNITS_BLOCK = /<units\s+name="([^"]+)"[^>]*?(?:\/>|>[\s\S]*?<\/units>)/g;
const BUILT_IN = new Set(STANDARD_UNITS);
// The interfaces, of CellML 1.1 and 2.0, that let a variable connect outside its component.
const PUBLIC_INTERFACES = new Set([
  "in",
  "out",
  "public",
  "public_and_private",
]);

/**
 * A file's text without its XML declaration, which says nothing compared, and which not every parser takes in single
 * quotes, as CA writes it.
 *
 * @param {string} text
 * @returns {string}
 */
const withoutDeclaration = (text) => text.replace(/^\s*<\?xml[^>]*\?>/, "");

/**
 * An element as compared: its name, its attributes but ids and namespace declarations, its text (a number by value)
 * and its children, whatever the namespaces, prefixes and layout.
 *
 * @param {Element} element
 * @returns {string}
 */
function canonical(element) {
  const attributes = [...element.attributes]
    .filter(
      (attribute) =>
        attribute.localName !== "id" &&
        attribute.prefix !== "xmlns" &&
        attribute.name !== "xmlns",
    )
    .map((attribute) => `${attribute.localName}=${attribute.value}`)
    .sort();
  const children = childElements(element);
  const text = children.length ? "" : element.textContent.trim();
  const value =
    text && Number.isFinite(Number(text)) ? String(Number(text)) : text;
  return `${element.localName}[${attributes.join(",")}](${value}${children.map(canonical).join("")})`;
}

/**
 * A CellML module file's content, by component: its variables (name, units, initial value, and whether public) and its
 * maths and resets, whatever the CellML version, ids and layout.
 *
 * @param {string} text
 * @returns {Map<string, string>|null} Null when it doesn't parse.
 */
function moduleContent(text) {
  const doc =
    typeof text === "string" ? parseXml(withoutDeclaration(text)) : null;
  if (!doc) return null;
  const components = new Map();
  for (const component of childElements(doc.documentElement, "component")) {
    const variables = childElements(component, "variable").map((variable) => {
      const isPublic = PUBLIC_INTERFACES.has(
        variable.getAttribute("public_interface") ??
          variable.getAttribute("interface"),
      );
      return [
        variable.getAttribute("name"),
        variable.getAttribute("units"),
        variable.getAttribute("initial_value") ?? "",
        isPublic,
      ].join("|");
    });
    const rest = childElements(component)
      .filter((child) => child.localName !== "variable")
      .map(canonical);
    components.set(
      component.getAttribute("name"),
      [...variables.sort(), ...rest.sort()].join("\n"),
    );
  }
  return components;
}

/**
 * Whether two CellML module files hold the same components, variables and maths, however they're written.
 *
 * @param {string} before
 * @param {string} after
 * @returns {boolean} False when either doesn't parse.
 */
export function isSameModule(before, after) {
  const a = moduleContent(before);
  const b = moduleContent(after);
  return (
    !!a &&
    !!b &&
    a.size === b.size &&
    [...a].every(([name, content]) => b.get(name) === content)
  );
}

/**
 * The units a CellML file's variables and numbers name.
 *
 * @param {string} text
 * @returns {Set<string>}
 */
function unitsNamedIn(text) {
  const names = new Set();
  const walk = (element) => {
    for (const attribute of element.attributes)
      if (attribute.localName === "units") names.add(attribute.value);
    childElements(element).forEach(walk);
  };
  const doc = parseXml(text);
  if (doc) walk(doc.documentElement);
  return names;
}

/**
 * A module version's units file: the units its math uses, and those they're defined in terms of, from the export's
 * units file. Where the version has a units file, it is kept, with only the units it lacks added and those it defines
 * as another unit replaced.
 *
 * @param {string} math - The version's CellML.
 * @param {string} exported - The export's units file, of every module.
 * @param {string} [existing] - The version's units file in the workflow.
 * @returns {string} `existing` itself when it already defines them all.
 */
export function moduleUnitsText(math, exported, existing) {
  const definitions = extractUnitDefinitions(exported);
  const used = closeUnits(unitsNamedIn(math), (name) => definitions.get(name), {
    skip: (name) => BUILT_IN.has(name),
  }).units;
  const blocks = new Map(
    [...exported.matchAll(UNITS_BLOCK)].map(([block, name]) => [name, block]),
  );
  if (existing === undefined) {
    return exported
      .replace(UNITS_BLOCK, (block, name) => (used.has(name) ? block : ""))
      .replace(/^[ \t]*\r?\n/gm, "");
  }
  const own = extractUnitDefinitions(withoutDeclaration(existing));
  const from = new Map([...definitions, ...own]);
  const isSame = (name) => {
    const factor =
      own.has(name) && unitsFactor(name, name, { from, to: definitions });
    return !!factor && isIdentityFactor(factor);
  };
  const replaced = [...used.keys()].filter(
    (name) => own.has(name) && !isSame(name),
  );
  const added = [...used.keys()].filter((name) => !own.has(name));
  if (!replaced.length && !added.length) return existing;
  const indentOf = (text) => /\n([ \t]*)<units/.exec(text)?.[1];
  const exportedIndent = indentOf(exported) ?? "";
  const indent = indentOf(existing) ?? "  ";
  const block = (name) => reindented(blocks.get(name), exportedIndent, indent);
  const kept = existing.replace(UNITS_BLOCK, (old, name) =>
    replaced.includes(name) ? block(name) : old,
  );
  const tail = added.map((name) => `${indent}${block(name)}\n`).join("");
  return kept.replace(/[ \t]*<\/model>\s*$/, `${tail}</model>\n`);
}

/**
 * A block's lines after its first moved from one indent to another.
 *
 * @param {string} block
 * @param {string} from - The indent its first line had where it was.
 * @param {string} to - The indent its first line has where it goes.
 * @returns {string}
 */
const reindented = (block, from, to) =>
  block
    .split("\n")
    .map((line, i) =>
      i && line.startsWith(from) ? `${to}${line.slice(from.length)}` : line,
    )
    .join("\n");

/** A value as compared: a number by value, a blank as null. */
const comparableValue = (value) =>
  value !== null && value !== "" && Number.isFinite(Number(value))
    ? String(Number(value))
    : value;

/**
 * Whether two entries hold the same value in the same units.
 *
 * @param {Param} a
 * @param {Param} b
 * @returns {boolean}
 */
const isSameValue = (a, b) =>
  comparableValue(a.value) === comparableValue(b.value) && a.units === b.units;

/** An entry as compared, its extra fields in any order. */
const entryKey = (param) =>
  JSON.stringify([
    comparableValue(param.value),
    param.units,
    param.data_reference,
    Object.entries(param.extra).sort(),
  ]);

/**
 * Gives a set's entries in the order the workflow's file has them, new ones last, each entry whose value is unchanged
 * keeping the fields the export doesn't write (such as `origin` and `reason`), and its data reference where the
 * export has none.
 *
 * @param {Map<string, Param>} after
 * @param {Map<string, Param>} before
 * @returns {Map<string, Param>}
 */
function mergeEntries(after, before) {
  const names = [
    ...[...before.keys()].filter((name) => after.has(name)),
    ...[...after.keys()].filter((name) => !before.has(name)),
  ];
  return new Map(
    names.map((name) => {
      const param = after.get(name);
      const old = before.get(name);
      if (!old || !isSameValue(old, param)) return [name, param];
      return [
        name,
        {
          ...param,
          data_reference: param.data_reference || old.data_reference,
          extra: { ...old.extra, ...param.extra },
        },
      ];
    }),
  );
}

/**
 * Whether two sets of entries are the same, in any order.
 *
 * @param {Map<string, Param>} a
 * @param {Map<string, Param>} b
 * @returns {boolean}
 */
const isSameEntries = (a, b) =>
  a.size === b.size &&
  [...a].every(
    ([name, param]) => b.has(name) && entryKey(b.get(name)) === entryKey(param),
  );

/**
 * A parameter set's file text, merged with the workflow's file of it: see mergeEntries.
 *
 * @param {string} text - The set as the export writes it.
 * @param {string} [existing] - The workflow's file of it.
 * @returns {string} `existing` itself when the set holds what it does; `text` when either isn't a module set.
 */
export function parameterSetText(text, existing) {
  if (existing === undefined) return text;
  let before;
  let after;
  try {
    before = parseParametersText(existing);
    after = parseParametersText(text);
  } catch {
    return text;
  }
  if (before.kind !== "module" || after.kind !== "module") return text;
  const merged = {
    globals: mergeEntries(after.globals, before.globals),
    values: mergeEntries(after.values, before.values),
  };
  if (
    isSameEntries(merged.globals, before.globals) &&
    isSameEntries(merged.values, before.values)
  )
    return existing;
  return parametersJson(merged);
}

/**
 * A value with its object keys sorted, for comparing JSON whatever its key order.
 *
 * @param {*} value
 * @returns {*}
 */
const sortedKeys = (value) =>
  Array.isArray(value)
    ? value.map(sortedKeys)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, sortedKeys(value[key])]),
        )
      : value;

/**
 * A module config file's text: the workflow's file itself when its entries are unchanged, otherwise the entries
 * indented as the file was.
 *
 * @param {Object[]} entries
 * @param {{entries: Object[], text: string}} [existing] - The workflow's file, parsed and as written.
 * @returns {string}
 */
export function configText(entries, existing) {
  if (
    existing &&
    JSON.stringify(sortedKeys(entries)) ===
      JSON.stringify(sortedKeys(existing.entries))
  )
    return existing.text;
  const indent = existing ? (/\n([ \t]+)\S/.exec(existing.text)?.[1] ?? 2) : 2;
  return `${JSON.stringify(entries, null, indent)}\n`;
}
