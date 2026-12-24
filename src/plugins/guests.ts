import { GUEST, type PartDef } from "../vessel/catalog";
import { readModules } from "../modules";
import { keepFile, readPart } from "../vessel/partFile";
import { withFill, withHolds } from "../vessel/versions";
import { whole, type PartFile } from "../vessel/partChanges";
import { sourceOf } from "./parts";
import { hostedData, isActive } from "./manifests";
import { REGISTRY } from "./modRegistry";

/**
 * The parts of every mod in our registry, also while it is off here: other players' ships may have them, and they are
 * drawn as they are. They go in a table of their own (GUEST) that only the page has: the builder doesn't list them, and
 * nothing here is simulated. What a part's modules would do is left out, since that code isn't running.
 */
const files = {
  ...import.meta.glob<unknown>("/plugins/*/parts/*.json", {
    eager: true,
    import: "default",
  }),
  ...hostedData("parts"),
};
/** The modules there are here; the part is drawn without the rest. */
const known = (raw: any) => {
  if (
    !raw?.modules ||
    typeof raw.modules !== "object" ||
    Array.isArray(raw.modules)
  )
    return raw;
  return {
    ...raw,
    modules: Object.fromEntries(
      Object.entries(raw.modules).filter(([k, v]) => {
        const bad: string[] = [];
        readModules({ [k]: v }, bad);
        return !bad.length;
      }),
    ),
  };
};

const find = (id: string): PartFile | undefined => {
  const [plugin, ...rest] = id.split(".");
  const path = `/plugins/${plugin}/parts/${rest.join(".")}.json`;
  return (
    sourceOf(id) ??
    (Object.hasOwn(files, path)
      ? { id, value: files[path], plugin, path }
      : undefined)
  );
};
export const guestParts: PartDef[] = [];
for (const [path, raw] of Object.entries(files)) {
  const [, , plugin, , file] = path.split("/");
  if (!REGISTRY.has(plugin) || isActive(plugin)) continue;
  const id = `${plugin}.${file.replace(/\.[^.]+$/, "")}`;
  try {
    const file = whole({ id, value: raw, plugin, path }, find).value;
    const value = withHolds(withFill(known(file)));
    const d = readPart(value, id, plugin);
    keepFile(id, value, plugin);
    GUEST.set(id, d);
    guestParts.push(d);
  } catch (e) {
    console.warn(
      `${path}: ${(e as Error).message}. It is drawn as a plain part for other players.`,
    );
  }
}
