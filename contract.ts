import {
  arr,
  bool,
  editor,
  EpochMs,
  int,
  listOf,
  lit,
  method,
  nul,
  nullable,
  num,
  obj,
  opt,
  str,
  type Static,
  union,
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
/** A model as the Pi CLI names it. Each request names the one the page showed, never a saved choice. */
export const modelFields = { provider: str({ min: 1, max: 80 }), id: str({ min: 1, max: 160 }) };
export const ModelRef = obj(modelFields);
const spent = {
  calls: int({ min: 0 }),
  unfinished: int({ min: 0 }),
  input: int({ min: 0 }),
  output: int({ min: 0 }),
  cost: num(),
};
/** What requests to a model used, added up over `actions` of one kind on one manuscript. */
export const useFields = {
  provider: str(),
  id: str(),
  kind: union([lit("review"), lit("reply"), lit("check")]),
  manuscript: str(),
  at: EpochMs,
  actions: int({ min: 0 }),
  ...spent,
};
export const UseView = obj(useFields);
const ReviewInput = obj({
  model: ModelRef,
  id: Id,
  revision,
  range: nullable(obj({ from: int({ min: 0 }), to: int({ min: 1 }) })),
  passages: arr(str({ max: 24000 }), { max: 400 }),
  focus: arr(str({ max: 40 }), { max: 6 }),
  question: str({ max: 600 }),
  followUp: bool(),
  compare: nullable(Id),
});
const verdict = union([lit("settled"), lit("better"), lit("same"), lit("worse")]);
const OverallView = obj({
  improved: union([lit("yes"), lit("mixed"), lit("no")]),
  intention: union([lit("kept"), lit("shifted"), lit("unclear")]),
  text: str({ max: 1500 }),
});
const ReviewOutput = obj({
  error: str(),
  notes: arr(obj({ passage: int({ min: 1 }), comment: str({ max: 700 }) })),
  followUps: arr(obj({ note: int({ min: 1 }), verdict, comment: str({ max: 700 }), about: str() })),
  overall: nullable(OverallView),
  version: str(),
  withheld: int({ min: 0 }),
  cost: num(),
});
const DiscussInput = obj({
  model: ModelRef,
  id: Id,
  note: int({ min: 1 }),
  question: str({ min: 1, max: 1500 }),
});
const DiscussOutput = obj({ error: str(), reply: str({ max: 1200 }), about: str() });
const RecheckOutput = obj({
  error: str(),
  reply: str({ max: 1200 }),
  about: str(),
  verdict: union([verdict, lit("")]),
});
/** What a review added, and what it said of the whole. */
export const VersionReview = obj({
  scope: union([lit("all"), lit("selection")]),
  notes: int({ min: 0 }),
  followUps: int({ min: 0 }),
  comparedWith: str(),
  overall: nullable(OverallView),
  /** Not known for reviews before v0.6. */
  model: opt(str()),
  cost: opt(num()),
});
/** An unchanging copy of a manuscript: made by each review, or by the writer. */
export const VersionView = obj({
  version: Id,
  at: EpochMs,
  kind: union([lit("review"), lit("saved"), lit("import"), lit("opened"), lit("file"), lit("replaced")]),
  words: int({ min: 0 }),
  review: nullable(VersionReview),
});
/** A folder on this device whose Markdown files the person works on here. */
export const FolderView = obj({ folder: Id, path: str() });
export type FolderView = Static<typeof FolderView>;
/** The file a manuscript is the draft of. `unsaved`: the draft says something the file doesn't yet. */
export const LinkView = obj({ id: Id, path: str(), unsaved: bool() });
export type LinkView = Static<typeof LinkView>;
/** A file's whole text. */
const FileText = str({ max: 400_000 });
const FilePath = str({ min: 1, max: 4096 });
export const PeekOutput = obj({
  /** `closed`: its folder isn't open here, so the file is left alone. */
  kind: union([lit("same"), lit("changed"), lit("missing"), lit("closed"), lit("failed")]),
  text: str(),
  stamp: str(),
  error: str(),
});
export const SaveFileOutput = obj({
  kind: union([lit("saved"), lit("conflict"), lit("missing"), lit("failed")]),
  /** What the file says, on a conflict. */
  text: str(),
  stamp: str(),
  error: str(),
});
// Only the signed-in person's own shelf. No agent tick, prompt or worker tools.
export const Library = marginalia.thing("library", {
  version: 1,
  seed: { name: "Marginalia", input: {} },
  input: obj({}),
  state: { entries: listOf(Entry), folders: listOf(FolderView), links: listOf(LinkView) },
  methods: {
    review: method(ReviewInput, ReviewOutput),
    discuss: method(DiscussInput, DiscussOutput),
    recheck: method(obj({ model: ModelRef, id: Id, note: int({ min: 1 }) }), RecheckOutput),
    recheckAll: method(
      obj({ model: ModelRef, id: Id }),
      obj({
        error: str(),
        followUps: arr(obj({ note: int({ min: 1 }), verdict, comment: str({ max: 700 }), about: str() })),
      }),
    ),
    openFolder: method(obj({ path: FilePath }), obj({ error: str() })),
    closeFolder: method(obj({ folder: Id }), nul()),
    files: method(obj({ folder: Id }), obj({ error: str(), files: arr(str()), more: bool() })),
    openFile: method(
      obj({ folder: Id, file: FilePath }),
      obj({ error: str(), manuscript: nullable(Manuscript) }),
    ),
    /** Looks at a manuscript's file; `stamp` is the version seen last. A renamed or moved file is followed. */
    peekFile: method(obj({ id: Id, stamp: str() }), PeekOutput),
    /** Writes the file, only while it still says `expected`; null makes it again where it was. */
    saveFile: method(obj({ id: Id, expected: nullable(FileText), text: FileText }), SaveFileOutput),
    /** Makes a new file for a manuscript that has none. */
    placeFile: method(obj({ id: Id, folder: Id, file: FilePath, text: FileText }), obj({ error: str() })),
    unlinkFile: method(obj({ id: Id }), nul()),
    engine: method(obj({}), obj({ model: ModelRef, models: arr(ModelRef), error: str() })),
    choose: method(ModelRef, bool()),
    usage: method(obj({ since: EpochMs }), obj({ totals: arr(UseView), recent: arr(UseView) })),
    versions: method(obj({ id: Id }), arr(VersionView)),
    version: method(obj({ id: Id, version: Id }), nullable(Body)),
    keep: method(obj({ id: Id, revision }), nullable(VersionView)),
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
      gives: [
        "entries",
        "folders",
        "links",
        "openFolder",
        "closeFolder",
        "files",
        "openFile",
        "peekFile",
        "saveFile",
        "placeFile",
        "unlinkFile",
        "open",
        "create",
        "save",
        "edit",
        "review",
        "discuss",
        "recheck",
        "recheckAll",
        "engine",
        "choose",
        "usage",
        "versions",
        "version",
        "keep",
      ],
    },
  },
});
