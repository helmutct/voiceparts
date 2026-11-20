// src/divisao.ts
var JUNTA_S = 0.3;
var VEZ_MINIMA_S = 4;
var VIZINHO_S = 1;
var ESTROFE_S = 2;
var ESTROFE_MAXIMA_S = 24;
var REFRAO_MAXIMO = 0.6;
var VOZES = ["parte-a", "parte-b"];
var fimDe = (l) => l.sungEnd || l.end;
var palavrasDe = (l) => l.text.split(/\s+/).filter(Boolean);
var quemDe = (l) => palavrasDe(l).map((_, k) => l.wordSingers?.[k] || l.singers || []);
var temposDe = (l) => palavrasDe(l).map((_, k) => l.words?.[k] ?? null);
var chave = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}_]+/gu, " ").split(" ").filter(Boolean).join(" ");
var temMembros = (song) => (song.members?.length ?? 0) >= 2 && song.lines.some((l) => l.singers?.length || l.wordSingers);
function vozes(song) {
  if (temMembros(song)) return song;
  const lines = song.lines, dur = lines.map((l) => fimDe(l) - l.start), chaves = lines.map((l) => chave(l.text));
  const conta = /* @__PURE__ */ new Map();
  for (const c of chaves) if (c.split(" ").length >= 2) conta.set(c, (conta.get(c) ?? 0) + 1);
  let refrao = chaves.map((c) => (conta.get(c) ?? 0) >= 2);
  let noRefrao = 0, tudo = 0;
  dur.forEach((d, i) => {
    tudo += d;
    if (refrao[i]) noRefrao += d;
  });
  if (noRefrao > REFRAO_MAXIMO * (tudo || 1)) refrao = lines.map(() => false);
  const blocos = [];
  lines.forEach((l, i) => {
    if (refrao[i]) return;
    const b = blocos[blocos.length - 1];
    if (b && b[b.length - 1] === i - 1 && l.start - fimDe(lines[i - 1]) < ESTROFE_S) b.push(i);
    else blocos.push([i]);
  });
  const partes = [];
  for (const b of blocos) {
    let atual = [];
    for (const i of b) {
      if (atual.length && fimDe(lines[i]) - lines[atual[0]].start > ESTROFE_MAXIMA_S) {
        partes.push(atual);
        atual = [];
      }
      atual.push(i);
    }
    partes.push(atual);
  }
  let voz = 0, cantado = 0;
  const total = [0, 0];
  const quem = /* @__PURE__ */ new Map();
  refrao.forEach((r, i) => {
    if (r) quem.set(i, ["all"]);
  });
  partes.forEach((parte, k) => {
    const d = fimDe(lines[parte[parte.length - 1]]) - lines[parte[0]].start;
    if (k && cantado >= VEZ_MINIMA_S && d >= VEZ_MINIMA_S && total[1 - voz] <= total[voz]) {
      voz = 1 - voz;
      cantado = 0;
    }
    cantado += d;
    total[voz] += d;
    for (const i of parte) quem.set(i, [VOZES[voz]]);
  });
  const novas = lines.map((l, i) => {
    const { wordSingers: _, ...resto } = l;
    void _;
    return { ...resto, singers: quem.get(i) ?? [VOZES[0]] };
  });
  return { ...song, lines: novas, members: [{ id: VOZES[0], name: "Parte A", color: "#ff5fa8" }, { id: VOZES[1], name: "Parte B", color: "#43d6ff" }] };
}
function segundos(original) {
  const song = vozes(original);
  const out = Object.fromEntries((song.members ?? []).map((m) => [m.id, 0]));
  for (const l of song.lines) {
    const quem = quemDe(l), tempos = temposDe(l);
    quem.forEach((q, k) => {
      const w = tempos[k];
      if (q.length === 1 && q[0] in out) out[q[0]] += w ? w[1] - w[0] : (fimDe(l) - l.start) / Math.max(1, quem.length);
    });
  }
  return out;
}
function lados(original, voiceparts, you, comVoiceparts) {
  const song = vozes(original);
  const ids = (song.members ?? []).map((m) => m.id);
  if (!ids.includes(voiceparts) || !ids.includes(you) || voiceparts === you) throw new Error("precisa de dois membros diferentes da m\xFAsica");
  const restoIds = ids.filter((i) => i !== voiceparts && i !== you);
  const base = { [voiceparts]: "voiceparts", [you]: "you" };
  if (comVoiceparts) {
    for (const m of restoIds) base[m] = comVoiceparts.includes(m) ? "voiceparts" : "you";
    return base;
  }
  const seg = segundos(song);
  const resto = [...restoIds].sort((a, b) => seg[b] - seg[a] || ids.indexOf(a) - ids.indexOf(b));
  if (resto.length <= 14) {
    let melhor = 0, menor = Infinity;
    for (let k = 0; k < 2 ** resto.length; k++) {
      let soma = 0;
      resto.forEach((m, j) => {
        soma += seg[m] * (k >> j & 1 ? -1 : 1);
      });
      const d = seg[voiceparts] - seg[you] + soma;
      if (Math.abs(d) < menor) {
        menor = Math.abs(d);
        melhor = k;
      }
    }
    resto.forEach((m, j) => {
      base[m] = melhor >> j & 1 ? "you" : "voiceparts";
    });
    return base;
  }
  const total = { voiceparts: seg[voiceparts], you: seg[you] };
  for (const m of resto) {
    const l = total.voiceparts <= total.you ? "voiceparts" : "you";
    base[m] = l;
    total[l] += seg[m];
  }
  return base;
}
function ladoDe(quem, ls) {
  if (!quem?.length) return null;
  if (quem.includes("all")) return "juntas";
  const s = [...new Set(quem.map((q) => ls[q]).filter(Boolean))];
  return s.length > 1 ? "juntas" : s[0] ?? null;
}
function palavras(original, ls) {
  const song = vozes(original);
  const base = song.lines.map((l) => quemDe(l).map((q) => ladoDe(q, ls)));
  const unidades = [];
  song.lines.forEach((l, i) => {
    const tempos = temposDe(l);
    if (tempos.some(Boolean)) tempos.forEach((w, k) => {
      if (w) unidades.push([w[0], w[1], base[i][k], [[i, k]]]);
    });
    else if (tempos.length && new Set(base[i]).size === 1) unidades.push([l.start, fimDe(l), base[i][0], tempos.map((_, k) => [i, k])]);
  });
  unidades.sort((a, b) => a[0] - b[0]);
  const vezes = [];
  for (const [a, b, lado, ps] of unidades) {
    const u = vezes[vezes.length - 1];
    if (u && u[2] === lado && a - u[1] < VIZINHO_S) {
      u[1] = Math.max(u[1], b);
      u[3] = [...u[3], ...ps];
    } else vezes.push([a, b, lado, [...ps]]);
  }
  const out = base.map((x) => [...x]);
  let j = 1;
  while (j < vezes.length - 1) {
    const [a, b, lado, ps] = vezes[j], antes = vezes[j - 1], depois = vezes[j + 1];
    if ((lado === "voiceparts" || lado === "you") && b - a < VEZ_MINIMA_S && a - antes[1] < VIZINHO_S && depois[0] - b < VIZINHO_S) {
      const novo = antes[2] === depois[2] && antes[2] !== null ? antes[2] : "juntas";
      for (const [i, k] of ps) out[i][k] = novo;
      vezes[j][2] = novo;
      if (antes[2] === novo) {
        antes[1] = Math.max(antes[1], b);
        antes[3] = [...antes[3], ...ps];
        vezes.splice(j, 1);
        if (j < vezes.length && vezes[j][2] === novo && vezes[j][0] - antes[1] < VIZINHO_S) {
          antes[1] = Math.max(antes[1], vezes[j][1]);
          antes[3] = [...antes[3], ...vezes[j][3]];
          vezes.splice(j, 1);
        }
        continue;
      }
    }
    j++;
  }
  return out;
}
function segundosLados(original, ls) {
  const song = vozes(original);
  const out = { voiceparts: 0, you: 0, juntas: 0 };
  const pl = palavras(song, ls);
  song.lines.forEach((l, i) => {
    const tempos = temposDe(l);
    pl[i].forEach((lado, k) => {
      if (lado) out[lado] += tempos[k] ? tempos[k][1] - tempos[k][0] : (fimDe(l) - l.start) / Math.max(1, pl[i].length);
    });
  });
  return out;
}
function divisaoPadrao(original, preferida) {
  const song = vozes(original);
  const ids = (song.members ?? []).map((m) => m.id);
  if (ids.length < 2) throw new Error("precisa de pelo menos dois membros");
  const seg = segundos(song);
  const topo = [...ids].sort((a, b) => seg[b] - seg[a] || ids.indexOf(a) - ids.indexOf(b));
  const voiceparts = preferida && ids.includes(preferida) ? preferida : topo[0];
  const resto = topo.filter((i) => i !== voiceparts);
  const ls = { [voiceparts]: "voiceparts" };
  if (resto.length <= 14) {
    let melhor = 1, menor = Infinity;
    for (let k = 1; k < 2 ** resto.length; k++) {
      let soma = 0;
      resto.forEach((m, j) => {
        soma += seg[m] * (k >> j & 1 ? -1 : 1);
      });
      const d = Math.abs(seg[voiceparts] + soma);
      if (d < menor) {
        menor = d;
        melhor = k;
      }
    }
    resto.forEach((m, j) => {
      ls[m] = melhor >> j & 1 ? "you" : "voiceparts";
    });
  } else {
    ls[resto[0]] = "you";
    const total = { voiceparts: seg[voiceparts], you: seg[resto[0]] };
    for (const m of resto.slice(1)) {
      const l = total.voiceparts <= total.you ? "voiceparts" : "you";
      ls[m] = l;
      total[l] += seg[m];
    }
  }
  const you = resto.find((m) => ls[m] === "you");
  return { voiceparts, you, lados: Object.fromEntries(ids.map((i) => [i, ls[i]])) };
}
function fotosDe(original, ls, preferida) {
  const song = vozes(original);
  const ids = (song.members ?? []).map((m) => m.id), seg = segundos(song);
  const topo = [...ids].sort((a, b) => seg[b] - seg[a] || ids.indexOf(a) - ids.indexOf(b));
  const de = (lado) => preferida && ls[preferida] === lado ? preferida : topo.find((m) => ls[m] === lado);
  return { voiceparts: de("voiceparts"), you: de("you") };
}
export {
  ESTROFE_MAXIMA_S,
  ESTROFE_S,
  JUNTA_S,
  REFRAO_MAXIMO,
  VEZ_MINIMA_S,
  VIZINHO_S,
  VOZES,
  divisaoPadrao,
  fotosDe,
  ladoDe,
  lados,
  palavras,
  segundos,
  segundosLados,
  temMembros,
  vozes
};
