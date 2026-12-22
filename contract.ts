import {
  arr,
  bool,
  editor,
  EpochMs,
  int,
  listOf,
  method,
  nullable,
  obj,
  str,
  type Static,
} from "@earendil-works/pi-roam/v1";
import { marginalia } from "./plugin.ts";

export const messages = marginalia.messages({
  en: {
    title: "Marginalia",
    library: "Manuscript library",
    write: "Manage my manuscripts",
    bad: "Could not save this manuscript. Check the title and content.",
  },
});
export const Id = str({ min: 1, max: 64 });
export const Title = str({ min: 1, max: 160 });
export const Collection = str({ max: 80 });
export const Body = str({ min: 1, max: 2 * 1024 * 1024 });
const revision = int({ min: 1 });
export const Entry = obj({
  id: Id,
  title: Title,
  collection: Collection,
  favourite: bool(),
  archived: bool(),
  revision,
  modified: EpochMs,
});
export type Entry = Static<typeof Entry>;
export const Manuscript = obj({ entry: Entry, body: Body });
export type Manuscript = Static<typeof Manuscript>;
export const createFields = { title: Title, collection: Collection, body: Body };
export const saveFields = { id: Id, revision, body: Body };
export const editFields = {
  id: Id,
  revision,
  title: Title,
  collection: Collection,
  favourite: bool(),
  archived: bool(),
};
const ReviewInput = obj({
  id: Id,
  revision,
  range: nullable(obj({ from: int({ min: 0 }), to: int({ min: 1 }) })),
  passages: arr(str({ max: 24000 }), { max: 400 }),
  focus: arr(str({ max: 40 }), { max: 6 }),
  question: str({ max: 600 }),
});
const ReviewOutput = obj({
  error: str(),
  notes: arr(obj({ passage: int({ min: 1 }), comment: str({ max: 700 }) })),
  withheld: int({ min: 0 }),
});
const DiscussInput = obj({ id: Id, note: int({ min: 1 }), question: str({ min: 1, max: 1500 }) });
const DiscussOutput = obj({ error: str(), reply: str({ max: 1200 }), about: str() });
// Only the signed-in person's own shelf. No agent tick, prompt or worker tools.
export const Library = marginalia.thing("library", {
  version: 1,
  seed: { name: "Marginalia", input: {} },
  input: obj({}),
  state: { entries: listOf(Entry) },
  methods: {
    review: method(ReviewInput, ReviewOutput),
    discuss: method(DiscussInput, DiscussOutput),
    create: method(obj(createFields), Entry),
    open: method(obj({ id: Id }), nullable(Manuscript)),
    save: method(obj(saveFields), nullable(Entry)),
    edit: method(obj(editFields), nullable(Entry)),
  },
  ticks: {
    write: {
      label: messages.message("write"),
      for: "people",
      atLeast: editor,
      gives: ["entries", "open", "create", "save", "edit", "review", "discuss"],
    },
  },
});
