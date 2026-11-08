// 5.2: a nuvem aceita os mesmos temas que o vídeo sabe desenhar
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("os temas da nuvem são os de video/src/temas.ts", () => {
  const nuvem = JSON.parse(readFileSync("src/index.ts", "utf-8").match(/export const TEMAS = (\[.*?\]);/)[1]);
  const video = [...readFileSync("../video/src/temas.ts", "utf-8").matchAll(/^  (\w+): \{ nome:/gm)].map((m) => m[1]);
  assert.deepEqual(nuvem, video);
});
