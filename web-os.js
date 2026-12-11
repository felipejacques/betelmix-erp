/* BetelMIX MyFlow ERP — execução de Ordens de Serviço (campo, galpão e Munck)
 * Quadro Geral de Atividades, execução pelo celular (horários, fotos, materiais, despesas, serviços extras),
 * deslocamento do Munck, assinatura do cliente na tela, revisão pela gestão, relatório final em PDF e
 * envio pelo WhatsApp. As mesmas regras de acesso são conferidas de novo pelo servidor (Code.gs).
 *
 * Dados:
 *  S.sos    O.S. (campos novos: modalidade, interna, setor, projetoInterno, equipamentoTxt, contato,
 *           contatoTelefone, escopo, fluxo, validacaoInterna, relatorioFinal, compartilhamento, envios)
 *  S.osAtv  atividades (prevista ou extra): responsável, prazo, situação, execuções, munck, materiais,
 *           despesas, revisão, aprovação comercial (extras), correção solicitada
 *  S.osAss  assinaturas do cliente (imutáveis), com o resumo apresentado e o código dele
 *  S.docs   fotos e comprovantes (reference "osatv:<id>") e relatório final (reference "os:<id>")
 */
(() => {
"use strict";
const W = window.BetelMIXWeb;
if (!W) return;

/* ---------------- constantes ---------------- */
const MODAL = [["campo", "Campo"], ["galpao", "Galpão"], ["munck", "Munck"]];
const SIT = [["afazer", "A fazer"], ["execucao", "Em execução"], ["revisao", "Aguardando revisão"], ["correcao", "Correção solicitada"], ["finalizada", "Finalizada"]];
const SIT_OWNER_EDIT = ["afazer", "execucao", "correcao"];
const DESP_CAT = [["combustivel", "Combustível"], ["pedagio", "Pedágio"], ["estacionamento", "Estacionamento"], ["alimentacao", "Alimentação"], ["hospedagem", "Hospedagem"], ["material", "Material comprado em campo"], ["locacao", "Locação de ferramenta/equipamento"], ["outros", "Outros"]];
const MAT_ORIG = [["betelmix", "BetelMIX"], ["cliente", "Recebido do cliente"]];
const MAT_NAT = [["consumivel", "Insumo / consumível"], ["retornavel", "Ferramenta ou equipamento retornável"]];
const DECISAO = [["pendente", "Pendente"], ["aprovado", "Aprovado"], ["recusado", "Recusado"]];
const FORMA = [["presencial", "Presencial"], ["whatsapp", "WhatsApp"], ["email", "E-mail"], ["telefone", "Telefone"], ["documento", "Documento assinado"]];
const PHOTO_LINK = [["geral", "Atendimento (geral)"], ["levado", "Material levado"], ["trazido", "Material trazido de volta"], ["antes", "Antes do serviço"], ["depois", "Depois do serviço"], ["painel_saida", "Painel na saída (odômetro)"], ["painel_retorno", "Painel no retorno (odômetro)"]];

/* ---------------- utilidades ---------------- */
const me = () => W.me?.email || "";
const lc = s => String(s || "").toLowerCase().trim();
const isMgr = () => W.level("os") >= 1;
const isEd = () => W.level("os") >= 2;
const atvsOf = osId => live(S.osAtv).filter(a => a.osId === osId).sort((a, b) => (a.tipo === "extra") - (b.tipo === "extra") || String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
const myOsIds = () => new Set(live(S.osAtv).filter(a => lc(a.responsavel) === me()).map(a => a.osId));
const osOf = a => a && byId("sos", a.osId);
const isOwner = a => a && lc(a.responsavel) === me();
const canEditAtv = a => !!a && !a.deletedAt && (isEd() ? a.situacao !== "finalizada" : (isOwner(a) && SIT_OWNER_EDIT.includes(a.situacao || "afazer")));
const clientName = o => !o ? "—" : o.interna ? ([o.setor, o.projetoInterno, o.equipamentoTxt].filter(Boolean).join(" · ") || "Serviço interno") : (partnerName(o.partnerId) || "Cliente não informado");
const modalLabel = o => label(MODAL, o?.modalidade || "campo");
const sitPill = s => `<span class="osx-sit osx-${esc(s || "afazer")}">${esc(label(SIT, s || "afazer"))}</span>`;
const hm = s => { const m = /^(\d{1,2}):(\d{2})/.exec(s || ""); return m ? (+m[1]) * 60 + (+m[2]) : null; };
const durMin = (i, f) => { const a = hm(i), b = hm(f); return a == null || b == null ? null : b - a; };
const fmtDur = m => m == null || isNaN(m) ? "—" : `${m < 0 ? "-" : ""}${Math.floor(Math.abs(m) / 60)}h${String(Math.abs(m) % 60).padStart(2, "0")}`;
const dtMs = s => s ? new Date(s).getTime() : NaN;
const fmtDTl = s => s ? `${fmt(s.slice(0, 10))} ${s.slice(11, 16)}` : "—";
const nowLocal = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
const nowHM = () => { const d = new Date(); return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0"); };
const execMin = a => (a.execucoes || []).reduce((t, x) => { const d = durMin(x.inicio, x.fim); return t + (d > 0 ? d : 0); }, 0);
const docsOf = (atvId, pred) => live(S.docs).filter(d => d.reference === "osatv:" + atvId && !d.substituidoPor && (!pred || pred(d)));
const fotosOf = atvId => docsOf(atvId, d => (d.vinculo?.tipo || "geral") !== "despesa");
const despTotal = a => r2((a.despesas || []).reduce((t, d) => t + num(d.valor), 0));
const assigneeCache = () => { try { return JSON.parse(localStorage.getItem("osx-assignees") || "[]"); } catch (_) { return []; } };
const nameOf = email => { const e = lc(email); const u = (W.users || []).find(x => x.email === e) || assigneeCache().find(x => x.email === e); return u?.name || live(S.osAtv).find(a => lc(a.responsavel) === e && a.responsavelNome)?.responsavelNome || email || "—"; };
function cyrb(str) { let h1 = 0xdeadbeef, h2 = 0x41c6ce57; for (let i = 0; i < str.length; i++) { const ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); } h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909); h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909); return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36).toUpperCase(); }
function putAtv(id, fn, okMsg) { const a = byId("osAtv", id); if (!a) return null; const n = clean(a); fn(n); n.updatedAt = nowISO(); const msg = W.clientCheck("osAtv", clean(a), n); if (msg) { toast(msg); return null; } Store.put("osAtv", n); if (okMsg) toast(okMsg); return n; }

/* ---------------- regras (espelho do servidor) ---------------- */
const ATV_MANAGER_FIELDS = ["osId", "tipo", "responsavel", "revisao", "aprovacaoComercial", "correcao", "deletedAt", "finalizadaEm", "finalizadaPor"];
const same = (a, b) => JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b);
W.osCheck = (c, o, n) => {
  const isOsDoc = r => /^(os|osatv):/.test(String(r?.reference || ""));
  if (c === "osAss") {
    if (o) return "Assinaturas registradas não podem ser alteradas. Se algo mudou, colete uma nova assinatura.";
    if (!n) return null;
    if (!isMgr() && !myOsIds().has(n.osId)) return "Sem permissão para registrar assinatura nesta O.S.";
    return null;
  }
  if (!(c === "sos" || c === "osAtv" || (c === "docs" && isOsDoc(n || o)))) return undefined;
  if (W.isAdmin() || isEd()) return undefined;              // demais regras gerais (lixeira, etc.)
  if (c === "sos") return "Somente a gestão de O.S. altera ou exclui a ordem de serviço.";
  if (c === "osAtv") {
    if (!n || (n.deletedAt && !(o && o.deletedAt))) return "Colaboradores não podem excluir atividades.";
    if (!o) return n.tipo === "extra" && lc(n.responsavel) === me() && myOsIds().has(n.osId) ? null : "Somente a gestão cria atividades previstas.";
    if (!isOwner(o)) return "Esta atividade não está atribuída a você.";
    if (!SIT_OWNER_EDIT.includes(o.situacao || "afazer")) return o.situacao === "revisao" ? "Atividade aguardando revisão." : "Atividade finalizada.";
    const locked = ATV_MANAGER_FIELDS.concat(o.tipo === "extra" ? [] : ["titulo", "descricao", "prazo"]);
    for (const k of locked) if (!same(o[k], n[k])) return "Campo reservado à gestão.";
    if (!["afazer", "execucao", "revisao", "correcao"].includes(n.situacao || "afazer") || (n.situacao === "correcao" && o.situacao !== "correcao")) return "Somente a gestão finaliza ou devolve atividades.";
    return null;
  }
  const d = n || o, ref = String(d.reference || "");
  if (!ref.startsWith("osatv:")) return "Somente a gestão altera os documentos da O.S.";
  if (!n || (n.deletedAt && !(o && o.deletedAt))) return "Colaboradores não excluem anexos. Use \"Substituir\".";
  const a = byId("osAtv", ref.slice(6));
  if (!a || !isOwner(a)) return "Esta atividade não está atribuída a você.";
  if (!SIT_OWNER_EDIT.includes(a.situacao || "afazer")) return "Atividade em revisão ou finalizada: anexos bloqueados.";
  return null;
};

/* ---------------- cálculos ---------------- */
function munckCalc(k = {}) {
  const e = [], t = { saida: dtMs(k.saidaEm), chegada: dtMs(k.chegadaEm), ini: dtMs(k.inicioOp), fim: dtMs(k.fimOp), ret: dtMs(k.retornoEm) };
  const seq = [["saida", "Saída da base"], ["chegada", "Chegada ao local"], ["ini", "Início da operação"], ["fim", "Término da operação"], ["ret", "Retorno à base"]];
  let prev = null;
  for (const [key, l] of seq) { if (isNaN(t[key])) continue; if (prev && t[key] < t[prev[0]]) e.push(`${l} (${fmtDTl(k[{ saida: "saidaEm", chegada: "chegadaEm", ini: "inicioOp", fim: "fimOp", ret: "retornoEm" }[key]])}) está antes de: ${prev[1].toLowerCase()}.`); prev = [key, l]; }
  const has = v => v !== "" && v != null;
  let km = null;
  if (has(k.odoSaida) && has(k.odoRetorno)) { km = r2(num(k.odoRetorno) - num(k.odoSaida)); if (km < 0) e.push("Leitura final do odômetro menor que a inicial: confira e corrija."); }
  return { km, fora: !isNaN(t.saida) && !isNaN(t.ret) ? Math.round((t.ret - t.saida) / 60000) : null, op: !isNaN(t.ini) && !isNaN(t.fim) ? Math.round((t.fim - t.ini) / 60000) : null, erros: e,
    completo: !isNaN(t.saida) && !isNaN(t.ret) && !isNaN(t.ini) && !isNaN(t.fim) && has(k.odoSaida) && has(k.odoRetorno) };
}
function execErrors(a) { const e = []; (a.execucoes || []).forEach(x => { const d = durMin(x.inicio, x.fim); if (d != null && d <= 0) e.push(`Registro de ${fmt(x.data)}: término (${x.fim}) antes ou igual ao início (${x.inicio}).`); }); return e; }
function matSaldo(m) { return r2(num(m.qtdSaida) - num(m.qtdConsumida) - num(m.qtdDevolvida)); }

/* resumo apresentado ao cliente (o que a assinatura confirma) */
function resumoAtv(a) {
  const o = osOf(a), L = [];
  L.push(`${a.tipo === "extra" ? "SERVIÇO EXTRA" : "SERVIÇO PREVISTO"}: ${a.titulo || ""}`);
  if (a.tipo === "extra") { if (a.descricao) L.push(`Solicitado/executado: ${a.descricao}`); if (a.motivo) L.push(`Motivo: ${a.motivo}`); if (a.solicitadoPor) L.push(`Solicitado por: ${a.solicitadoPor}`); }
  [...(a.execucoes || [])].sort((x, y) => `${x.data}${x.inicio}`.localeCompare(`${y.data}${y.inicio}`)).forEach(x => L.push(`${fmt(x.data)} das ${x.inicio || "?"} às ${x.fim || "?"} (${fmtDur(durMin(x.inicio, x.fim))}): ${x.descricao || ""}${x.pendencias ? ` | Pendências: ${x.pendencias}` : ""}`));
  if (o?.modalidade === "munck" && a.munck) { const k = a.munck, c = munckCalc(k); L.push(`Munck: saída ${fmtDTl(k.saidaEm)}, chegada ${fmtDTl(k.chegadaEm)}, operação ${fmtDTl(k.inicioOp)} a ${fmtDTl(k.fimOp)}, retorno ${fmtDTl(k.retornoEm)}; local: ${k.local || o.local || ""}; ${c.km != null ? c.km.toLocaleString("pt-BR") + " km" : "km não informado"}; tempo fora da base ${fmtDur(c.fora)}; tempo de operação ${fmtDur(c.op)}.`); }
  const mats = (a.materiais || []).filter(m => num(m.qtdConsumida) > 0);
  if (mats.length) L.push("Materiais aplicados: " + mats.map(m => `${m.item} ${fmtQ(m.qtdConsumida)} ${m.unidade || ""} (${label(MAT_ORIG, m.origem)})`).join("; "));
  return L.join("\n");
}
function resumoTexto(osId, ids) {
  const o = byId("sos", osId), list = ids.map(id => byId("osAtv", id)).filter(Boolean);
  const head = `O.S. ${o?.numero || ""} · ${clientName(o)} · ${modalLabel(o)}${o?.local ? " · Local: " + o.local : ""}`;
  return [head, ...list.map(resumoAtv), `Tempo total registrado: ${fmtDur(list.reduce((t, a) => t + execMin(a), 0))}`].join("\n\n");
}
const sigsOf = osId => S.osAss.filter(s => s.osId === osId).sort((a, b) => String(a.at || "").localeCompare(String(b.at || "")));
function sigState(atvId) {
  const a = byId("osAtv", atvId); if (!a) return { st: "none" };
  const s = sigsOf(a.osId).filter(x => (x.escopo || []).includes(atvId)).pop();
  if (!s) return { st: "none" };
  return { st: cyrb(resumoTexto(a.osId, s.escopo)) === s.hash ? "ok" : "old", sig: s };
}
const needsSig = o => !!o && !o.interna && (o.modalidade || "campo") !== "galpao";
const sigLabel = st => st.st === "ok" ? `<span class="osx-ok">Assinada por ${esc(st.sig.nome)} em ${fmtDT(st.sig.at)}</span>` : st.st === "old" ? `<span class="osx-warn">Nova assinatura necessária: o resumo mudou depois da assinatura de ${esc(st.sig.nome)} (${fmtDT(st.sig.at)})</span>` : `<span class="muted">Sem assinatura do cliente</span>`;
const includedAtvs = o => atvsOf(o.id).filter(a => !(a.tipo === "extra" && a.revisao?.decisao === "recusado"));
function osFlow(o) {
  const L = atvsOf(o.id); if (!L.length) return "afazer";
  if (o.relatorioFinal) return "finalizada";
  if (L.some(a => a.situacao === "correcao")) return "correcao";
  if (L.every(a => ["revisao", "finalizada"].includes(a.situacao))) return "revisao";
  if (L.some(a => a.situacao !== "afazer")) return "execucao";
  return "afazer";
}

/* ---------------- fotos e anexos ---------------- */
const blobCache = new Map();
async function getBlob(docId) {
  if (blobCache.has(docId)) return blobCache.get(docId);
  let it = await W.IDB.get("fc:" + docId) || await W.IDB.get("up:" + docId);
  if (!it) { const d = byId("docs", docId); if (!d?.driveFileId || !navigator.onLine) return null; const r = await W.api("getFile", { docId, fileId: d.driveFileId }, 300000); it = { blob: W.b64ToBlob(r.data, r.mime), name: r.name, mime: r.mime }; await W.IDB.set("fc:" + docId, it); }
  blobCache.set(docId, it.blob); return it.blob;
}
const urlCache = new Map();
let thumbBusy = 0;
function loadThumbs() {
  document.querySelectorAll("img[data-thumb]:not([data-done])").forEach(img => {
    if (thumbBusy > 3) return;
    const id = img.dataset.thumb; img.dataset.done = "1";
    if (urlCache.has(id)) { img.src = urlCache.get(id); return; }
    thumbBusy++;
    getBlob(id).then(b => { if (!b) { img.alt = "Disponível após o envio"; return; } const u = URL.createObjectURL(b); urlCache.set(id, u); document.querySelectorAll(`img[data-thumb="${CSS.escape(id)}"]`).forEach(x => { x.src = u; x.dataset.done = "1"; }); })
      .catch(() => { img.alt = "Não foi possível carregar"; }).finally(() => { thumbBusy--; setTimeout(loadThumbs, 50); });
  });
}
async function compressImage(file) {
  if (!/^image\/(jpeg|png|webp|heic|heif)/i.test(file.type || "") || file.size < 350000) return file;
  try {
    const bmp = await createImageBitmap(file); const max = 1600, sc = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const cv = document.createElement("canvas"); cv.width = Math.round(bmp.width * sc); cv.height = Math.round(bmp.height * sc); cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height);
    const blob = await new Promise(r => cv.toBlob(r, "image/jpeg", 0.82)); if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch (_) { return file; }
}
async function addFiles(atvId, files, meta) {
  const a = byId("osAtv", atvId); if (!a) return [];
  if (!canEditAtv(a)) { toast("Esta atividade não pode mais receber anexos."); return []; }
  const out = [];
  for (const f0 of files) {
    try {
      const f = await compressImage(f0);
      const d = await window.OneDriveSync.uploadDocument(f, meta.tipo === "despesa" ? "O.S. — comprovantes" : "O.S. — fotos", "osatv:" + atvId);
      const doc = { ...d, legenda: meta.legenda || "", vinculo: { tipo: meta.tipo || "geral", id: meta.id || "" }, noRelatorio: meta.tipo !== "despesa", enviadoPor: me(), substitui: meta.substitui || "" };
      const msg = W.clientCheck("docs", null, doc); if (msg) { toast(msg); continue; }
      Store.put("docs", doc); out.push(doc);
      if (meta.substitui) { const old = byId("docs", meta.substitui); if (old) { const n = { ...clean(old), substituidoPor: doc.id, substituidoEm: nowISO() }; if (!W.clientCheck("docs", clean(old), n)) Store.put("docs", n); } }
    } catch (e) { toast(e.message || String(e)); }
  }
  return out;
}
function photoGrid(list, editable, opts = {}) {
  if (!list.length) return `<div class="muted">${opts.empty || "Nenhuma foto."}</div>`;
  return `<div class="osx-photos">${list.map(d => { const img = /^image\//.test(d.mime || "") || /\.(jpe?g|png|webp|heic)$/i.test(d.fileName || "");
    return `<figure class="osx-ph">${img ? `<img data-thumb="${esc(d.id)}" alt="${esc(d.legenda || d.fileName || "foto")}" data-a="webOpenDoc" data-id="${esc(d.id)}">` : `<button type="button" class="osx-file" data-a="webOpenDoc" data-id="${esc(d.id)}">📄 ${esc(d.fileName || "arquivo")}</button>`}
      <figcaption>${esc(d.legenda || label(PHOTO_LINK, d.vinculo?.tipo) || "")}${d.pendingUpload ? ` <span class="osx-up">aguardando envio</span>` : ""}</figcaption>
      ${opts.review ? `<label class="osx-inrep"><input type="checkbox" data-c="osxDocRep" data-id="${esc(d.id)}" ${d.noRelatorio !== false ? "checked" : ""}> no relatório</label>` : ""}
      ${editable ? `<button type="button" class="btn sm ghost" data-a="osxReplace" data-id="${esc(d.id)}">Substituir</button>` : ""}</figure>`; }).join("")}</div>`;
}
function uploadStatus() {
  const n = W.uploadsPending || 0; if (!n) return "";
  return `<div class="banner osx-upbar">${n} anexo(s) aguardando envio${navigator.onLine ? "" : " (sem internet)"}. Os dados ficam salvos neste aparelho até o envio. <button type="button" class="btn sm" data-a="webSyncNow">Tentar enviar agora</button></div>`;
}

/* ---------------- formulários com rascunho (preserva o que foi digitado) ---------------- */
function formModal(key, cfg) {
  modal(cfg);
  const form = document.getElementById("mform"); if (!form) return;
  const dk = "osx-draft:" + key;
  try { const d = JSON.parse(localStorage.getItem(dk) || "null"); if (d && cfg.restore !== false) Object.entries(d).forEach(([k, v]) => { const el = form.elements[k]; if (el && !el.value && v) el.value = v; }); } catch (_) { }
  form.addEventListener("input", () => { const o = {}; new FormData(form).forEach((v, k) => { if (typeof v === "string") o[k] = v; }); try { localStorage.setItem(dk, JSON.stringify(o)); } catch (_) { } });
  form.dataset.draft = dk;
}
const dropDraft = key => { try { localStorage.removeItem("osx-draft:" + key); } catch (_) { } };

/* ================= Quadro Geral de Atividades ================= */
function vQuadro() {
  UI.oq = UI.oq || { sit: "abertas", mod: "", resp: "", prazo: "", q: "" };
  const F = UI.oq, mgr = isMgr(), today = todayISO();
  let list = live(S.osAtv).filter(a => mgr || isOwner(a));
  const all = list.length;
  list = list.filter(a => {
    const o = osOf(a);
    if (F.sit === "abertas" && a.situacao === "finalizada") return false;
    if (F.sit && F.sit !== "abertas" && F.sit !== "todas" && (a.situacao || "afazer") !== F.sit) return false;
    if (F.mod && (o?.modalidade || "campo") !== F.mod) return false;
    if (mgr && F.resp && lc(a.responsavel) !== F.resp) return false;
    if (F.prazo === "atrasadas" && !(a.prazo && a.prazo < today && a.situacao !== "finalizada")) return false;
    if (F.prazo === "hoje" && a.prazo !== today) return false;
    if (F.prazo === "semana" && !(a.prazo && a.prazo >= today && a.prazo <= addDays(today, 7))) return false;
    if (F.q) { const t = [o?.numero, clientName(o), a.titulo, nameOf(a.responsavel), o?.local].join(" ").toLowerCase(); if (!t.includes(F.q.toLowerCase())) return false; }
    return true;
  }).sort((a, b) => (a.prazo || "9999").localeCompare(b.prazo || "9999") || String(osOf(a)?.numero || "").localeCompare(String(osOf(b)?.numero || "")));
  const resps = mgr ? [...new Set(live(S.osAtv).map(a => lc(a.responsavel)).filter(Boolean))].map(e => [e, nameOf(e)]) : [];
  const counts = Object.fromEntries(SIT.map(([k]) => [k, live(S.osAtv).filter(a => (mgr || isOwner(a)) && (a.situacao || "afazer") === k).length]));
  return `<div class="ph"><div><h1>Quadro de atividades</h1><div class="sub">${mgr ? "Todas as atividades das ordens de serviço: campo, galpão e Munck." : "As atividades atribuídas a você, com o número da O.S. e o que precisa para executar."}</div></div><span class="sp"></span>${isEd() ? `<button class="btn primary" data-a="osxNewOS">${ic("plus")}Nova O.S.</button>` : ""}</div>
  ${uploadStatus()}
  <div class="osx-counts">${SIT.map(([k, l]) => `<button type="button" class="osx-count ${F.sit === k ? "on" : ""}" data-a="osxSit" data-v="${k}"><b>${counts[k]}</b><span>${l}</span></button>`).join("")}</div>
  <div class="osx-filters">
    <input class="in" id="osxQ" placeholder="Buscar O.S., cliente, atividade…" value="${esc(F.q)}" aria-label="Buscar">
    <select class="in" data-c="osxF" data-k="sit" aria-label="Situação">${opts([["abertas", "Em aberto"], ["todas", "Todas"], ...SIT], F.sit)}</select>
    <select class="in" data-c="osxF" data-k="mod" aria-label="Tipo de atendimento">${opts(MODAL, F.mod, "Campo, galpão e Munck")}</select>
    ${mgr ? `<select class="in" data-c="osxF" data-k="resp" aria-label="Responsável">${opts(resps, F.resp, "Todos os responsáveis")}</select>` : ""}
    <select class="in" data-c="osxF" data-k="prazo" aria-label="Prazo">${opts([["atrasadas", "Atrasadas"], ["hoje", "Vencem hoje"], ["semana", "Próximos 7 dias"]], F.prazo, "Qualquer prazo")}</select>
  </div>
  ${list.length ? `<div class="osx-list">${list.map(a => { const o = osOf(a), late = a.prazo && a.prazo < today && a.situacao !== "finalizada";
    return `<button type="button" class="osx-card" data-a="osxOpen" data-id="${esc(a.id)}">
      <div class="osx-card-top"><b>${esc(o?.numero || "O.S.")}</b><span class="osx-mod osx-m-${esc(o?.modalidade || "campo")}">${esc(modalLabel(o))}</span>${a.tipo === "extra" ? `<span class="osx-mod">Extra</span>` : ""}<span class="sp"></span>${sitPill(a.situacao)}</div>
      <div class="osx-card-t">${esc(a.titulo || "Atividade")}</div>
      <div class="osx-card-m"><span>${esc(clientName(o))}</span>${o?.tipo ? `<span>${esc(label(OS_TYPES, o.tipo))}</span>` : ""}<span>👤 ${esc(nameOf(a.responsavel))}</span><span class="${late ? "neg" : ""}">📅 ${a.prazo ? fmt(a.prazo) : "sem prazo"}${late ? " · atrasada" : ""}</span></div>
      ${a.situacao === "correcao" && a.correcao?.texto ? `<div class="osx-card-c">Correção: ${esc(a.correcao.texto)}</div>` : ""}</button>`; }).join("")}</div>`
    : emptyBox(all ? "Nenhuma atividade com estes filtros." : mgr ? "Nenhuma atividade ainda. Abra uma O.S. e atribua as atividades aos responsáveis." : "Nenhuma atividade atribuída a você no momento.")}`;
}

/* ================= Tela da atividade (execução) ================= */
function vAtv() {
  const a = byId("osAtv", UI.id), o = osOf(a);
  const back = `<div class="row" style="margin-bottom:6px"><button class="btn sm ghost" data-a="nav" data-v="atividades">${ic("left")}Quadro de atividades</button>${o && isMgr() ? `<button class="btn sm ghost" data-a="openOS" data-id="${esc(o.id)}">Abrir ${esc(o.numero)}</button>` : ""}</div>`;
  if (!a || (!isMgr() && !isOwner(a))) return back + emptyBox("Atividade não encontrada ou sem permissão de acesso.");
  const ed = canEditAtv(a), mod = o?.modalidade || "campo", sig = sigState(a.id), extras = live(S.osAtv).filter(x => x.osId === a.osId && x.tipo === "extra" && (isMgr() || isOwner(x)) && x.id !== a.id);
  const partner = o && byId("partners", o.partnerId), tel = o?.contatoTelefone || (partner?.contatos || []).find(c => c.telefone)?.telefone || "";
  const execs = [...(a.execucoes || [])].sort((x, y) => `${x.data}${x.inicio}`.localeCompare(`${y.data}${y.inicio}`)), errs = execErrors(a);
  const mats = a.materiais || [], desp = a.despesas || [];
  return `${back}
  <div class="ph"><div><h1>${esc(a.titulo || "Atividade")}</h1><div class="row" style="margin-top:6px">${sitPill(a.situacao)}<span class="osx-mod osx-m-${esc(mod)}">${esc(modalLabel(o))}</span>${a.tipo === "extra" ? `<span class="osx-mod">Serviço extra</span>` : ""}<span class="chip" style="max-width:none">${esc(o?.numero || "")}</span></div></div></div>
  ${uploadStatus()}
  ${a.situacao === "correcao" ? `<div class="banner osx-corr"><b>Correção solicitada${a.correcao?.por ? " por " + esc(a.correcao.porNome || nameOf(a.correcao.por)) : ""}:</b> ${esc(a.correcao?.texto || "")}</div>` : ""}
  ${a.situacao === "revisao" && !isEd() ? `<div class="banner">Enviado para revisão. A gestão vai conferir e finalizar ou devolver com instruções.</div>` : ""}
  <section class="sec"><h2>Dados da O.S.</h2><div class="osx-kv">
    <div><span>Cliente / identificação</span><b>${esc(clientName(o))}</b></div>
    <div><span>Tipo de serviço</span><b>${esc(modalLabel(o))}${o?.tipo ? " · " + esc(label(OS_TYPES, o.tipo)) : ""}</b></div>
    <div><span>Local</span><b>${esc(o?.local || "—")}</b></div>
    <div><span>Contato</span><b>${esc(o?.contato || "—")}${tel ? ` · <a href="tel:${esc(digits(tel))}">${esc(tel)}</a>` : ""}</b></div>
    <div><span>Responsável</span><b>${esc(nameOf(a.responsavel))}</b></div>
    <div><span>Prazo</span><b>${a.prazo ? fmt(a.prazo) : "—"}</b></div>
    ${o?.equipamentoTxt || o?.setor || o?.projetoInterno ? `<div><span>Equipamento / setor / projeto</span><b>${esc([o.equipamentoTxt, o.setor, o.projetoInterno].filter(Boolean).join(" · "))}</b></div>` : ""}
  </div>
  ${o?.escopo || o?.problema ? `<div class="osx-text"><span>Serviços previstos na O.S.</span>${esc(o.escopo || o.problema)}</div>` : ""}
  ${a.descricao && a.tipo !== "extra" ? `<div class="osx-text"><span>O que fazer nesta atividade</span>${esc(a.descricao)}</div>` : ""}
  ${a.tipo === "extra" ? `<div class="osx-text"><span>Serviço extra (fora do escopo)</span>${esc(a.descricao || "")}${a.motivo ? `<br><small>Motivo: ${esc(a.motivo)}</small>` : ""}${a.solicitadoPor ? `<br><small>Solicitado por: ${esc(a.solicitadoPor)}</small>` : ""}${a.paiId ? `<br><small>Ligado a: ${esc(byId("osAtv", a.paiId)?.titulo || "")}</small>` : ""}</div>${ed && isOwner(a) ? `<button class="btn sm" data-a="osxEditExtra" data-id="${esc(a.id)}">Editar dados do extra</button>` : ""}` : ""}
  </section>

  ${mod === "munck" ? munckSection(a, ed) : ""}

  <section class="sec"><h2>Execução<span class="sp"></span>${ed ? `<button class="btn sm primary" data-a="osxExec" data-id="${esc(a.id)}">${ic("plus")}Registrar execução</button>` : ""}</h2>
   ${errs.length ? `<div class="banner osx-corr">${errs.map(esc).join("<br>")}</div>` : ""}
   ${execs.length ? execs.map(x => `<div class="osx-exec"><div class="osx-exec-h"><b>${fmt(x.data)}</b><span>${esc(x.inicio || "?")} – ${esc(x.fim || "?")}</span><span class="chip">${fmtDur(durMin(x.inicio, x.fim))}</span><span class="sp"></span>${ed ? `<button class="btn sm ghost" data-a="osxExec" data-id="${esc(a.id)}" data-rid="${esc(x.id)}">Editar</button>` : ""}</div>
     <div>${esc(x.descricao || "")}</div>${x.ocorrencias ? `<div class="muted">Ocorrências: ${esc(x.ocorrencias)}</div>` : ""}${x.pendencias ? `<div class="muted">Pendências: ${esc(x.pendencias)}</div>` : ""}${x.proximos ? `<div class="muted">Próximos passos: ${esc(x.proximos)}</div>` : ""}
     ${photoGrid(fotosOf(a.id).filter(d => d.vinculo?.id === x.id), false, { empty: "" })}</div>`).join("") + `<div class="osx-total">Tempo total: <b>${fmtDur(execMin(a))}</b></div>` : `<div class="muted">Nenhum registro ainda. Use "Registrar execução" para lançar data, hora de início e término e o que foi feito.</div>`}
  </section>

  <section class="sec"><h2>Fotos do atendimento<span class="sp"></span>${ed ? `<button class="btn sm primary" data-a="osxPhoto" data-id="${esc(a.id)}">${ic("plus")}Adicionar fotos</button>` : ""}</h2>
   ${photoGrid(fotosOf(a.id), ed, { review: isEd(), empty: "Nenhuma foto. Fotografe o atendimento e os materiais levados e trazidos." })}</section>

  <section class="sec"><h2>Materiais e insumos<span class="sp"></span>${ed ? `<button class="btn sm primary" data-a="osxMat" data-id="${esc(a.id)}">${ic("plus")}Adicionar material</button>` : ""}</h2>
   ${mats.length ? `<div class="tbwrap"><table class="tb"><thead><tr><th>Item</th><th>Origem</th><th>Tipo</th><th class="num">Levado</th><th class="num">Aplicado</th><th class="num">Devolvido</th><th class="num">Saldo</th><th>Responsável / data</th><th>Ações</th></tr></thead><tbody>
    ${mats.map(m => { const s = matSaldo(m), fotos = fotosOf(a.id).filter(d => d.vinculo?.id === m.id).length;
      return `<tr><td><b>${esc(m.item)}</b> <small class="muted">${esc(m.unidade || "")}</small>${m.itemId ? ` <small class="chip">estoque</small>` : ""}${fotos ? ` <small class="muted">📷 ${fotos}</small>` : ""}</td><td>${esc(label(MAT_ORIG, m.origem))}</td><td>${esc(m.natureza === "retornavel" ? "Retornável" : "Insumo")}</td><td class="num">${fmtQ(m.qtdSaida)}</td><td class="num">${m.natureza === "retornavel" ? "—" : fmtQ(m.qtdConsumida)}</td><td class="num">${fmtQ(m.qtdDevolvida)}</td><td class="num ${s ? "neg" : ""}">${fmtQ(s)}${s > 0 ? (m.natureza === "retornavel" ? " não devolvido" : " sem destino") : s < 0 ? " a mais" : ""}</td><td>${esc(nameOf(m.responsavel))}<br><small>${fmt(m.data)}</small></td><td>${ed ? `<button class="btn sm ghost" data-a="osxMat" data-id="${esc(a.id)}" data-rid="${esc(m.id)}">Editar</button><button class="btn sm ghost" data-a="osxPhoto" data-id="${esc(a.id)}" data-link="levado" data-rid="${esc(m.id)}">Foto</button>` : ""}</td></tr>`; }).join("")}
   </tbody></table></div>` : `<div class="muted">Nenhum material registrado.</div>`}</section>

  <section class="sec"><h2>Despesas do atendimento<span class="sp"></span>${ed ? `<button class="btn sm primary" data-a="osxDesp" data-id="${esc(a.id)}">${ic("plus")}Adicionar despesa</button>` : ""}</h2>
   ${desp.length ? `<div class="tbwrap"><table class="tb"><thead><tr><th>Data</th><th>Categoria</th><th>Descrição</th><th class="num">Valor</th><th>Comprovante</th><th>Lançado por</th><th>Ações</th></tr></thead><tbody>
    ${desp.map(d => { const comp = docsOf(a.id, x => x.vinculo?.tipo === "despesa" && x.vinculo.id === d.id);
      return `<tr><td>${fmt(d.data)}</td><td>${esc(label(DESP_CAT, d.categoria))}</td><td>${esc(d.descricao || "")}</td><td class="num">${brl(d.valor)}</td><td>${comp.length ? comp.map(x => `<button type="button" class="link-btn" data-a="webOpenDoc" data-id="${esc(x.id)}">📎 ${esc(x.fileName || "comprovante")}</button>${x.pendingUpload ? ` <small class="osx-up">aguardando envio</small>` : ""}`).join("<br>") : `<span class="osx-warn">sem comprovante</span>`}</td><td>${esc(nameOf(d.responsavel))}</td><td>${ed ? `<button class="btn sm ghost" data-a="osxDesp" data-id="${esc(a.id)}" data-rid="${esc(d.id)}">Editar</button>` : ""}</td></tr>`; }).join("")}
   </tbody></table></div><div class="osx-total">Total: <b>${brl(despTotal(a))}</b></div>` : `<div class="muted">Nenhuma despesa registrada.</div>`}</section>

  ${a.tipo !== "extra" ? `<section class="sec"><h2>Serviços extras nesta O.S.<span class="sp"></span>${(isOwner(a) && ed) || isEd() ? `<button class="btn sm" data-a="osxExtra" data-id="${esc(a.id)}">${ic("plus")}Adicionar serviço extra</button>` : ""}</h2>
   ${extras.length ? extras.map(x => `<button type="button" class="osx-card" data-a="osxOpen" data-id="${esc(x.id)}"><div class="osx-card-top"><b>${esc(x.titulo)}</b><span class="sp"></span>${sitPill(x.situacao)}</div><div class="osx-card-m"><span>${esc(x.motivo || "")}</span>${x.revisao?.decisao ? `<span>Revisão: ${esc(label(DECISAO, x.revisao.decisao))}</span>` : ""}${x.aprovacaoComercial?.status ? `<span>Aprovação comercial: ${esc(label(DECISAO, x.aprovacaoComercial.status))}</span>` : ""}</div></button>`).join("") : `<div class="muted">Demanda fora do escopo? Registre como serviço extra, com motivo, tempo, fotos, materiais e despesas próprios.</div>`}</section>` : ""}

  <section class="sec"><h2>Assinatura do cliente</h2>
   <div>${needsSig(o) ? "" : `<div class="muted" style="margin-bottom:6px">${o?.interna ? "Serviço interno: finaliza com validação interna da gestão." : "Galpão: a assinatura do cliente na entrega ou no aceite é opcional."}</div>`}${sigLabel(sig)}</div>
   ${(isOwner(a) && ed) || isEd() ? `<div class="row" style="margin-top:8px"><button class="btn ${sig.st === "ok" ? "" : "primary"}" data-a="osxSign" data-id="${esc(a.id)}">✍️ ${sig.st === "none" ? "Coletar assinatura" : "Coletar nova assinatura"}</button></div>` : ""}
   ${sigsOf(a.osId).filter(s => (s.escopo || []).includes(a.id)).length > 1 ? `<details style="margin-top:8px"><summary>Assinaturas anteriores</summary>${sigsOf(a.osId).filter(s => (s.escopo || []).includes(a.id)).reverse().map(s => `<div class="li"><span>${fmtDT(s.at)}</span><span style="flex:1">${esc(s.nome)} · resumo ${esc(s.hash)}</span><button type="button" class="btn sm ghost" data-a="osxSigView" data-id="${esc(s.id)}">Ver</button></div>`).join("")}</details>` : ""}
  </section>

  ${isOwner(a) && ed ? `<div class="osx-send"><button class="btn primary" data-a="osxSend" data-id="${esc(a.id)}">Enviar atendimento para revisão</button><span class="muted">Confira horários, fotos, materiais, despesas e assinatura antes de enviar.</span></div>` : ""}
  ${isEd() ? reviewPanel(a) : ""}
  <section class="sec"><h2>Histórico<span class="sp"></span><button class="btn sm" data-a="osxHist" data-id="${esc(a.osId)}" data-atv="${esc(a.id)}">Ver histórico</button></h2><div id="osxHistBox" class="muted">Quem alterou o quê e quando (registrado pelo servidor).</div></section>`;
}
function munckSection(a, ed) {
  const k = a.munck || {}, c = munckCalc(k), f = (key, l, type = "datetime-local") => `<label class="f">${l}<input class="in" type="${type}" ${type === "number" ? 'min="0" step="0.1" inputmode="decimal"' : ""} value="${esc(k[key] ?? "")}" data-c="osxMunck" data-id="${esc(a.id)}" data-k="${key}" ${ed ? "" : "disabled"}></label>`;
  const now = key => ed ? `<button type="button" class="btn sm ghost" data-a="osxMunckNow" data-id="${esc(a.id)}" data-k="${key}">Agora</button>` : "";
  const foto = t => { const l = fotosOf(a.id).filter(d => d.vinculo?.tipo === t); return `${photoGrid(l, ed, { empty: "" })}${ed ? `<button type="button" class="btn sm" data-a="osxPhoto" data-id="${esc(a.id)}" data-link="${t}">📷 Foto do painel</button>` : ""}`; };
  return `<section class="sec osx-munck"><h2>Munck: deslocamento e operação</h2>
   <div class="osx-steps">
    <div class="osx-step"><h3>1. Saída da base</h3><div class="osx-dt">${f("saidaEm", "Data e hora de saída")}${now("saidaEm")}</div>${f("odoSaida", "Odômetro na saída (km)", "number")}${foto("painel_saida")}</div>
    <div class="osx-step"><h3>2. Atendimento</h3><label class="f">Local<input class="in" value="${esc(k.local ?? osOf(a)?.local ?? "")}" data-c="osxMunck" data-id="${esc(a.id)}" data-k="local" ${ed ? "" : "disabled"}></label>
      <div class="osx-dt">${f("chegadaEm", "Chegada ao local")}${now("chegadaEm")}</div><div class="osx-dt">${f("inicioOp", "Início da operação")}${now("inicioOp")}</div><div class="osx-dt">${f("fimOp", "Término da operação")}${now("fimOp")}</div>
      <div class="muted">Descrição, fotos e ocorrências do serviço: use "Registrar execução" e "Fotos do atendimento".</div></div>
    <div class="osx-step"><h3>3. Retorno</h3><div class="osx-dt">${f("retornoEm", "Data e hora de retorno")}${now("retornoEm")}</div>${f("odoRetorno", "Odômetro no retorno (km)", "number")}${foto("painel_retorno")}</div>
   </div>
   <div class="osx-kv osx-calc"><div><span>Quilometragem percorrida</span><b>${c.km != null ? c.km.toLocaleString("pt-BR") + " km" : "—"}</b></div><div><span>Tempo total fora da base</span><b>${fmtDur(c.fora)}</b></div><div><span>Tempo de operação</span><b>${fmtDur(c.op)}</b></div></div>
   ${c.erros.length ? `<div class="banner osx-corr">${c.erros.map(esc).join("<br>")}</div>` : ""}</section>`;
}
function reviewPanel(a) {
  const ed = a.situacao !== "finalizada", rv = a.revisao || {}, ac = a.aprovacaoComercial || {};
  return `<section class="sec osx-review"><h2>Revisão da gestão</h2>
   <div class="row" style="flex-wrap:wrap;gap:8px">${sitPill(a.situacao)}${a.revisao?.em ? `<span class="muted">Última revisão: ${esc(nameOf(a.revisao.por))} em ${fmtDT(a.revisao.em)}</span>` : ""}</div>
   ${ed ? `<div class="row" style="margin-top:8px;flex-wrap:wrap;gap:8px"><button class="btn" data-a="osxReturn" data-id="${esc(a.id)}">Devolver para correção</button><label class="f" style="min-width:180px">Responsável<select class="in" data-c="osxResp" data-id="${esc(a.id)}">${assigneeOpts(a.responsavel)}</select></label><label class="f">Prazo<input class="in" type="date" value="${esc(a.prazo || "")}" data-c="osxAtvF" data-id="${esc(a.id)}" data-k="prazo"></label><label class="f">Situação<select class="in" data-c="osxAtvF" data-id="${esc(a.id)}" data-k="situacao">${opts(SIT.filter(([k]) => k !== "finalizada" && k !== "correcao"), a.situacao)}</select></label></div>` : ""}
   ${a.tipo === "extra" ? `<div class="osx-extra-rev">
     <h3>Decisão sobre o serviço extra</h3>
     <div class="row" style="flex-wrap:wrap;gap:8px"><label class="f">Revisão<select class="in" data-c="osxRev" data-id="${esc(a.id)}" data-k="decisao" ${ed ? "" : "disabled"}>${opts(DECISAO, rv.decisao || "pendente")}</select></label>
     <label class="row" style="gap:6px"><input type="checkbox" data-c="osxRev" data-id="${esc(a.id)}" data-k="noRelatorio" ${rv.noRelatorio !== false ? "checked" : ""} ${ed ? "" : "disabled"}> Constar no relatório final</label></div>
     <h3>Aprovação comercial do extra <small class="muted">(registro separado da assinatura de ciência)</small></h3>
     <div class="osx-kv">${ac.status ? `<div><span>Situação</span><b>${esc(label(DECISAO, ac.status))}</b></div><div><span>Aprovado por (cliente)</span><b>${esc(ac.cliente || "—")}</b></div><div><span>Data</span><b>${ac.em ? fmt(ac.em) : "—"}</b></div><div><span>Forma</span><b>${esc(label(FORMA, ac.forma) || "—")}</b></div><div><span>Valor</span><b>${ac.valor ? brl(ac.valor) : "—"}</b></div>` : `<div><span>Situação</span><b>Não registrada</b></div>`}</div>
     <button class="btn sm" data-a="osxCommercial" data-id="${esc(a.id)}">Registrar aprovação comercial</button></div>` : ""}
  </section>`;
}
function assigneeOpts(cur) {
  const list = [...(W.users || []).filter(u => u.active).map(u => ({ email: u.email, name: u.name })), ...assigneeCache()];
  const seen = new Set(), out = [];
  for (const u of list) { if (!u.email || seen.has(u.email)) continue; seen.add(u.email); out.push([u.email, u.name ? `${u.name} (${u.email})` : u.email]); }
  if (cur && !seen.has(lc(cur))) out.unshift([lc(cur), nameOf(cur)]);
  return opts(out, lc(cur), "Escolha o responsável");
}
async function refreshAssignees() {
  if (!isEd() || !navigator.onLine) return;
  try { const r = await W.api("listAssignees"); localStorage.setItem("osx-assignees", JSON.stringify(r.users || [])); } catch (_) { }
}

/* ================= Seção na tela da O.S. (gestão) ================= */
function osSection(o) {
  const L = atvsOf(o.id), flow = osFlow(o), ed = isEd(), fin = !!o.relatorioFinal, mod = o.modalidade || "campo";
  const sitCount = s => L.filter(a => a.situacao === s).length;
  const g = (k, l, type = "text") => `<label class="f">${l}<input class="in" type="${type}" value="${esc(o[k] ?? "")}" data-c="g" data-coll="sos" data-id="${esc(o.id)}" data-k="${k}" ${ed ? "" : "disabled"}></label>`;
  const relDoc = o.relatorioFinal && byId("docs", o.relatorioFinal.docId);
  return `<section class="sec osx-ossec"><h2>Execução: campo, galpão e Munck<span class="sp"></span>${sitPill(flow)}</h2>
   <div class="formgrid">
    <label class="f">Tipo de atendimento<select class="in" data-c="g" data-coll="sos" data-id="${esc(o.id)}" data-k="modalidade" ${ed ? "" : "disabled"}>${opts(MODAL, mod)}</select></label>
    ${mod === "galpao" ? `<label class="f row" style="gap:6px;align-items:center"><input type="checkbox" data-c="osxInterna" data-id="${esc(o.id)}" ${o.interna ? "checked" : ""} ${ed ? "" : "disabled"}> O.S. interna (sem cliente)</label>${g("equipamentoTxt", "Equipamento atendido")}${g("setor", "Setor")}${g("projetoInterno", "Projeto")}` : ""}
    ${g("contato", "Contato no local")}${g("contatoTelefone", "Telefone / WhatsApp do contato", "tel")}
    <label class="f s4">Serviços previstos (escopo)<textarea class="in" rows="3" data-c="g" data-coll="sos" data-id="${esc(o.id)}" data-k="escopo" ${ed ? "" : "disabled"}>${esc(o.escopo || "")}</textarea></label>
   </div>
   <h3 style="margin-top:12px">Atividades e responsáveis</h3>
   ${L.length ? `<div class="tbwrap"><table class="tb"><thead><tr><th>Atividade</th><th>Responsável</th><th>Prazo</th><th>Situação</th><th class="num">Horas</th><th class="num">Despesas</th><th>Fotos</th><th>Assinatura</th></tr></thead><tbody>
    ${L.map(a => { const st = sigState(a.id); return `<tr><td><a href="#" data-a="osxOpen" data-id="${esc(a.id)}" style="font-weight:600;color:var(--ink)">${esc(a.titulo || "Atividade")}</a>${a.tipo === "extra" ? ` <span class="osx-mod">Extra${a.revisao?.decisao ? " · " + esc(label(DECISAO, a.revisao.decisao)) : ""}</span>` : ""}</td><td>${esc(nameOf(a.responsavel))}</td><td>${a.prazo ? fmt(a.prazo) : "—"}</td><td>${sitPill(a.situacao)}</td><td class="num">${fmtDur(execMin(a))}</td><td class="num">${brl(despTotal(a))}</td><td>${fotosOf(a.id).length}</td><td>${st.st === "ok" ? "✔ válida" : st.st === "old" ? `<span class="osx-warn">nova necessária</span>` : "—"}</td></tr>`; }).join("")}
   </tbody></table></div>` : `<div class="muted">Nenhuma atividade. Divida o serviço em atividades e defina um responsável para cada uma.</div>`}
   ${ed && !fin ? `<div class="row" style="margin-top:8px"><button class="btn sm primary" data-a="osxAddAtv" data-id="${esc(o.id)}">${ic("plus")}Adicionar atividade prevista</button></div>` : ""}
   ${L.length ? `<div class="osx-flow"><span>A fazer: <b>${sitCount("afazer")}</b></span><span>Em execução: <b>${sitCount("execucao")}</b></span><span>Aguardando revisão: <b>${sitCount("revisao")}</b></span><span>Correção: <b>${sitCount("correcao")}</b></span><span>Finalizadas: <b>${sitCount("finalizada")}</b></span></div>` : ""}
   ${o.validacaoInterna ? `<div class="okbox">Validação interna: ${esc(nameOf(o.validacaoInterna.por))} em ${fmtDT(o.validacaoInterna.em)}${o.validacaoInterna.obs ? ` — ${esc(o.validacaoInterna.obs)}` : ""}</div>` : ""}
   ${fin ? `<div class="okbox">Relatório final gerado por ${esc(nameOf(o.relatorioFinal.por))} em ${fmtDT(o.relatorioFinal.em)}${relDoc ? ` · ${docLinkHTML(relDoc, "link-btn")}` : ""}</div>` : ""}
   <div class="row osx-osbtns">
    ${ed && !fin && L.length ? `<button class="btn primary" data-a="osxFinalize" data-id="${esc(o.id)}">Aprovar e finalizar relatório</button>` : ""}
    ${fin ? `<button class="btn" data-a="osxReportGet" data-id="${esc(o.id)}">${ic("pdf")}Baixar relatório final</button>` : ""}
    ${fin && W.isAdmin() ? `<label class="row" style="gap:6px"><input type="checkbox" data-c="osxShare" data-id="${esc(o.id)}" ${o.compartilhamento?.autorizado ? "checked" : ""}> Autorizar compartilhamento com o cliente</label>` : ""}
    ${fin && W.isAdmin() && o.compartilhamento?.autorizado ? `<button class="btn primary osx-wa" data-a="osxWhats" data-id="${esc(o.id)}">Enviar pelo WhatsApp</button>` : ""}
    <button class="btn sm" data-a="osxHist" data-id="${esc(o.id)}">Histórico da O.S.</button>
   </div>
   ${(o.envios || []).length ? `<details style="margin-top:8px"><summary>Envios ao cliente (${o.envios.length})</summary>${[...o.envios].reverse().map(e => `<div class="li"><span>${fmtDT(e.em)}</span><span style="flex:1">${esc(e.canal)} · ${esc(e.destino || "")} · ${esc(e.status)}</span><span class="muted">${esc(nameOf(e.por))}</span></div>`).join("")}</details>` : ""}
   <div id="osxHistBox"></div>
  </section>`;
}

/* ================= Ações ================= */
function execModal(a, rid) {
  const x = (a.execucoes || []).find(r => r.id === rid) || {};
  formModal("exec:" + a.id + ":" + (rid || "novo"), { title: rid ? "Editar registro de execução" : "Registrar execução", ok: "Salvar", restore: !rid,
    body: `<div class="grid3">${fIn("data", "Data", x.data || todayISO(), "date")}<label class="f">Início<div class="row" style="flex-wrap:nowrap"><input class="in" name="inicio" type="time" value="${esc(x.inicio || "")}"><button type="button" class="btn sm ghost" data-a="osxNowField" data-f="inicio">Agora</button></div></label><label class="f">Término<div class="row" style="flex-wrap:nowrap"><input class="in" name="fim" type="time" value="${esc(x.fim || "")}"><button type="button" class="btn sm ghost" data-a="osxNowField" data-f="fim">Agora</button></div></label></div>
      ${fTa("descricao", "Serviço executado", x.descricao || "", 4)}${fTa("ocorrencias", "Ocorrências", x.ocorrencias || "", 2)}${fTa("pendencias", "Pendências", x.pendencias || "", 2)}${fTa("proximos", "Próximos passos", x.proximos || "", 2)}
      <div class="muted">Duração calculada automaticamente. Fotos: use "Adicionar fotos" depois de salvar.</div>`,
    onSubmit: f => {
      if (!f.data || !f.inicio) { toast("Informe a data e a hora de início."); return false; }
      if (f.fim && durMin(f.inicio, f.fim) <= 0) { toast("A hora de término precisa ser depois da hora de início."); return false; }
      if (!f.descricao.trim()) { toast("Descreva o serviço executado."); return false; }
      const r = putAtv(a.id, n => { const row = { id: rid || uid(), data: f.data, inicio: f.inicio, fim: f.fim, descricao: f.descricao.trim(), ocorrencias: f.ocorrencias.trim(), pendencias: f.pendencias.trim(), proximos: f.proximos.trim(), por: me() };
        n.execucoes = rid ? (n.execucoes || []).map(e => e.id === rid ? { ...e, ...row } : e) : [...(n.execucoes || []), row]; if (n.situacao === "afazer") n.situacao = "execucao"; });
      if (!r) return false; dropDraft("exec:" + a.id + ":" + (rid || "novo")); toast("Execução registrada.");
    } });
}
function photoModal(a, link, rid, replaceId) {
  const execs = (a.execucoes || []).map(x => ["exec:" + x.id, `Execução de ${fmt(x.data)} ${x.inicio || ""}`]), mats = (a.materiais || []).map(m => ["mat:" + m.id, `Material: ${m.item}`]);
  const linkOpts = [...PHOTO_LINK.map(([k, l]) => [k, l]), ...execs, ...mats];
  const def = rid ? (link === "levado" ? "mat:" + rid : "exec:" + rid) : (link || "geral");
  modal({ title: replaceId ? "Substituir anexo" : "Adicionar fotos", ok: "Salvar fotos",
    body: `<div class="row" style="gap:8px;flex-wrap:wrap"><label class="btn osx-pick">📷 Câmera<input type="file" accept="image/*" capture="environment" id="osxCam" hidden></label><label class="btn osx-pick">🖼️ Galeria / arquivo<input type="file" accept="image/*,application/pdf" ${replaceId ? "" : "multiple"} id="osxGal" hidden></label></div>
      <div id="osxPrev" class="osx-photos" style="margin-top:8px"><div class="muted">Nenhuma foto escolhida.</div></div>
      ${fIn("legenda", "Legenda", "")}<label class="f">Vínculo<select class="in" name="vinculo">${opts(linkOpts, def)}</select></label>`,
    onSubmit: f => {
      const files = W._osxFiles || []; if (!files.length) { toast("Escolha ao menos uma foto."); return false; }
      const [tipo, id] = String(f.vinculo || "geral").split(":");
      const meta = tipo === "exec" ? { tipo: "execucao", id } : tipo === "mat" ? { tipo: link === "trazido" ? "trazido" : "material", id } : { tipo, id: "" };
      W._osxFiles = [];
      addFiles(a.id, files, { ...meta, legenda: f.legenda.trim(), substitui: replaceId || "" }).then(done => { if (done.length) toast(`${done.length} foto(s) salva(s) neste aparelho. O envio ao servidor acontece em segundo plano.`); });
    } });
  W._osxFiles = [];
  const prev = () => { const box = document.getElementById("osxPrev"); if (!box) return; const fs = W._osxFiles; box.innerHTML = fs.length ? fs.map((f, i) => `<figure class="osx-ph">${/^image\//.test(f.type) ? `<img src="${URL.createObjectURL(f)}" alt="prévia">` : `<div class="osx-file">📄 ${esc(f.name)}</div>`}<figcaption>${esc(f.name)} · ${(f.size / 1048576).toFixed(1)} MB</figcaption><button type="button" class="btn sm ghost" data-a="osxDropFile" data-v="${i}">Remover</button></figure>`).join("") : `<div class="muted">Nenhuma foto escolhida.</div>`; };
  W._osxPrev = prev;
  ["osxCam", "osxGal"].forEach(id => document.getElementById(id)?.addEventListener("change", e => { W._osxFiles = replaceId ? [...e.target.files].slice(0, 1) : [...W._osxFiles, ...e.target.files]; e.target.value = ""; prev(); }));
}
function matModal(a, rid) {
  const m = (a.materiais || []).find(x => x.id === rid) || {};
  const stock = (typeof stockItemOpts === "function" ? stockItemOpts() : []);
  const items = live(S.items).map(i => i.nome).filter(Boolean);
  formModal("mat:" + a.id + ":" + (rid || "novo"), { title: rid ? "Editar material" : "Adicionar material ou insumo", ok: "Salvar", restore: !rid,
    body: `<label class="f">Item<input class="in" name="itemNome" list="osxItems" value="${esc(m.item || "")}" autocomplete="off"></label><datalist id="osxItems">${items.map(n => `<option value="${esc(n)}">`).join("")}</datalist>
      <div class="grid2">${fIn("unidade", "Unidade", m.unidade || "un")}${fIn("data", "Data", m.data || todayISO(), "date")}</div>
      <div class="grid2">${fSel("origem", "Origem / destino", MAT_ORIG, m.origem || "betelmix")}${fSel("natureza", "Tipo", MAT_NAT, m.natureza || "consumivel")}</div>
      ${stock.length && isEd() ? fSel("itemId", "Item do estoque (baixa na finalização)", stock, m.itemId || "", "Não controlar no estoque") : ""}
      <div class="grid3">${fIn("qtdSaida", "Levado / recebido", m.qtdSaida ?? "", "number", 'min="0" step="any" inputmode="decimal"')}${fIn("qtdConsumida", "Aplicado / instalado", m.qtdConsumida ?? "", "number", 'min="0" step="any" inputmode="decimal"')}${fIn("qtdDevolvida", "Devolvido / trazido", m.qtdDevolvida ?? "", "number", 'min="0" step="any" inputmode="decimal"')}</div>
      ${fIn("obs", "Observação", m.obs || "")}
      <div class="muted">Ferramentas e equipamentos retornáveis não são consumidos: informe o que saiu e o que voltou. Fotos do material levado e trazido: botão "Foto" na lista.</div>`,
    onSubmit: f => {
      if (!f.itemNome.trim()) { toast("Informe o item."); return false; }
      const q = k => f[k] === "" ? "" : num(f[k]);
      if (f.natureza === "retornavel" && num(f.qtdConsumida) > 0) { toast("Ferramenta ou equipamento retornável não é consumido. Deixe \"Aplicado\" em branco."); return false; }
      if ([f.qtdSaida, f.qtdConsumida, f.qtdDevolvida].some(v => v !== "" && num(v) < 0)) { toast("Quantidades não podem ser negativas."); return false; }
      if (f.qtdSaida !== "" && num(f.qtdConsumida) + num(f.qtdDevolvida) > num(f.qtdSaida) + 1e-9) { toast("Aplicado + devolvido passa do que foi levado. Confira as quantidades."); return false; }
      const r = putAtv(a.id, n => { const row = { id: rid || uid(), item: f.itemNome.trim(), unidade: f.unidade.trim(), data: f.data, origem: f.origem, natureza: f.natureza, itemId: f.itemId !== undefined ? f.itemId : (m.itemId || ""), qtdSaida: q("qtdSaida"), qtdConsumida: f.natureza === "retornavel" ? "" : q("qtdConsumida"), qtdDevolvida: q("qtdDevolvida"), obs: f.obs.trim(), responsavel: m.responsavel || me() };
        n.materiais = rid ? (n.materiais || []).map(x => x.id === rid ? { ...x, ...row } : x) : [...(n.materiais || []), row]; if (n.situacao === "afazer") n.situacao = "execucao"; });
      if (!r) return false; dropDraft("mat:" + a.id + ":" + (rid || "novo")); toast("Material salvo.");
    } });
}
function despModal(a, rid) {
  const d = (a.despesas || []).find(x => x.id === rid) || {};
  formModal("desp:" + a.id + ":" + (rid || "novo"), { title: rid ? "Editar despesa" : "Adicionar despesa", ok: "Salvar", restore: !rid,
    body: `<div class="grid2">${fSel("categoria", "Categoria", DESP_CAT, d.categoria || "combustivel")}${fIn("data", "Data", d.data || todayISO(), "date")}</div>
      <div class="grid2">${fIn("valor", "Valor (R$)", d.valor ?? "", "number", 'min="0" step="0.01" inputmode="decimal"')}${fIn("descricao", "Descrição", d.descricao || "")}</div>
      <label class="f">Comprovante (foto ou PDF da nota/recibo)<input class="in" type="file" name="__f" id="osxComp" accept="image/*,application/pdf" capture="environment"></label>
      <div id="osxCompPrev" class="muted">${rid ? "Para trocar o comprovante, escolha um novo arquivo: o anterior fica no histórico." : ""}</div>`,
    onSubmit: f => {
      if (!(num(f.valor) > 0)) { toast("Informe o valor da despesa."); return false; }
      const file = document.getElementById("osxComp")?.files?.[0], id = rid || uid();
      const r = putAtv(a.id, n => { const row = { id, categoria: f.categoria, data: f.data, valor: r2(num(f.valor)), descricao: f.descricao.trim(), responsavel: d.responsavel || me() };
        n.despesas = rid ? (n.despesas || []).map(x => x.id === rid ? { ...x, ...row } : x) : [...(n.despesas || []), row]; if (n.situacao === "afazer") n.situacao = "execucao"; });
      if (!r) return false; dropDraft("desp:" + a.id + ":" + (rid || "novo"));
      if (file) { const old = docsOf(a.id, x => x.vinculo?.tipo === "despesa" && x.vinculo.id === id)[0]; addFiles(a.id, [file], { tipo: "despesa", id, legenda: `Comprovante: ${label(DESP_CAT, f.categoria)} ${brl(f.valor)}`, substitui: old?.id || "" }).then(x => x.length && toast("Comprovante salvo. O envio acontece em segundo plano.")); }
      else toast(rid ? "Despesa atualizada." : "Despesa registrada. Lembre de anexar o comprovante.");
    } });
  setTimeout(() => document.getElementById("osxComp")?.addEventListener("change", e => { const f = e.target.files?.[0], b = document.getElementById("osxCompPrev"); if (b) b.innerHTML = f ? (/^image\//.test(f.type) ? `<img src="${URL.createObjectURL(f)}" alt="comprovante" style="max-width:160px;border-radius:6px">` : `📄 ${esc(f.name)}`) : ""; }), 30);
}
function extraModal(a, editId) {
  const x = editId ? byId("osAtv", editId) : {};
  formModal("extra:" + (editId || a.id), { title: editId ? "Editar serviço extra" : "Adicionar serviço extra", ok: editId ? "Salvar" : "Criar serviço extra", restore: !editId,
    body: `<div class="banner">Use para demandas fora do escopo da O.S. A gestão revisa o extra separadamente e decide se ele entra no relatório. A aprovação comercial também é registrada à parte.</div>
      ${fIn("titulo", "Serviço solicitado / executado", x.titulo || "")}${fTa("descricao", "Descrição", x.descricao || "", 3)}${fTa("motivo", "Motivo", x.motivo || "", 2)}${fIn("solicitadoPor", "Quem solicitou (quando aplicável)", x.solicitadoPor || "")}`,
    onSubmit: f => {
      if (!f.titulo.trim()) { toast("Informe o serviço extra."); return false; }
      if (editId) { if (!putAtv(editId, n => { n.titulo = f.titulo.trim(); n.descricao = f.descricao.trim(); n.motivo = f.motivo.trim(); n.solicitadoPor = f.solicitadoPor.trim(); }, "Serviço extra atualizado.")) return false; dropDraft("extra:" + editId); return; }
      const resp = isOwner(a) ? me() : lc(a.responsavel);
      const n = { id: uid(), osId: a.osId, paiId: a.id, tipo: "extra", titulo: f.titulo.trim(), descricao: f.descricao.trim(), motivo: f.motivo.trim(), solicitadoPor: f.solicitadoPor.trim(), responsavel: resp, responsavelNome: nameOf(resp), prazo: a.prazo || "", situacao: "execucao", execucoes: [], materiais: [], despesas: [], createdAt: nowISO(), criadoPor: me() };
      const msg = W.clientCheck("osAtv", null, n); if (msg) { toast(msg); return false; }
      Store.put("osAtv", n); dropDraft("extra:" + a.id); toast("Serviço extra criado. Registre tempo, fotos, materiais e despesas dele.");
      setTimeout(() => setView("atv", n.id), 30);
    } });
}
function signModal(a) {
  const o = osOf(a);
  const elig = atvsOf(a.osId).filter(x => x.situacao !== "finalizada" && (isEd() || isOwner(x)) && !(x.tipo === "extra" && x.revisao?.decisao === "recusado"));
  const pre = new Set([a.id, ...elig.filter(x => x.paiId === a.id || x.id === a.paiId).map(x => x.id)]);
  const prev = sigsOf(a.osId).filter(s => (s.escopo || []).includes(a.id)).pop();
  modal({ title: "Assinatura do cliente", ok: "Confirmar assinatura",
    body: `<div class="muted">Mostre ao cliente o resumo abaixo para conferência. A assinatura fica ligada a esta versão do resumo: se algo for alterado depois, o app pede nova assinatura.</div>
      ${elig.length > 1 ? `<div class="osx-scope">${elig.map(x => `<label class="row" style="gap:6px"><input type="checkbox" class="osxScope" value="${esc(x.id)}" ${pre.has(x.id) ? "checked" : ""}> ${esc(x.titulo)}${x.tipo === "extra" ? " (extra)" : ""}</label>`).join("")}</div>` : ""}
      <pre class="osx-resumo" id="osxResumo"></pre>
      <div class="grid2">${fIn("nome", "Nome do cliente ou representante", o?.contato || "", "text", 'autocomplete="name"')}${fIn("documento", "Documento / cargo (opcional)", "")}</div>
      <div class="osx-padwrap"><canvas id="osxPad" class="osx-pad" aria-label="Área para assinar com o dedo"></canvas><button type="button" class="btn sm ghost" data-a="osxPadClear">Limpar</button></div>
      <div class="muted">Assine com o dedo ou o mouse dentro do quadro. Data e hora são registradas ao confirmar.</div>`,
    onSubmit: f => {
      const ids = [...document.querySelectorAll(".osxScope:checked")].map(i => i.value); if (!ids.length && elig.length > 1) { toast("Marque ao menos uma atividade."); return false; }
      const escopo = ids.length ? ids : [a.id];
      if (!f.nome.trim()) { toast("Informe o nome de quem assina."); return false; }
      const pad = document.getElementById("osxPad"); if (!pad?._drawn) { toast("Peça para o cliente assinar no quadro."); return false; }
      const resumo = resumoTexto(a.osId, escopo);
      const out = document.createElement("canvas"), sc = Math.min(1, 700 / pad.width); out.width = Math.round(pad.width * sc); out.height = Math.round(pad.height * sc);
      const cx = out.getContext("2d"); cx.fillStyle = "#fff"; cx.fillRect(0, 0, out.width, out.height); cx.drawImage(pad, 0, 0, out.width, out.height);
      const rec = { id: uid(), osId: a.osId, escopo, tipo: o?.modalidade === "munck" ? "aceite" : "ciencia", nome: f.nome.trim(), documento: f.documento.trim(), at: nowISO(), resumo, hash: cyrb(resumo), img: out.toDataURL("image/png"), coletadoPor: me(), substitui: prev?.id || "", geo: "" };
      const msg = W.clientCheck("osAss", null, rec); if (msg) { toast(msg); return false; }
      Store.put("osAss", rec); toast("Assinatura registrada.");
    } });
  const upd = () => { const ids = [...document.querySelectorAll(".osxScope:checked")].map(i => i.value); const el = document.getElementById("osxResumo"); if (el) el.textContent = resumoTexto(a.osId, ids.length ? ids : [a.id]); };
  document.querySelectorAll(".osxScope").forEach(i => i.addEventListener("change", upd)); upd();
  setupPad();
}
function setupPad() {
  const c = document.getElementById("osxPad"); if (!c) return;
  const r = c.getBoundingClientRect(), dpr = Math.max(1, window.devicePixelRatio || 1);
  c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr);
  const x = c.getContext("2d"); x.lineWidth = 2.4 * dpr; x.lineCap = "round"; x.lineJoin = "round"; x.strokeStyle = "#111";
  let down = false, last = null;
  const pos = e => { const b = c.getBoundingClientRect(); return [(e.clientX - b.left) * dpr, (e.clientY - b.top) * dpr]; };
  c.addEventListener("pointerdown", e => { down = true; last = pos(e); c.setPointerCapture(e.pointerId); e.preventDefault(); });
  c.addEventListener("pointermove", e => { if (!down) return; const p = pos(e); x.beginPath(); x.moveTo(last[0], last[1]); x.lineTo(p[0], p[1]); x.stroke(); last = p; c._drawn = true; e.preventDefault(); });
  const up = () => { down = false; }; c.addEventListener("pointerup", up); c.addEventListener("pointercancel", up);
}
function sendToReview(a) {
  const o = osOf(a), mine = atvsOf(a.osId).filter(x => isOwner(x) && SIT_OWNER_EDIT.includes(x.situacao || "afazer"));
  const probs = [];
  for (const x of mine) {
    const nm = `"${x.titulo}"`;
    if (!(x.execucoes || []).some(e => e.descricao && e.inicio && e.fim)) probs.push(`${nm}: registre ao menos uma execução com hora de início, término e descrição.`);
    execErrors(x).forEach(e => probs.push(`${nm}: ${e}`));
    if (o?.modalidade === "munck" && x.tipo !== "extra") { const c = munckCalc(x.munck); if (!c.completo) probs.push(`${nm}: complete saída, atendimento e retorno do Munck (horários e odômetros).`); c.erros.forEach(e => probs.push(`${nm}: ${e}`)); if (!fotosOf(x.id).some(d => d.vinculo?.tipo === "painel_saida") || !fotosOf(x.id).some(d => d.vinculo?.tipo === "painel_retorno")) probs.push(`${nm}: falta a foto do painel na saída ou no retorno.`); }
    (x.materiais || []).forEach(m => { if (m.natureza === "retornavel" && matSaldo(m) > 0) probs.push(`${nm}: ${m.item} não foi devolvido (saldo ${fmtQ(matSaldo(m))}). Registre a devolução ou explique em observação.`); });
    (x.despesas || []).forEach(d => { if (!docsOf(x.id, z => z.vinculo?.tipo === "despesa" && z.vinculo.id === d.id).length) probs.push(`${nm}: despesa de ${brl(d.valor)} (${label(DESP_CAT, d.categoria)}) sem comprovante.`); });
    if (needsSig(o) && sigState(x.id).st !== "ok") probs.push(`${nm}: ${sigState(x.id).st === "old" ? "o resumo mudou depois da assinatura; colete nova assinatura" : "colete a assinatura do cliente"}.`);
  }
  const hard = probs.filter(p => !/não foi devolvido|sem comprovante/.test(p)), soft = probs.filter(p => /não foi devolvido|sem comprovante/.test(p));
  if (hard.length) { modal({ title: "Falta completar o atendimento", ok: "Entendi", body: `<ul class="osx-probs">${hard.map(p => `<li>${esc(p)}</li>`).join("")}${soft.map(p => `<li class="muted">${esc(p)}</li>`).join("")}</ul>`, onSubmit: () => { } }); return; }
  confirmBox(`Enviar ${mine.length} atividade(s) da ${esc(o?.numero || "O.S.")} para revisão?${soft.length ? `<ul class="osx-probs">${soft.map(p => `<li>${esc(p)}</li>`).join("")}</ul>` : ""}<div class="muted">Depois de enviar, as atividades ficam bloqueadas até a revisão.</div>`, () => {
    mine.forEach(x => putAtv(x.id, n => { n.situacao = "revisao"; n.enviadoRevisaoEm = nowISO(); }));
    toast("Atendimento enviado para revisão."); setView("atividades");
  }, "Enviar para revisão");
}

/* ---------------- revisão e finalização ---------------- */
async function finalizeOS(o) {
  const L = atvsOf(o.id), inc = includedAtvs(o), probs = [];
  L.forEach(a => { if (!["revisao", "finalizada"].includes(a.situacao)) probs.push(`"${a.titulo}" está ${label(SIT, a.situacao).toLowerCase()}: o responsável ainda não enviou para revisão.`); if (a.tipo === "extra" && (a.revisao?.decisao || "pendente") === "pendente") probs.push(`Serviço extra "${a.titulo}": decida se é aprovado ou recusado.`); });
  inc.forEach(a => { execErrors(a).forEach(e => probs.push(`"${a.titulo}": ${e}`)); if (o.modalidade === "munck" && a.tipo !== "extra") munckCalc(a.munck).erros.forEach(e => probs.push(`"${a.titulo}": ${e}`)); });
  const sigOk = inc.every(a => sigState(a.id).st === "ok");
  if (needsSig(o)) inc.forEach(a => { const st = sigState(a.id); if (st.st !== "ok") probs.push(`"${a.titulo}": ${st.st === "old" ? "o resumo mudou após a assinatura. É preciso nova assinatura do cliente para finalizar a versão corrigida." : "falta a assinatura do cliente."}`); });
  if (probs.length) { modal({ title: "Ainda não dá para finalizar", ok: "Entendi", body: `<ul class="osx-probs">${probs.map(p => `<li>${esc(p)}</li>`).join("")}</ul>`, onSubmit: () => { } }); return; }
  const internal = !needsSig(o) && !sigOk;
  modal({ title: `Finalizar ${esc(o.numero)}`, ok: "Finalizar e gerar PDF",
    body: `<div>Confira antes: horários, fotos, serviços previstos, extras, materiais, despesas e assinatura. Ao finalizar:</div>
      <ul><li>as atividades ficam finalizadas e bloqueadas;</li><li>os insumos da BetelMIX ligados ao estoque têm a baixa registrada (sem duplicar);</li><li>o relatório final em PDF é gerado e arquivado na O.S.</li></ul>
      ${internal ? `<h3>Validação interna</h3>${fIn("valPor", "Validado por", W.me?.name || me())}${fTa("valObs", "Observação da validação", "", 2)}` : ""}`,
    onSubmit: f => { if (internal && !String(f.valPor || "").trim()) { toast("Informe quem validou."); return false; } doFinalize(o.id, internal ? { por: me(), nome: f.valPor.trim(), obs: (f.valObs || "").trim(), em: nowISO() } : null); } });
}
async function doFinalize(osId, val) {
  const o = byId("sos", osId), inc = includedAtvs(o);
  // baixa de estoque sem duplicar: cada linha de material tem uma chave; posta só a diferença ainda não lançada
  if (W.level("estoque") >= 2 && typeof postMove === "function") {
    for (const a of inc) for (const m of (a.materiais || [])) {
      if (m.origem !== "betelmix" || m.natureza === "retornavel" || !m.itemId) continue;
      const key = `${a.id}:${m.id}`, posted = S.moves.filter(x => x.origem?.linha === key && !x.estornoDe && !(typeof isReversed === "function" && isReversed(x.id))).reduce((t, x) => t + (x.linhas || []).reduce((s, l) => s + (x.tipo === "saida" ? num(l.qtd) : x.tipo === "devolucao" ? -num(l.qtd) : 0), 0), 0);
      const diff = r2(num(m.qtdConsumida) - posted); if (Math.abs(diff) < 1e-9) continue;
      const mv = postMove({ tipo: diff > 0 ? "saida" : "devolucao", linhas: [{ itemId: m.itemId, qtd: Math.abs(diff) }], origem: { tipo: "os", id: o.id, numero: o.numero, linha: key }, obs: `${o.numero} · ${a.titulo} · ${m.item}` });
      if (!mv) { toast(`Baixa de estoque de ${m.item} não registrada. Corrija o estoque e finalize de novo (nada é lançado em dobro).`); return; }
    }
  } else if (inc.some(a => (a.materiais || []).some(m => m.itemId && m.origem === "betelmix" && m.natureza !== "retornavel"))) toast("Sem permissão no Estoque: a baixa dos insumos não foi lançada. Peça a quem cuida do estoque.");
  const T = nowISO();
  atvsOf(o.id).forEach(a => { if (a.situacao !== "finalizada") putAtv(a.id, n => { n.situacao = "finalizada"; n.finalizadaEm = T; n.finalizadaPor = me(); n.revisao = { ...(n.revisao || {}), por: me(), em: T }; }); });
  mut("sos", o.id, n => { if (val) n.validacaoInterna = val; n.fluxo = "finalizada"; if (OS_OPEN.includes(n.status) || n.status === "aberta") n.status = "concluida"; n.execucao = n.execucao || todayISO(); }, "Execução revisada e finalizada");
  try {
    const { blob, name } = await reportPDF(byId("sos", o.id));
    const file = new File([blob], name, { type: "application/pdf" });
    const d = await window.OneDriveSync.uploadDocument(file, "O.S. — relatórios", "os:" + o.id);
    Store.put("docs", { ...d, kind: "relatorio_os", osId: o.id, legenda: "Relatório final" });
    blobCache.set(d.id, blob);
    mut("sos", o.id, n => { n.relatorioFinal = { docId: d.id, em: nowISO(), por: me(), versao: ((n.relatorioFinal?.versao) || 0) + 1 }; }, "Relatório final gerado");
    toast("O.S. finalizada e relatório arquivado."); await saveFile(name, blob);
  } catch (e) { console.error(e); toast("A O.S. foi finalizada, mas o PDF não foi gerado: " + (e.message || e) + ". Use \"Aprovar e finalizar\" de novo quando estiver online."); mut("sos", o.id, n => { n.fluxo = "revisao"; }); }
}

/* ---------------- relatório PDF (padrão visual BetelMIX) ---------------- */
// foto para o PDF: JPEG de no máximo 1100 px, para o relatório ficar leve para envio pelo WhatsApp
async function pdfPhoto(blob) {
  const bmp = await createImageBitmap(blob), sc = Math.min(1, 1100 / Math.max(bmp.width, bmp.height));
  const cv = document.createElement("canvas"); cv.width = Math.round(bmp.width * sc); cv.height = Math.round(bmp.height * sc);
  const x = cv.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, cv.width, cv.height); x.drawImage(bmp, 0, 0, cv.width, cv.height);
  return { src: cv.toDataURL("image/jpeg", 0.72), w: cv.width, h: cv.height };
}
async function reportPDF(o) {
  if (!window.jspdf?.jsPDF) throw new Error("gerador de PDF indisponível; recarregue a página");
  const { jsPDF } = window.jspdf, doc = new jsPDF({ unit: "mm", format: "a4" }), e = S.settings.empresa || {}, M = 16, Wd = 210, ACC = PDF_BRAND_BURGUNDY;
  const internal = !!o.interna, title = internal ? `Relatório de serviço interno ${o.numero}` : `Relatório de atendimento ${o.numero}`;
  let y = pdfBrandHeader(doc, e, title, { margin: M });
  doc.setFont("helvetica", "bold"); doc.setFontSize(15); doc.setTextColor(...ACC); doc.text(pdfTxt(title.toUpperCase()), M, y); doc.setTextColor(30); y += 6;
  const tb = (head, body, o2 = {}) => { doc.autoTable({ startY: y, head: head ? [head.map(pdfTxt)] : undefined, body: body.map(r => r.map(c => pdfTxt(c))), margin: { left: M, right: M, top: 38, bottom: 22 }, styles: { fontSize: 8.8, cellPadding: 1.8, textColor: 40, lineColor: [225, 221, 223] }, headStyles: { fillColor: ACC, textColor: 255 }, ...o2 }); y = doc.lastAutoTable.finalY + 5; };
  const ensure = h => { if (y + h > 275) { doc.addPage(); y = 42; } };
  const inc = includedAtvs(o).filter(a => a.tipo !== "extra" || a.revisao?.noRelatorio !== false);
  const datas = [...new Set(inc.flatMap(a => (a.execucoes || []).map(x => x.data)).filter(Boolean))].sort();
  const p = byId("partners", o.partnerId) || {};
  tb(null, [["O.S.", `${o.numero}${o.tipo ? " · " + label(OS_TYPES, o.tipo) : ""}`], [internal ? "Identificação interna" : "Cliente", internal ? clientName(o) : (p.razao || clientName(o))], ["Tipo de atendimento", modalLabel(o)], ["Local", o.local || (inc[0]?.munck?.local) || ""], ["Data(s)", datas.map(fmt).join(", ")], ["Responsável(is)", [...new Set(inc.map(a => nameOf(a.responsavel)))].join(", ")], ...(o.contato ? [["Contato", o.contato]] : []), ...(o.equipamentoTxt || o.setor || o.projetoInterno ? [["Equipamento / setor / projeto", [o.equipamentoTxt, o.setor, o.projetoInterno].filter(Boolean).join(" · ")]] : [])], { theme: "plain", columnStyles: { 0: { fontStyle: "bold", cellWidth: 48 } } });
  if (o.escopo || o.problema) tb(["Serviços previstos"], [[o.escopo || o.problema]], { theme: "grid" });
  for (const a of inc) {
    ensure(30);
    const ex = a.tipo === "extra";
    const desc = ex ? [a.descricao && "Solicitado/executado: " + a.descricao, a.motivo && "Motivo: " + a.motivo, a.solicitadoPor && "Solicitado por: " + a.solicitadoPor, a.aprovacaoComercial?.status === "aprovado" && `Aprovação comercial: ${a.aprovacaoComercial.cliente || ""} em ${fmt(a.aprovacaoComercial.em)} (${label(FORMA, a.aprovacaoComercial.forma)})`].filter(Boolean).join("\n") : (a.descricao || "");
    if (desc) tb([`${ex ? "Serviço extra" : "Serviço executado"}: ${a.titulo}`], [[desc]], { theme: "grid" });
    else { doc.setFont("helvetica", "bold"); doc.setFontSize(10.5); doc.setTextColor(...ACC); doc.text(pdfTxt(`${ex ? "Serviço extra" : "Serviço executado"}: ${a.titulo}`), M, y + 2); doc.setTextColor(30); y += 6; }
    const ex2 = [...(a.execucoes || [])].sort((x1, x2) => `${x1.data}${x1.inicio}`.localeCompare(`${x2.data}${x2.inicio}`));
    if (ex2.length) tb(["Data", "Início", "Término", "Duração", "Descrição / ocorrências / pendências"], ex2.map(x => [fmt(x.data), x.inicio || "", x.fim || "", fmtDur(durMin(x.inicio, x.fim)), [x.descricao, x.ocorrencias && "Ocorrências: " + x.ocorrencias, x.pendencias && "Pendências: " + x.pendencias, x.proximos && "Próximos passos: " + x.proximos].filter(Boolean).join("\n")]), { columnStyles: { 0: { cellWidth: 20 }, 1: { cellWidth: 14 }, 2: { cellWidth: 16 }, 3: { cellWidth: 16 } } });
    if (o.modalidade === "munck" && a.munck && !ex) { const k = a.munck, c = munckCalc(k); tb(["Munck: deslocamento e operação", ""], [["Saída da base", fmtDTl(k.saidaEm)], ["Chegada ao local", fmtDTl(k.chegadaEm)], ["Início / término da operação", `${fmtDTl(k.inicioOp)} / ${fmtDTl(k.fimOp)}`], ["Retorno à base", fmtDTl(k.retornoEm)], ["Local", k.local || o.local || ""], ["Odômetro saída / retorno", `${k.odoSaida ?? ""} / ${k.odoRetorno ?? ""} km`], ["Quilometragem percorrida", c.km != null ? c.km.toLocaleString("pt-BR") + " km" : ""], ["Tempo total fora da base", fmtDur(c.fora)], ["Tempo de operação", fmtDur(c.op)]], { columnStyles: { 0: { fontStyle: "bold", cellWidth: 60 } } }); }
    const mats = (a.materiais || []).filter(m => num(m.qtdConsumida) > 0);
    if (mats.length) tb(["Material aplicado", "Qtd", "Un", "Origem"], mats.map(m => [m.item, fmtQ(m.qtdConsumida), m.unidade || "", label(MAT_ORIG, m.origem)]), { columnStyles: { 1: { halign: "right", cellWidth: 18 }, 2: { cellWidth: 14 }, 3: { cellWidth: 38 } } });
  }
  // fotos selecionadas
  const fotos = inc.flatMap(a => fotosOf(a.id).filter(d => d.noRelatorio !== false && (/^image\/(jpeg|png)/.test(d.mime || "") || /\.(jpe?g|png)$/i.test(d.fileName || ""))));
  if (fotos.length) {
    ensure(85); doc.setFont("helvetica", "bold"); doc.setFontSize(11); doc.setTextColor(...ACC); doc.text(pdfTxt("Registro fotográfico"), M, y); doc.setTextColor(30); y += 4;
    const cw = (Wd - 2 * M - 6) / 2; let col = 0, rowH = 0;
    for (const d of fotos) {
      let ph; try { const b = await getBlob(d.id); if (!b) continue; ph = await pdfPhoto(b); } catch (_) { continue; }
      const src = ph.src, iw = ph.w, ih = ph.h, h = Math.min(70, cw * ih / iw), w = h * iw / ih;
      if (col === 0) ensure(h + 10);
      const x = M + col * (cw + 6);
      try { doc.addImage(src, "JPEG", x, y, w, h, undefined, "FAST"); } catch (_) { continue; }
      doc.setFontSize(7.5); doc.setFont("helvetica", "normal"); doc.text(doc.splitTextToSize(pdfTxt(d.legenda || label(PHOTO_LINK, d.vinculo?.tipo) || ""), cw), x, y + h + 3.5);
      rowH = Math.max(rowH, h + 9);
      if (col === 1) { y += rowH; rowH = 0; col = 0; } else col = 1;
    }
    if (col === 1) y += rowH;
    y += 2;
  }
  // assinaturas e validação
  const sigs = [...new Map(inc.map(a => sigState(a.id)).filter(s => s.st === "ok").map(s => [s.sig.id, s.sig])).values()];
  for (const s of sigs) {
    ensure(42);
    doc.setFont("helvetica", "bold"); doc.setFontSize(10); doc.text(pdfTxt(o.modalidade === "munck" ? "Aceite do cliente" : "Ciência do atendimento pelo cliente"), M, y); y += 3;
    try { const ph = await pdfPhoto(await (await fetch(s.img)).blob()), h = 22, w = Math.min(80, h * ph.w / ph.h); doc.addImage(ph.src, "JPEG", M, y, w, h, undefined, "FAST"); } catch (_) { }
    doc.setFont("helvetica", "normal"); doc.setFontSize(8.5);
    doc.text(pdfTxt(`${s.nome}${s.documento ? " · " + s.documento : ""}`), M + 90, y + 8); doc.text(pdfTxt(`Assinado em ${fmtDT(s.at)}`), M + 90, y + 13); doc.text(pdfTxt(`Resumo conferido: versão ${s.hash}`), M + 90, y + 18);
    y += 28;
  }
  if (o.validacaoInterna) { ensure(20); tb(["Validação interna"], [[`Validado por ${o.validacaoInterna.nome || nameOf(o.validacaoInterna.por)} em ${fmtDT(o.validacaoInterna.em)}${o.validacaoInterna.obs ? "\n" + o.validacaoInterna.obs : ""}`]], { theme: "grid" }); }
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) { doc.setPage(i); pdfBrandHeader(doc, e, title, { margin: M }); pdfBrandFooter(doc, e, i, pages, M); }
  return { blob: doc.output("blob"), name: `${o.numero}-relatorio${internal ? "-interno" : ""}.pdf` };
}
async function reportBlob(o) {
  const d = o.relatorioFinal && byId("docs", o.relatorioFinal.docId);
  if (d) { const b = await getBlob(d.id).catch(() => null); if (b) return { blob: b, name: d.fileName || `${o.numero}-relatorio.pdf` }; }
  return reportPDF(o);
}

/* ---------------- WhatsApp ---------------- */
function waNumber(o) {
  const p = byId("partners", o.partnerId) || {};
  let t = digits(o.contatoTelefone || (p.contatos || []).find(c => c.telefone)?.telefone || p.telefone || "");
  if (t.length === 10 || t.length === 11) t = "55" + t;
  return t.length >= 12 ? t : "";
}
async function sendWhats(o) {
  if (!W.isAdmin()) return toast("Somente o administrador envia o relatório ao cliente.");
  if (!o.relatorioFinal) return toast("Finalize a O.S. antes de enviar.");
  if (!o.compartilhamento?.autorizado) return toast("Autorize o compartilhamento antes de enviar.");
  const phone = waNumber(o), first = live(S.osAtv).filter(a => a.osId === o.id).flatMap(a => a.execucoes || []).map(x => x.data).sort()[0];
  const msg = `Olá! Segue o relatório de atendimento da O.S. ${o.numero} — ${clientName(o)} (${modalLabel(o)}${first ? ", " + fmt(first) : ""}). Qualquer dúvida, estamos à disposição. BETELMIX`;
  modal({ title: "Enviar pelo WhatsApp", ok: "Preparar envio",
    body: `<div class="muted">Não há integração autorizada do WhatsApp Business configurada. O app usa o compartilhamento do celular (escolha o WhatsApp e o contato) ou baixa o PDF e abre a conversa com a mensagem pronta para você anexar o arquivo. O envio só é registrado como <b>confirmado</b> quando uma integração confirma a entrega; aqui fica registrado como "preparado".</div>
      ${fIn("fone", "WhatsApp do cliente (com DDD)", phone ? "+" + phone : "", "tel")}${fTa("msg", "Mensagem", msg, 3)}`,
    onSubmit: f => {
      let t = digits(f.fone); if (t.length === 10 || t.length === 11) t = "55" + t;
      (async () => {
        let canal = "", status = "";
        try {
          const { blob, name } = await reportBlob(o); const file = new File([blob], name, { type: "application/pdf" });
          if (navigator.canShare && navigator.canShare({ files: [file] })) {
            try { await navigator.share({ files: [file], text: f.msg, title: name }); canal = "Compartilhamento do celular"; status = "compartilhado pelo aparelho (entrega não confirmada)"; }
            catch (e) { if (e?.name === "AbortError") { toast("Compartilhamento cancelado."); return; } throw e; }
          } else {
            await saveFile(name, blob);
            if (!t) { toast("PDF baixado. Informe o WhatsApp do cliente para abrir a conversa."); canal = "Download do PDF"; status = "PDF baixado; conversa não aberta"; }
            else { window.open(`https://wa.me/${t}?text=${encodeURIComponent(f.msg)}`, "_blank", "noopener"); canal = "WhatsApp (link com mensagem)"; status = "PDF baixado e conversa aberta; anexe o PDF (envio não confirmado)"; }
          }
          mut("sos", o.id, n => { n.envios = [...(n.envios || []), { em: nowISO(), por: me(), canal, destino: t ? "+" + t : "", status, confirmado: false }]; }, `Relatório preparado para envio: ${canal}`);
        } catch (e) { toast("Não foi possível preparar o envio: " + (e.message || e)); }
      })();
    } });
}

/* ---------------- histórico (servidor) ---------------- */
async function showHistory(osId, atvId) {
  const box = document.getElementById("osxHistBox"); if (!box) return;
  if (!navigator.onLine) { box.innerHTML = `<div class="muted">O histórico é consultado no servidor: conecte-se à internet.</div>`; return; }
  box.innerHTML = `<div class="muted">Carregando histórico…</div>`;
  try {
    const r = await W.api("osHistory", { osId });
    let h = r.history || []; if (atvId) h = h.filter(x => x.id === atvId || x.coll === "sos" || x.coll === "osAss" || x.coll === "docs");
    box.innerHTML = h.length ? `<div class="tbwrap"><table class="tb osx-hist"><thead><tr><th>Quando</th><th>Quem</th><th>Registro</th><th>Ação</th><th>Campo</th><th>Antes</th><th>Depois</th></tr></thead><tbody>${h.slice(0, 400).map(x => `<tr><td>${fmtDT(x.at)}</td><td>${esc(nameOf(x.who))}</td><td>${esc(x.label)}</td><td>${esc(x.acao)}</td><td>${esc(x.campo)}</td><td>${esc(x.antes)}</td><td>${esc(x.depois)}</td></tr>`).join("")}</tbody></table></div>` : `<div class="muted">Nenhuma alteração registrada ainda.</div>`;
    if (typeof mobileTables === "function") mobileTables(box);
  } catch (e) { box.innerHTML = `<div class="osx-warn">${esc(e.message)}</div>`; }
}

/* ---------------- registro das ações ---------------- */
Object.assign(A, {
  osxOpen: (d, el, e) => { e?.preventDefault?.(); setView("atv", d.id); },
  osxSit: d => { UI.oq = { ...(UI.oq || {}), sit: UI.oq?.sit === d.v ? "abertas" : d.v }; render(); },
  osxExec: d => { const a = byId("osAtv", d.id); if (a && canEditAtv(a)) execModal(a, d.rid); },
  osxNowField: d => { const i = document.querySelector(`#mform [name="${d.f}"]`); if (i) { i.value = nowHM(); i.dispatchEvent(new Event("input", { bubbles: true })); } },
  osxPhoto: d => { const a = byId("osAtv", d.id); if (a && canEditAtv(a)) photoModal(a, d.link, d.rid); },
  osxReplace: d => { const doc = byId("docs", d.id), a = doc && byId("osAtv", String(doc.reference).slice(6)); if (a && canEditAtv(a)) photoModal(a, doc.vinculo?.tipo, "", doc.id); },
  osxDropFile: d => { (W._osxFiles || []).splice(+d.v, 1); W._osxPrev?.(); },
  osxMat: d => { const a = byId("osAtv", d.id); if (a && canEditAtv(a)) matModal(a, d.rid); },
  osxDesp: d => { const a = byId("osAtv", d.id); if (a && canEditAtv(a)) despModal(a, d.rid); },
  osxExtra: d => { const a = byId("osAtv", d.id); if (a) extraModal(a); },
  osxEditExtra: d => { const a = byId("osAtv", d.id); if (a && canEditAtv(a)) extraModal(a, a.id); },
  osxSign: d => { const a = byId("osAtv", d.id); if (a) signModal(a); },
  osxPadClear: () => { const c = document.getElementById("osxPad"); if (c) { c.getContext("2d").clearRect(0, 0, c.width, c.height); c._drawn = false; } },
  osxSigView: d => { const s = byId("osAss", d.id); if (s) modal({ title: `Assinatura de ${esc(s.nome)}`, ok: "Fechar", body: `<div class="muted">${fmtDT(s.at)} · coletada por ${esc(nameOf(s.coletadoPor))} · resumo ${esc(s.hash)}</div><img src="${s.img}" alt="assinatura" style="max-width:100%;background:#fff;border-radius:8px"><pre class="osx-resumo">${esc(s.resumo)}</pre>`, onSubmit: () => { } }); },
  osxSend: d => { const a = byId("osAtv", d.id); if (a) sendToReview(a); },
  osxMunckNow: d => { const a = byId("osAtv", d.id); if (a && canEditAtv(a)) putAtv(a.id, n => { n.munck = { ...(n.munck || {}), [d.k]: nowLocal() }; if (n.situacao === "afazer") n.situacao = "execucao"; }); },
  osxReturn: d => { const a = byId("osAtv", d.id); if (!a) return; modal({ title: "Devolver para correção", ok: "Devolver", body: `${fTa("texto", "O que precisa ser corrigido", "", 3)}<label class="row" style="gap:6px"><input type="checkbox" name="todas" value="1" checked> Devolver também as outras atividades deste responsável nesta O.S. que estão em revisão</label>`, onSubmit: f => { if (!f.texto.trim()) { toast("Descreva a correção."); return false; } const L = f.todas ? atvsOf(a.osId).filter(x => lc(x.responsavel) === lc(a.responsavel) && x.situacao === "revisao") : [a]; if (!L.includes(a)) L.push(a); L.forEach(x => putAtv(x.id, n => { n.situacao = "correcao"; n.correcao = { texto: f.texto.trim(), por: me(), porNome: W.me?.name || "", em: nowISO() }; })); toast("Devolvido para correção."); } }); },
  osxCommercial: d => { const a = byId("osAtv", d.id), ac = a?.aprovacaoComercial || {}; if (!a) return; modal({ title: "Aprovação comercial do serviço extra", ok: "Salvar", body: `<div class="muted">Registro separado da assinatura de ciência do atendimento.</div><div class="grid2">${fSel("status", "Situação", DECISAO, ac.status || "aprovado")}${fSel("forma", "Forma", FORMA, ac.forma || "whatsapp")}</div><div class="grid2">${fIn("cliente", "Aprovado por (cliente)", ac.cliente || "")}${fIn("em", "Data", ac.em || todayISO(), "date")}</div>${fIn("valor", "Valor combinado (R$, opcional)", ac.valor ?? "", "number", 'min="0" step="0.01"')}${fTa("obs", "Observação", ac.obs || "", 2)}`, onSubmit: f => { putAtv(a.id, n => { n.aprovacaoComercial = { status: f.status, forma: f.forma, cliente: f.cliente.trim(), em: f.em, valor: f.valor === "" ? "" : r2(num(f.valor)), obs: f.obs.trim(), registradoPor: me(), registradoEm: nowISO() }; }, "Aprovação comercial registrada."); } }); },
  osxAddAtv: d => { const o = byId("sos", d.id); if (!o) return; refreshAssignees().then(() => { formModal("atv:" + o.id, { title: "Adicionar atividade prevista", ok: "Adicionar", body: `${fIn("titulo", "Atividade", "")}${fTa("descricao", "O que fazer (informações para a execução)", "", 3)}<div class="grid2"><label class="f">Responsável<select class="in" name="responsavel">${assigneeOpts("")}</select></label>${fIn("prazo", "Prazo", o.prazo || "", "date")}</div>`, onSubmit: f => { if (!f.titulo.trim() || !f.responsavel) { toast("Informe a atividade e o responsável."); return false; } const n = { id: uid(), osId: o.id, tipo: "prevista", titulo: f.titulo.trim(), descricao: f.descricao.trim(), responsavel: lc(f.responsavel), responsavelNome: nameOf(f.responsavel), prazo: f.prazo, situacao: "afazer", execucoes: [], materiais: [], despesas: [], createdAt: nowISO(), criadoPor: me() }; Store.put("osAtv", n); dropDraft("atv:" + o.id); toast(`Atividade atribuída a ${nameOf(f.responsavel)}.`); } }); }); },
  osxFinalize: d => { const o = byId("sos", d.id); if (o) finalizeOS(o); },
  osxReportGet: d => { const o = byId("sos", d.id); if (o) reportBlob(o).then(({ blob, name }) => saveFile(name, blob)).catch(e => toast(e.message || String(e))); },
  osxWhats: d => { const o = byId("sos", d.id); if (o) sendWhats(o); },
  osxHist: d => showHistory(d.id, d.atv),
  osxNewOS: () => newOSModal()
});
Object.assign(C, {
  osxF: el => { UI.oq = { ...(UI.oq || {}), [el.dataset.k]: el.value }; render(); },
  osxMunck: el => { const a = byId("osAtv", el.dataset.id); if (!a || !canEditAtv(a)) return; const k = el.dataset.k, v = el.type === "number" ? (el.value === "" ? "" : num(el.value)) : el.value; putAtv(a.id, n => { n.munck = { ...(n.munck || {}), [k]: v }; if (n.situacao === "afazer") n.situacao = "execucao"; }); const c = munckCalc({ ...(a.munck || {}), [k]: v }); if (c.erros.length) toast(c.erros[0]); },
  osxDocRep: el => { const d = byId("docs", el.dataset.id); if (d) Store.put("docs", { ...clean(d), noRelatorio: el.checked }); },
  osxResp: el => { const a = byId("osAtv", el.dataset.id); if (a && el.value) putAtv(a.id, n => { n.responsavel = lc(el.value); n.responsavelNome = nameOf(el.value); }, `Responsável alterado para ${nameOf(el.value)}.`); },
  osxAtvF: el => { const a = byId("osAtv", el.dataset.id); if (a) putAtv(a.id, n => { n[el.dataset.k] = el.value; }); },
  osxRev: el => { const a = byId("osAtv", el.dataset.id); if (a) putAtv(a.id, n => { n.revisao = { ...(n.revisao || {}), [el.dataset.k]: el.type === "checkbox" ? el.checked : el.value, por: me(), em: nowISO() }; }); },
  osxInterna: el => mut("sos", el.dataset.id, n => { n.interna = el.checked; if (el.checked) n.partnerId = n.partnerId || ""; }),
  osxShare: el => { if (!W.isAdmin()) return; mut("sos", el.dataset.id, n => { n.compartilhamento = { autorizado: el.checked, por: me(), em: nowISO() }; }, el.checked ? "Compartilhamento com o cliente autorizado" : "Compartilhamento com o cliente revogado"); }
});
document.addEventListener("input", e => { if (e.target?.id === "osxQ") { clearTimeout(W._oqT); const v = e.target.value; W._oqT = setTimeout(() => { UI.oq = { ...(UI.oq || {}), q: v }; render(); const i = document.getElementById("osxQ"); if (i) { i.focus(); i.setSelectionRange(v.length, v.length); } }, 250); } });

function newOSModal() {
  if (!isEd()) return toast("Somente a gestão abre O.S.");
  const clients = live(S.partners).filter(p => p.tipo !== "fornecedor").sort((a, b) => (a.razao || "").localeCompare(b.razao || "", "pt-BR")).map(p => [p.id, p.fantasia || p.razao]);
  formModal("novaos", { title: "Nova ordem de serviço", ok: "Abrir O.S.",
    body: `<div class="grid2">${fSel("modalidade", "Tipo de atendimento", MODAL, "campo")}${fSel("tipo", "Natureza do serviço", OS_TYPES, "corretiva")}</div>
      <label class="f">Cliente<select class="in" name="partnerId">${opts(clients, "", "Sem cliente (O.S. interna de galpão)")}</select></label>
      <div class="grid2">${fIn("local", "Local de atendimento", "")}${fIn("prazo", "Prazo", "", "date")}</div>
      <div class="grid2">${fIn("contato", "Contato no local", "")}${fIn("contatoTelefone", "Telefone / WhatsApp", "", "tel")}</div>
      ${fTa("escopo", "Serviços previstos", "", 3)}
      <div class="muted">Para O.S. interna (sem cliente), escolha Galpão e informe o equipamento, setor ou projeto na tela da O.S.</div>`,
    onSubmit: f => {
      if (!f.partnerId && f.modalidade !== "galpao") { toast("Escolha o cliente. Sem cliente, só O.S. interna de galpão."); return false; }
      const o = { id: uid(), numero: nextNumber("os"), partnerId: f.partnerId, interna: !f.partnerId, modalidade: f.modalidade, tipo: f.tipo, status: "aberta", abertura: todayISO(), programada: "", prazo: f.prazo, local: f.local.trim(), contato: f.contato.trim(), contatoTelefone: f.contatoTelefone.trim(), escopo: f.escopo.trim(), problema: f.escopo.trim(), tecnico: "", checklist: [], materiais: [], horas: [], despesas: [], createdAt: nowISO(), history: [{ at: nowISO(), text: "OS aberta" }] };
      Store.put("sos", o); dropDraft("novaos"); toast(`${o.numero} aberta. Agora adicione as atividades e os responsáveis.`); setTimeout(() => setView("os-det", o.id), 30);
    } });
}

/* ---------------- integração com o app ---------------- */
HASH.atividades = "atividades"; DETAIL.atv = "atv-";
const _viewHTML = viewHTML;
viewHTML = function () {
  if (UI.view === "atividades") return vQuadro();
  if (UI.view === "atv") return vAtv();
  let h = _viewHTML();
  if (UI.view === "os-det" && isMgr()) { const o = byId("sos", UI.id); if (o) { const i = h.indexOf("<fieldset"); const sec = osSection(o); h = i >= 0 ? h.slice(0, i) + sec + h.slice(i) : h + sec; } }
  if (UI.view === "os" && isMgr()) h = h.replace(`<button class="btn primary" data-a="newOS">`, `<button class="btn" data-a="nav" data-v="atividades">Quadro de atividades</button><button class="btn primary" data-a="newOS">`);
  return h;
};
// "Nova OS" sem equipamento abre o formulário completo (campo, galpão, Munck e O.S. interna)
const _newOS = A.newOS; A.newOS = (d, ...r) => d && d.asset ? _newOS(d, ...r) : newOSModal();
// custos da O.S. passam a incluir despesas e horas registradas na execução
if (typeof osCosts === "function") { const _oc = osCosts; osCosts = function (o) { const c = _oc(o), L = atvsOf(o.id), dep = L.reduce((t, a) => t + despTotal(a), 0), h = L.reduce((t, a) => t + execMin(a), 0) / 60, mo = h * num(S.settings.custoHora); return { ...c, dep: r2(c.dep + dep), mo: r2(c.mo + mo), horas: r2(c.horas + h), total: r2(c.total + dep + mo) }; }; }

const _render = render;
render = function () {
  _render();
  try {
    const nav = document.querySelector("#side nav.nav:not(.side-foot)") || document.querySelector("#side .nav");
    if (nav && !nav.querySelector('[data-v="atividades"]')) {
      const open = live(S.osAtv).filter(a => (isMgr() || isOwner(a)) && a.situacao !== "finalizada" && (isMgr() ? true : SIT_OWNER_EDIT.includes(a.situacao || "afazer"))).length;
      const b = `<button class="${["atividades", "atv"].includes(UI.view) ? "on" : ""}" data-a="nav" data-v="atividades">${ic("tick")}<span>Quadro de atividades</span>${open ? `<span class="cnt">${open}</span>` : ""}</button>`;
      const first = nav.querySelector('[data-v="painel"]');
      if (first) first.insertAdjacentHTML("afterend", b); else nav.insertAdjacentHTML("afterbegin", b);
    }
    if (!W._osxLanding && W.ready && W.me) { W._osxLanding = true; if (UI.view === "painel" && !isMgr() && W.level("financeiro") < 1) { setView("atividades"); return; } refreshAssignees(); }
  } catch (e) { console.error(e); }
  setTimeout(loadThumbs, 30);
};
if (W.ready) render();
})();
