import { readFile } from "node:fs/promises";

export const readBot = (path: string): Promise<string> => readFile(path, "utf8");
