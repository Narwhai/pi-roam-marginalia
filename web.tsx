import { defineFacet, idOf, PI_WORKSPACE, Translations, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
  appView,
  AppsIcon,
  thingPage,
  useThing,
  useThings,
  useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { homePart } from "@earendil-works/pi-roam/v1/web/home";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { Library, messages } from "./contract.ts";
import { marginalia } from "./plugin.ts";
import { MarginaliaTile } from "./home-tile.tsx";
import { LibraryApp } from "./library.tsx";

function AtRoot({ pi }: { pi: WorkspaceId }) {
  const listed = useThings(pi, { kind: Library, from: "here" });
  const row = listed.kind === "ready" ? listed.rows[0] : undefined;
  const hold = useThing(Library, pi, row ? idOf(Library, row) : undefined, [
    "entries",
    "folders",
    "links",
  ] as const);
  const device = useThings(pi, { kind: ThisDevice, from: "here" });
  const machine = device.kind === "ready" && device.rows[0] ? idOf(ThisDevice, device.rows[0]) : undefined;
  if (listed.kind === "loading" || (row && hold.kind === "loading")) return <p>Opening library…</p>;
  if (hold.kind === "failed") return <p role="alert">{hold.error}</p>;
  if (hold.kind !== "ready" || !hold.held.can.write)
    return <p>Marginalia requires Editor access in Global.</p>;
  const { entries, folders, links } = hold.held.data;
  return (
    <LibraryApp
      held={hold.held}
      access={hold.held.can.write}
      rows={entries.rows}
      folders={folders.rows}
      links={links.rows}
      place={machine && { workspace: pi, machine }}
    />
  );
}
function App() {
  const root = useWorkspace(PI_WORKSPACE, ["info"] as const);
  if (root.kind === "loading") return null;
  if (root.kind !== "ready" || !root.held.data.info.present) return <p>Global is not available.</p>;
  return <AtRoot pi={root.held.data.info.workspace} />;
}
export default defineFacet((_host, self) => {
  homePart(self, { slot: "tile", part: marginalia.id("tile"), component: MarginaliaTile });
  self.contribute(Translations, messages.translations);
  thingPage(self, Library, { title: messages.message("library"), icon: AppsIcon, views: [] });
  appView(self, {
    id: marginalia.app("app"),
    title: messages.message("title"),
    icon: AppsIcon,
    component: App,
  });
});
