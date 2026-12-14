// How a model id is shown. A llama.cpp server reports its model as the path of the file it
// loaded, such as /Users/me/models/Bonsai-9B-PQ2_0.gguf. The id stays what is sent and saved;
// only what the user reads is shortened.

/** Whether the id is a model file's path (llama.cpp names models by file). */
export function isPathModel(id: string): boolean {
  return /\.gguf$/i.test(id.trim());
}

/** The id as the user reads it: a model file's name without its folders or ".gguf". */
export function modelDisplayName(id: string): string {
  if (!isPathModel(id)) return id;
  const file = id.trim().split(/[\\/]/).pop() ?? id;
  return file.replace(/\.gguf$/i, "") || id;
}
