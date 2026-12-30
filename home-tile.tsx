// Marginalia's tile on Home: it opens the reader's library.

import { homePath, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { HomeTileProps, PixelGlyph } from "@earendil-works/pi-roam/v1/web/home";
import { useLayoutEffect } from "react";
import { messages } from "./contract.ts";
import { marginalia } from "./plugin.ts";

/** Lines of a page, one marked, and a note in its margin, on the brand's pixel grid. */
const PAGE: PixelGlyph = {
  columns: 8,
  cells: [
    [0, 0, "blue"],
    [0, 1, "blue"],
    [0, 2, "blue"],
    [0, 3, "blue"],
    [0, 4, "blue"],
    [2, 0, "blue"],
    [2, 1, "blue"],
    [2, 2, "yellow"],
    [2, 3, "yellow"],
    [2, 4, "yellow"],
    [2, 6, "coral"],
    [2, 7, "coral"],
    [3, 6, "coral"],
    [3, 7, "coral"],
    [4, 0, "blue"],
    [4, 1, "blue"],
    [4, 2, "blue"],
  ],
};

/** Tells Home the tile before the page paints; it draws nothing itself. */
export function MarginaliaTile({ onTile }: HomeTileProps) {
  const { t } = useMessages(messages);
  const title = t("title");
  useLayoutEffect(() => {
    onTile({ title, glyph: PAGE, path: homePath([], marginalia.app("app")) });
  }, [onTile, title]);
  return null;
}
