// The documentation shipped with the app: every Markdown file in `src/docs/`, read at build time.
// Adding a page means adding a file there (see the "Writing docs" page).
import { buildIndex } from "./docs";

const files = import.meta.glob("../docs/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

export const docs = buildIndex(files);
