// Vite/Vitest `?raw` imports, used by tests to read docs and fixtures without Node APIs.
declare module "*?raw" {
  const content: string;
  export default content;
}
