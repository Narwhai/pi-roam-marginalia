/** Given to a server facet by Pi's loader; the plugin SDK has no types for it yet. */
declare module "@earendil-works/chord/plugins" {
  /** The full path of a file this plugin ships, named from its own folder. */
  export function pluginFile(path: string): string;
}
