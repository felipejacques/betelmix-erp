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
const MAT_ORIG = [["betelmix", "Estoque BetelMIX"], ["cliente", "Recebido do cliente"], ["compra", "Comprado para esta O.S."]];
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
const fmtDur = m => m == null || isNaN(m) ? "—" : `${m < 0 ? "-" : ""}${Math.floor(Math.abs(m) / 60)}h${String(Math.abs(m) % 60).padStart(2, "0")}`;
const dtMs = s => s ? new Date(s).getTime() : NaN;
const fmtDTl = s => s ? `${fmt(s.slice(0, 10))} ${s.slice(11, 16)}` : "—";
const nowLocal = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
const nowHM = () => { const d = new Date(); return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0"); };
// duração de um registro de execução: aceita término no dia seguinte (dataFim) e registros antigos sem dataFim
const execDT = (d, h) => d && h ? new Date(`${d}T${h}:00`).getTime() : NaN;
const durExec = x => { const a = execDT(x.data, x.inicio), b = execDT(x.dataFim || x.data, x.fim); return isNaN(a) || isNaN(b) ? null : Math.round((b - a) / 60000); };
const execPeriod = x => `${fmt(x.data)} ${x.inicio || "?"} – ${x.dataFim && x.dataFim !== x.data ? fmt(x.dataFim) + " " : ""}${x.fim || "?"}`;
const execMin = a => (a.execucoes || []).reduce((t, x) => { const d = durExec(x); return t + (d > 0 ? d : 0); }, 0);
const addDay = d => { const t = new Date(d + "T12:00:00"); t.setDate(t.getDate() + 1); return t.toISOString().slice(0, 10); };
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
    const locked = ATV_MANAGER_FIELDS.concat(o.tipo === "extra" ? [] : ["titulo", "descricao", "prazo", "programada"]);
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
function execErrors(a) { const e = []; (a.execucoes || []).forEach(x => { const d = durExec(x); if (d != null && d <= 0) e.push(`Registro de ${execPeriod(x)}: término antes ou igual ao início.`); if (d > 24 * 60) e.push(`Registro de ${execPeriod(x)}: mais de 24 horas seguidas; confira as datas.`); }); return e; }
function matSaldo(m) { return r2(num(m.qtdSaida) - num(m.qtdConsumida) - num(m.qtdDevolvida)); }

/* resumo apresentado ao cliente (o que a assinatura confirma) */
function resumoAtv(a) {
  const o = osOf(a), L = [];
  L.push(`${a.tipo === "extra" ? "SERVIÇO EXTRA" : "SERVIÇO PREVISTO"}: ${a.titulo || ""}`);
  if (a.tipo === "extra") { if (a.descricao) L.push(`Solicitado/executado: ${a.descricao}`); if (a.motivo) L.push(`Motivo: ${a.motivo}`); if (a.solicitadoPor) L.push(`Solicitado por: ${a.solicitadoPor}`); }
  [...(a.execucoes || [])].sort((x, y) => `${x.data}${x.inicio}`.localeCompare(`${y.data}${y.inicio}`)).forEach(x => L.push(`${execPeriod(x)} (${fmtDur(durExec(x))}): ${x.descricao || ""}${x.pendencias ? ` | Pendências: ${x.pendencias}` : ""}${x.orientacoes ? ` | Orientações: ${x.orientacoes}` : ""}`));
  if (o?.modalidade === "munck" && a.munck) { const k = a.munck, c = munckCalc(k); L.push(`Munck: saída ${fmtDTl(k.saidaEm)}, chegada ${fmtDTl(k.chegadaEm)}, operação ${fmtDTl(k.inicioOp)} a ${fmtDTl(k.fimOp)}, retorno ${fmtDTl(k.retornoEm)}; local: ${k.local || o.local || ""}; ${c.km != null ? c.km.toLocaleString("pt-BR") + " km" : "km não informado"}; tempo fora da base ${fmtDur(c.fora)}; tempo de operação ${fmtDur(c.op)}.`); }
  const mats = (a.materiais || []).filter(m => num(m.qtdConsumida) > 0);
  if (mats.length) L.push("Materiais aplicados: " + mats.map(m => `${m.item} ${fmtQ(m.qtdConsumida)} ${m.unidade || ""} (${label(MAT_ORIG, m.origem)})`).join("; "));
  const fts = fotosOf(a.id).filter(d => d.noRelatorio !== false);
  if (fts.length) L.push(`Fotos (${fts.length}): ` + fts.map(d => d.legenda || label(PHOTO_LINK, d.vinculo?.tipo) || d.fileName).join("; "));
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
const wide = () => window.innerWidth >= 760;
function openAtv(id) { if (UI.view === "atividades" && wide()) { UI.oqSel = id; render(); const d = document.querySelector(".osx-detail"); if (d) d.scrollTop = 0; } else setView("atv", id); }
const osResp = o => lc(o?.responsavel);
const osNeedsResp = o => !!o && !o.deletedAt && !osResp(o) && !o.relatorioFinal && !["faturada", "cancelada", "concluida", "aprovada"].includes(o.status);
const matPoder = m => r2(m.natureza === "retornavel" ? num(m.qtdSaida) - num(m.qtdDevolvida) : num(m.qtdSaida) - num(m.qtdConsumida) - num(m.qtdDevolvida));
function vQuadro() {
  UI.oq = UI.oq || { sit: "abertas", mod: "", resp: "", osResp: "", prazo: "", q: "", tab: "atv" };
  const F = UI.oq, mgr = isMgr(), today = todayISO(), tab = F.tab || "atv";
  let list = live(S.osAtv).filter(a => mgr || (isOwner(a) && !osOf(a)?.rascunho));
  const all = list.length;
  list = list.filter(a => {
    const o = osOf(a);
    if (F.sit === "abertas" && a.situacao === "finalizada") return false;
    if (F.sit && F.sit !== "abertas" && F.sit !== "todas" && (a.situacao || "afazer") !== F.sit) return false;
    if (F.mod && (o?.modalidade || "campo") !== F.mod) return false;
    if (mgr && F.resp && lc(a.responsavel) !== F.resp) return false;
    if (mgr && F.osResp === "__sem" && osResp(o)) return false;
    if (mgr && F.osResp && F.osResp !== "__sem" && osResp(o) !== F.osResp) return false;
    if (F.prazo === "atrasadas" && !(a.prazo && a.prazo < today && a.situacao !== "finalizada")) return false;
    if (F.prazo === "hoje" && a.prazo !== today) return false;
    if (F.prazo === "semana" && !(a.prazo && a.prazo >= today && a.prazo <= addDays(today, 7))) return false;
    if (F.q) { const t = [o?.numero, clientName(o), a.titulo, nameOf(a.responsavel), nameOf(o?.responsavel), o?.local, label(OS_TYPES, o?.tipo)].join(" ").toLowerCase(); if (!t.includes(F.q.toLowerCase())) return false; }
    return true;
  }).sort((a, b) => (a.prazo || "9999").localeCompare(b.prazo || "9999") || String(osOf(a)?.numero || "").localeCompare(String(osOf(b)?.numero || "")));
  const people = mgr ? [...new Set([...live(S.osAtv).map(a => lc(a.responsavel)), ...live(S.sos).map(osResp)].filter(Boolean))].map(e => [e, nameOf(e)]).sort((a, b) => a[1].localeCompare(b[1], "pt-BR")) : [];
  const counts = Object.fromEntries(SIT.map(([k]) => [k, live(S.osAtv).filter(a => (mgr || isOwner(a)) && (a.situacao || "afazer") === k).length]));
  const semResp = mgr ? live(S.sos).filter(osNeedsResp) : [], drafts = mgr ? live(S.sos).filter(o => o.rascunho && !o.deletedAt) : [];
  const card = a => { const o = osOf(a), late = a.prazo && a.prazo < today && a.situacao !== "finalizada";
    return `<button type="button" class="osx-card ${UI.oqSel === a.id ? "sel" : ""}" data-a="osxOpen" data-id="${esc(a.id)}">
      <div class="osx-card-top"><b>${esc(o?.numero || "O.S.")}</b><span class="osx-mod osx-m-${esc(o?.modalidade || "campo")}">${esc(modalLabel(o))}</span>${a.tipo === "extra" ? `<span class="osx-mod">Extra</span>` : ""}${o?.rascunho ? `<span class="osx-mod osx-warn">Rascunho</span>` : ""}<span class="sp"></span>${sitPill(a.situacao)}</div>
      <div class="osx-card-t">${esc(a.titulo || "Atividade")}</div>
      <div class="osx-card-m"><span>${esc(clientName(o))}</span>${o?.tipo ? `<span>${esc(label(OS_TYPES, o.tipo))}</span>` : ""}<span>👤 ${esc(nameOf(a.responsavel))}</span>${atvProg(a) ? `<span>📆 ${fmt(atvProg(a))}</span>` : ""}${mgr ? `<span>${osResp(o) ? "Resp. O.S.: " + esc(nameOf(o.responsavel)) : `<span class="osx-warn">O.S. sem responsável</span>`}</span>` : ""}<span class="${late ? "neg" : ""}">📅 ${a.prazo ? fmt(a.prazo) : "sem prazo"}${late ? " · atrasada" : ""}</span></div>
      ${a.situacao === "correcao" && a.correcao?.texto ? `<div class="osx-card-c">Correção: ${esc(a.correcao.texto)}</div>` : ""}</button>`; };
  const split = tab === "atv" && wide() && UI.oqSel && byId("osAtv", UI.oqSel);
  const body = tab === "mat" ? matPoderHTML() : (list.length ? `<div class="osx-list">${list.map(card).join("")}</div>`
    : emptyBox(all ? "Nenhuma atividade com estes filtros." : mgr ? "Nenhuma atividade ainda. Abra uma O.S., escolha o responsável e atribua as atividades." : "Nenhuma atividade atribuída a você no momento."));
  const nSol = mgr ? 0 : solUnreadMine().length;
  return `<div class="ph"><div><h1>${mgr ? "Quadro de atividades" : "Minhas atividades"}</h1><div class="sub">${mgr ? "Todas as atividades das ordens de serviço: campo, galpão e Munck." : "As atividades atribuídas a você, com o número da O.S. e o que precisa para executar."}</div></div><span class="sp"></span>${isEd() ? `<button class="btn primary" data-a="osxNewOS">${ic("plus")}Nova O.S.</button>` : ""}</div>${areaTabs("atividades")}
  ${nSol ? `<div class="banner"><b>${nSol} solicitação(ões) com resposta nova.</b> <button type="button" class="btn sm" data-a="nav" data-v="solicitacoes">Ver respostas</button></div>` : ""}
  ${uploadStatus()}
  ${semResp.length ? `<div class="banner osx-warnbox"><b>${semResp.length} O.S. em aberto sem responsável.</b> ${semResp.slice(0, 6).map(o => `<button type="button" class="link-btn" data-a="openOS" data-id="${esc(o.id)}">${esc(o.numero)}</button>`).join(" ")}${semResp.length > 6 ? " …" : ""} <button type="button" class="btn sm" data-a="osxF2" data-k="osResp" data-v="__sem">Filtrar</button></div>` : ""}
  ${drafts.length ? `<div class="banner"><b>${drafts.length} O.S. em rascunho</b> (ainda não liberadas para execução: os colaboradores não as veem). ${drafts.slice(0, 6).map(o => `<button type="button" class="link-btn" data-a="openOS" data-id="${esc(o.id)}">${esc(o.numero)}</button>`).join(" ")}</div>` : ""}
  <div class="tabs osx-tabs"><button class="${tab === "atv" ? "on" : ""}" data-a="osxTab" data-v="atv">Atividades</button><button class="${tab === "mat" ? "on" : ""}" data-a="osxTab" data-v="mat">Materiais em poder${(() => { const n = matPoderRows().length; return n ? ` (${n})` : ""; })()}</button></div>
  ${tab === "atv" ? `<div class="osx-counts">${SIT.map(([k, l]) => `<button type="button" class="osx-count ${F.sit === k ? "on" : ""}" data-a="osxSit" data-v="${k}"><b>${counts[k]}</b><span>${l}</span></button>`).join("")}</div>
  <div class="osx-filters">
    <input class="in" id="osxQ" placeholder="Buscar O.S., cliente, atividade, responsável…" value="${esc(F.q)}" aria-label="Buscar">
    <select class="in" data-c="osxF" data-k="sit" aria-label="Situação">${opts([["abertas", "Em aberto"], ["todas", "Todas"], ...SIT], F.sit)}</select>
    <select class="in" data-c="osxF" data-k="mod" aria-label="Tipo de atendimento">${opts(MODAL, F.mod, "Campo, galpão e Munck")}</select>
    ${mgr ? `<select class="in" data-c="osxF" data-k="resp" aria-label="Responsável pela atividade">${opts(people, F.resp, "Responsável pela atividade: todos")}</select>
    <select class="in" data-c="osxF" data-k="osResp" aria-label="Responsável pela O.S.">${opts([["__sem", "O.S. sem responsável"], ...people], F.osResp, "Responsável pela O.S.: todos")}</select>` : ""}
    <select class="in" data-c="osxF" data-k="prazo" aria-label="Prazo">${opts([["atrasadas", "Atrasadas"], ["hoje", "Vencem hoje"], ["semana", "Próximos 7 dias"]], F.prazo, "Qualquer prazo")}</select>
  </div>` : ""}
  ${split ? `<div class="osx-split"><div class="osx-split-list">${body}</div><div class="osx-detail">${vAtvHTML(UI.oqSel, true)}</div></div>` : body}`;
}
function matPoderRows() {
  const rows = [];
  live(S.osAtv).filter(a => isMgr() || isOwner(a)).forEach(a => (a.materiais || []).forEach(m => { const q = matPoder(m); if (q > 1e-9) rows.push({ a, m, q }); }));
  return rows;
}
function matPoderHTML() {
  const rows = matPoderRows();
  if (!rows.length) return emptyBox("Nenhum material em poder de colaboradores: tudo o que foi retirado está aplicado ou devolvido.");
  return `<div class="muted" style="margin-bottom:8px">Saldo = retirado − aplicado − devolvido (ferramentas: retirado − devolvido). Confira a devolução antes de finalizar a O.S.</div>
  <div class="tbwrap"><table class="tb"><thead><tr><th>Item</th><th class="num">Em poder</th><th>Tipo</th><th>Com</th><th>O.S. / atividade</th><th>Retirado em</th><th>Estoque</th></tr></thead><tbody>
  ${rows.map(({ a, m, q }) => { const o = osOf(a), st = stockStatus(a, m); return `<tr><td><b>${esc(m.item)}</b> <small class="muted">${esc(m.unidade || "")}</small></td><td class="num neg">${fmtQ(q)}</td><td>${esc(label(MAT_NAT, m.natureza) || "")}</td><td>${esc(nameOf(m.responsavel || a.responsavel))}</td><td><button type="button" class="link-btn" data-a="osxOpen" data-id="${esc(a.id)}">${esc(o?.numero || "")} · ${esc(a.titulo || "")}</button></td><td>${fmt(m.data)}</td><td>${st}</td></tr>`; }).join("")}
  </tbody></table></div>`;
}
/* ================= Tela da atividade (execução) ================= */
function vAtv() { return vAtvHTML(UI.id, false); }
function vAtvHTML(id, embedded) {
  const a = byId("osAtv", id), o = osOf(a);
  const back = `<div class="row" style="margin-bottom:6px">${embedded ? `<button class="btn sm ghost" data-a="osxCloseSel">${ic("x")}Fechar</button>` : `<button class="btn sm ghost" data-a="nav" data-v="atividades">${ic("left")}${isMgr() ? "Quadro de atividades" : "Minhas atividades"}</button>`}${o && isMgr() ? `<button class="btn sm ghost" data-a="openOS" data-id="${esc(o.id)}">Abrir ${esc(o.numero)}</button>` : ""}</div>`;
  if (!a || (!isMgr() && !isOwner(a))) return back + emptyBox("Atividade não encontrada ou sem permissão de acesso.");
  const ed = canEditAtv(a), mod = o?.modalidade || "campo", sig = sigState(a.id), extras = live(S.osAtv).filter(x => x.osId === a.osId && x.tipo === "extra" && (isMgr() || isOwner(x)) && x.id !== a.id);
  const partner = o && byId("partners", o.partnerId), tel = o?.contatoTelefone || (partner?.contatos || []).find(c => c.telefone)?.telefone || "";
  const execs = [...(a.execucoes || [])].sort((x, y) => `${x.data}${x.inicio}`.localeCompare(`${y.data}${y.inicio}`)), errs = execErrors(a);
  const mats = a.materiais || [], desp = a.despesas || [];
  return `${back}
  <div class="ph"><div><h1>${esc(a.titulo || "Atividade")}</h1><div class="row" style="margin-top:6px">${sitPill(a.situacao)}<span class="osx-mod osx-m-${esc(mod)}">${esc(modalLabel(o))}</span>${a.tipo === "extra" ? `<span class="osx-mod">Serviço extra</span>` : ""}<span class="chip" style="max-width:none">${esc(o?.numero || "")}</span></div></div></div>
  ${uploadStatus()}
  ${W._osxStaged?.has(a.id) && ed ? `<div class="banner osx-warnbox">Há fotos escolhidas que ainda não foram salvas nesta atividade (por exemplo, se a página recarregou ao abrir a câmera). <button type="button" class="btn sm primary" data-a="osxRecover" data-id="${esc(a.id)}">Recuperar e salvar</button> <button type="button" class="btn sm ghost" data-a="osxDiscard" data-id="${esc(a.id)}">Descartar</button></div>` : ""}
  <nav class="osx-secnav" aria-label="Seções da atividade">${[["servico", "Serviço"], ["horarios", mod === "munck" ? "Munck e horários" : "Horários"], ["materiais", "Materiais"], ["despesas", "Despesas"], ["fotos", "Fotos"], ["assinatura", "Assinatura"]].map(([k, l]) => `<button type="button" data-a="osxGo" data-v="${k}">${l}</button>`).join("")}</nav>
  ${a.situacao === "correcao" ? `<div class="banner osx-corr"><b>Correção solicitada${a.correcao?.por ? " por " + esc(a.correcao.porNome || nameOf(a.correcao.por)) : ""}:</b> ${esc(a.correcao?.texto || "")}</div>` : ""}
  ${a.situacao === "revisao" && !isEd() ? `<div class="banner">Enviado para revisão. A gestão vai conferir e finalizar ou devolver com instruções.</div>` : ""}
  <section class="sec" id="osxSec-servico"><h2>Dados da O.S.</h2><div class="osx-kv">
    <div><span>Cliente / identificação</span><b>${esc(clientName(o))}</b></div>
    <div><span>Tipo de serviço</span><b>${esc(modalLabel(o))}${o?.tipo ? " · " + esc(label(OS_TYPES, o.tipo)) : ""}</b></div>
    <div><span>Local</span><b>${esc(o?.local || "—")}</b></div>
    <div><span>Contato</span><b>${esc(o?.contato || "—")}${tel ? ` · <a href="tel:${esc(digits(tel))}">${esc(tel)}</a>` : ""}</b></div>
    <div><span>Responsável pela atividade</span><b>${esc(nameOf(a.responsavel))}</b></div>
    ${o?.responsavel ? `<div><span>Responsável pela O.S.</span><b>${esc(nameOf(o.responsavel))}</b></div>` : ""}
    <div><span>Data programada</span><b>${atvProg(a) ? fmt(atvProg(a)) + (a.programada ? "" : " (da O.S.)") : "—"}</b></div>
    <div><span>Prazo</span><b>${a.prazo ? fmt(a.prazo) : "—"}</b></div>
    ${o?.equipamentoTxt || o?.setor || o?.projetoInterno ? `<div><span>Equipamento / setor / projeto</span><b>${esc([o.equipamentoTxt, o.setor, o.projetoInterno].filter(Boolean).join(" · "))}</b></div>` : ""}
  </div>
  ${o?.escopo || o?.problema ? `<div class="osx-text"><span>Serviços previstos na O.S.</span>${esc(o.escopo || o.problema)}</div>` : ""}
  ${a.descricao && a.tipo !== "extra" ? `<div class="osx-text"><span>O que fazer nesta atividade</span>${esc(a.descricao)}</div>` : ""}
  ${a.tipo === "extra" ? `<div class="osx-text"><span>Serviço extra (fora do escopo)</span>${esc(a.descricao || "")}${a.motivo ? `<br><small>Motivo: ${esc(a.motivo)}</small>` : ""}${a.solicitadoPor ? `<br><small>Solicitado por: ${esc(a.solicitadoPor)}</small>` : ""}${a.paiId ? `<br><small>Ligado a: ${esc(byId("osAtv", a.paiId)?.titulo || "")}</small>` : ""}</div>${ed && isOwner(a) ? `<button class="btn sm" data-a="osxEditExtra" data-id="${esc(a.id)}">Editar dados do extra</button>` : ""}` : ""}
  </section>

  <div id="osxSec-horarios"></div>${mod === "munck" ? munckSection(a, ed) : ""}

  <section class="sec"><h2>Execução<span class="sp"></span>${ed ? `<button class="btn sm primary" data-a="osxExec" data-id="${esc(a.id)}">${ic("plus")}Registrar execução</button>` : ""}</h2>
   ${errs.length ? `<div class="banner osx-corr">${errs.map(esc).join("<br>")}</div>` : ""}
   ${execs.length ? execs.map(x => `<div class="osx-exec"><div class="osx-exec-h"><b>${esc(execPeriod(x))}</b><span class="chip">${fmtDur(durExec(x))}</span><span class="sp"></span>${ed ? `<button class="btn sm ghost" data-a="osxExec" data-id="${esc(a.id)}" data-rid="${esc(x.id)}">Editar</button>` : ""}</div>
     <div>${esc(x.descricao || "")}</div>${x.ocorrencias ? `<div class="muted">Ocorrências: ${esc(x.ocorrencias)}</div>` : ""}${x.pendencias ? `<div class="muted">Pendências: ${esc(x.pendencias)}</div>` : ""}${x.proximos ? `<div class="muted">Próximos passos: ${esc(x.proximos)}</div>` : ""}${x.orientacoes ? `<div class="muted">Orientações: ${esc(x.orientacoes)}</div>` : ""}
     ${photoGrid(fotosOf(a.id).filter(d => d.vinculo?.id === x.id), false, { empty: "" })}</div>`).join("") + `<div class="osx-total">Tempo total: <b>${fmtDur(execMin(a))}</b></div>` : `<div class="muted">Nenhum registro ainda. Use "Registrar execução" para lançar data, hora de início e término e o que foi feito.</div>`}
  </section>

  <section class="sec" id="osxSec-fotos"><h2>Fotos e anexos do atendimento<span class="sp"></span>${ed ? `<button class="btn sm primary" data-a="osxPhoto" data-id="${esc(a.id)}">${ic("plus")}Adicionar anexo</button>` : ""}</h2>
   ${photoGrid(fotosOf(a.id), ed, { review: isEd(), empty: "Nenhuma foto. Fotografe o atendimento e os materiais levados e trazidos." })}</section>

  <section class="sec" id="osxSec-materiais"><h2>Materiais e insumos<span class="sp"></span>${isOwner(a) && canEditAtv(a) ? `<button class="btn sm" data-a="osxReqNew" data-id="${esc(a.id)}">📦 Pedir ao almoxarifado</button>` : ""}${ed ? `<button class="btn sm primary" data-a="osxMat" data-id="${esc(a.id)}">${ic("plus")}Adicionar material</button>` : ""}</h2>
   ${W.level("estoque") >= 2 && mats.some(m => stockLine(m) && Math.abs(stockPending(a, m)) > 1e-9) ? `<div class="banner">Há retiradas ou devoluções ainda não lançadas no estoque. <button type="button" class="btn sm primary" data-a="osxStock" data-id="${esc(a.id)}">Lançar retirada/devolução no estoque</button></div>` : ""}
   ${mats.length ? `<div class="tbwrap"><table class="tb"><thead><tr><th>Item</th><th>Origem</th><th>Tipo</th><th class="num">Levado</th><th class="num">Aplicado</th><th class="num">Devolvido</th><th class="num">Saldo</th><th>Estoque</th><th>Responsável / data</th><th>Ações</th></tr></thead><tbody>
    ${mats.map(m => { const s = matSaldo(m), fotos = fotosOf(a.id).filter(d => d.vinculo?.id === m.id).length;
      return `<tr><td><b>${esc(m.item)}</b> <small class="muted">${esc(m.unidade || "")}</small>${m.itemId ? ` <small class="chip">estoque</small>` : ""}${fotos ? ` <small class="muted">📷 ${fotos}</small>` : ""}</td><td>${esc(label(MAT_ORIG, m.origem))}</td><td>${esc(m.natureza === "retornavel" ? "Retornável" : "Insumo")}</td><td class="num">${fmtQ(m.qtdSaida)}</td><td class="num">${m.natureza === "retornavel" ? "—" : fmtQ(m.qtdConsumida)}</td><td class="num">${fmtQ(m.qtdDevolvida)}</td><td class="num ${s ? "neg" : ""}">${fmtQ(s)}${s > 0 ? (m.natureza === "retornavel" ? " não devolvido" : " sem destino") : s < 0 ? " a mais" : ""}</td><td>${stockStatus(a, m)}</td><td>${esc(nameOf(m.responsavel))}<br><small>${fmt(m.data)}</small></td><td>${ed ? `<button class="btn sm ghost" data-a="osxMat" data-id="${esc(a.id)}" data-rid="${esc(m.id)}">Editar</button><button class="btn sm ghost" data-a="osxPhoto" data-id="${esc(a.id)}" data-link="levado" data-rid="${esc(m.id)}">Foto</button>` : ""}</td></tr>`; }).join("")}
   </tbody></table></div>` : `<div class="muted">Nenhum material registrado.</div>`}</section>

  <section class="sec" id="osxSec-despesas"><h2>Despesas do atendimento<span class="sp"></span>${ed ? `<button class="btn sm primary" data-a="osxDesp" data-id="${esc(a.id)}">${ic("plus")}Adicionar despesa</button>` : ""}</h2>
   ${desp.length ? `<div class="tbwrap"><table class="tb"><thead><tr><th>Data</th><th>Categoria</th><th>Descrição</th><th class="num">Valor</th><th>Comprovante</th><th>Lançado por</th><th>Ações</th></tr></thead><tbody>
    ${desp.map(d => { const comp = docsOf(a.id, x => x.vinculo?.tipo === "despesa" && x.vinculo.id === d.id);
      return `<tr><td>${fmt(d.data)}</td><td>${esc(label(DESP_CAT, d.categoria))}</td><td>${esc(d.descricao || "")}</td><td class="num">${brl(d.valor)}</td><td>${comp.length ? comp.map(x => `<button type="button" class="link-btn" data-a="webOpenDoc" data-id="${esc(x.id)}">📎 ${esc(x.fileName || "comprovante")}</button>${x.pendingUpload ? ` <small class="osx-up">aguardando envio</small>` : ""}`).join("<br>") : `<span class="osx-warn">sem comprovante</span>`}</td><td>${esc(nameOf(d.responsavel))}</td><td>${ed ? `<button class="btn sm ghost" data-a="osxDesp" data-id="${esc(a.id)}" data-rid="${esc(d.id)}">Editar</button>` : ""}</td></tr>`; }).join("")}
   </tbody></table></div><div class="osx-total">Total: <b>${brl(despTotal(a))}</b></div>` : `<div class="muted">Nenhuma despesa registrada.</div>`}</section>

  ${a.tipo !== "extra" ? `<section class="sec"><h2>Serviços extras nesta O.S.<span class="sp"></span>${(isOwner(a) && ed) || isEd() ? `<button class="btn sm" data-a="osxExtra" data-id="${esc(a.id)}">${ic("plus")}Adicionar serviço extra</button>` : ""}</h2>
   ${extras.length ? extras.map(x => `<button type="button" class="osx-card" data-a="osxOpen" data-id="${esc(x.id)}"><div class="osx-card-top"><b>${esc(x.titulo)}</b><span class="sp"></span>${sitPill(x.situacao)}</div><div class="osx-card-m"><span>${esc(x.motivo || "")}</span>${x.revisao?.decisao ? `<span>Revisão: ${esc(label(DECISAO, x.revisao.decisao))}</span>` : ""}${x.aprovacaoComercial?.status ? `<span>Aprovação comercial: ${esc(label(DECISAO, x.aprovacaoComercial.status))}</span>` : ""}</div></button>`).join("") : `<div class="muted">Demanda fora do escopo? Registre como serviço extra, com motivo, tempo, fotos, materiais e despesas próprios.</div>`}</section>` : ""}

  <section class="sec" id="osxSec-assinatura"><h2>Assinatura do cliente</h2>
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
   ${ed ? `<div class="row" style="margin-top:8px;flex-wrap:wrap;gap:8px"><button class="btn" data-a="osxReturn" data-id="${esc(a.id)}">Devolver para correção</button><label class="f" style="min-width:150px">Data programada<input class="in" type="date" value="${esc(a.programada || "")}" data-c="osxAtvProg" data-id="${esc(a.id)}" data-k="programada"></label><label class="f" style="min-width:150px">Prazo<input class="in" type="date" value="${esc(a.prazo || "")}" data-c="osxAtvProg" data-id="${esc(a.id)}" data-k="prazo"></label><label class="f" style="min-width:180px">Responsável<select class="in" data-c="osxResp" data-id="${esc(a.id)}">${assigneeOpts(a.responsavel)}</select></label><label class="f">Prazo<input class="in" type="date" value="${esc(a.prazo || "")}" data-c="osxAtvF" data-id="${esc(a.id)}" data-k="prazo"></label><label class="f">Situação<select class="in" data-c="osxAtvF" data-id="${esc(a.id)}" data-k="situacao">${opts(SIT.filter(([k]) => k !== "finalizada" && k !== "correcao"), a.situacao)}</select></label></div>` : ""}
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
// colaboradores ativos e habilitados (usuários do Controle de Usuários com acesso ativo)
function activeUsers() {
  const seen = new Set(), out = [];
  for (const u of [...(W.users || []).filter(u => u.active).map(u => ({ email: lc(u.email), name: u.name })), ...assigneeCache().map(u => ({ email: lc(u.email), name: u.name }))]) { if (!u.email || seen.has(u.email)) continue; seen.add(u.email); out.push(u); }
  return out.sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email, "pt-BR"));
}
const userTxt = u => u.name ? `${u.name} <${u.email}>` : u.email;
function respInput(name, cur, lbl, opt = {}) {
  const list = activeUsers(), c = lc(cur), u = list.find(x => x.email === c);
  return `<label class="f ${opt.cls || ""}">${lbl}<input class="in" name="${name}" list="osxUsers" autocomplete="off" placeholder="Digite o nome ou e-mail" value="${esc(c ? (u ? userTxt(u) : c) : "")}" ${opt.attrs || ""}></label>
    <datalist id="osxUsers">${list.map(u => `<option value="${esc(userTxt(u))}">`).join("")}</datalist>`;
}
// aceita "Nome <email>", o e-mail ou o nome exato; só colaboradores ativos
function parseResp(v) {
  const t = String(v || "").trim(); if (!t) return { email: "" };
  const m = /<([^>]+)>/.exec(t), e = lc(m ? m[1] : t), list = activeUsers();
  const u = list.find(x => x.email === e) || list.find(x => lc(x.name) === lc(t));
  return u ? { email: u.email, name: u.name || u.email } : { error: `"${t}" não é um colaborador ativo. Escolha da lista (cadastre em Controle de Usuários).` };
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
  const resp = osResp(o);
  return `<section class="sec osx-ossec"><h2>Execução: campo, galpão e Munck<span class="sp"></span>${o.rascunho ? `<span class="osx-sit osx-correcao">Rascunho</span>` : sitPill(flow)}</h2>
   <div class="osx-respbox ${resp ? "" : "osx-warnbox"}">
    <div><span class="muted">Responsável pela O.S.</span><b>${resp ? esc(nameOf(o.responsavel)) : "Sem responsável"}</b>${o.rascunho ? `<small class="osx-warn">Rascunho: os colaboradores ainda não veem esta O.S.</small>` : o.liberadaEm ? `<small class="muted">Liberada para execução em ${fmtDT(o.liberadaEm)}</small>` : !resp ? `<small class="osx-warn">O.S. antiga sem responsável: defina para manter o controle.</small>` : ""}</div>
    ${ed && !fin ? `<div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn sm" data-a="osxResp" data-id="${esc(o.id)}">${resp ? "Transferir responsabilidade" : "Definir responsável"}</button>${o.rascunho ? `<button class="btn sm primary" data-a="osxRelease" data-id="${esc(o.id)}">Liberar para execução</button>` : ""}</div>` : ""}
   </div>
   <div class="formgrid">
    <label class="f">Tipo de atendimento<select class="in" data-c="g" data-coll="sos" data-id="${esc(o.id)}" data-k="modalidade" ${ed ? "" : "disabled"}>${opts(MODAL, mod)}</select></label>
    ${mod === "galpao" ? `<label class="f row" style="gap:6px;align-items:center"><input type="checkbox" data-c="osxInterna" data-id="${esc(o.id)}" ${o.interna ? "checked" : ""} ${ed ? "" : "disabled"}> O.S. interna (sem cliente)</label>${g("equipamentoTxt", "Equipamento atendido")}${g("setor", "Setor")}${g("projetoInterno", "Projeto")}` : ""}
    ${g("contato", "Contato no local")}${g("contatoTelefone", "Telefone / WhatsApp do contato", "tel")}
    <label class="f s4">Serviços previstos (escopo)<textarea class="in" rows="3" data-c="g" data-coll="sos" data-id="${esc(o.id)}" data-k="escopo" ${ed ? "" : "disabled"}>${esc(o.escopo || "")}</textarea></label>
    ${mod === "munck" ? `<label class="f s4 row" style="gap:6px;align-items:center"><input type="checkbox" data-c="osxRelMunck" data-id="${esc(o.id)}" ${o.relMunck !== false ? "checked" : ""} ${ed && !fin ? "" : "disabled"}> Mostrar ao cliente, no relatório, os dados de deslocamento e operação do Munck</label>` : ""}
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
  const x = (a.execucoes || []).find(r => r.id === rid) || {}, key = "exec:" + a.id + ":" + (rid || "novo");
  const now = f => `<button type="button" class="btn sm ghost" data-a="osxNowField" data-f="${f}">Agora</button>`;
  const prevs = [["", "Atividade (geral)"], ...(a.tipo === "extra" ? [] : live(S.osAtv).filter(z => z.osId === a.osId && z.tipo === "extra" && z.paiId === a.id && (isMgr() || isOwner(z))).map(z => [z.id, "Extra: " + z.titulo]))];
  formModal(key, { title: rid ? "Editar registro de execução" : "Registrar execução", ok: "Salvar", restore: !rid,
    body: `<div class="osx-g2"><label class="f">Data de início<input class="in" name="data" type="date" value="${esc(x.data || todayISO())}"></label><label class="f">Hora de início<div class="osx-inl"><input class="in" name="inicio" type="time" value="${esc(x.inicio || "")}">${now("inicio")}</div></label>
      <label class="f">Data de término<input class="in" name="dataFim" type="date" value="${esc(x.dataFim || x.data || "")}"></label><label class="f">Hora de término<div class="osx-inl"><input class="in" name="fim" type="time" value="${esc(x.fim || "")}">${now("fim")}</div></label></div>
      <div id="osxDur" class="osx-dur muted"></div>
      ${fTa("descricao", "Serviço executado", x.descricao || "", 4)}${fTa("ocorrencias", "Ocorrências", x.ocorrencias || "", 2)}${fTa("pendencias", "Pendências", x.pendencias || "", 2)}${fTa("orientacoes", "Orientações ao cliente ou à equipe", x.orientacoes || "", 2)}${fTa("proximos", "Próximos passos", x.proximos || "", 2)}
      <div class="muted">Se o atendimento terminou depois da meia-noite, informe a data de término do dia seguinte (o app sugere sozinho quando a hora de término é menor que a de início).</div>`,
    onSubmit: f => {
      if (!f.data || !f.inicio) { toast("Informe a data e a hora de início."); return false; }
      if (!f.dataFim || f.dataFim < f.data) f.dataFim = f.data;
      if (f.fim && f.dataFim === f.data && f.fim <= f.inicio) f.dataFim = addDay(f.data);
      const row0 = { data: f.data, inicio: f.inicio, dataFim: f.dataFim, fim: f.fim };
      const d = f.fim ? durExec(row0) : null;
      if (f.fim && !(d > 0)) { toast("O término precisa ser depois do início."); return false; }
      if (d > 24 * 60) { toast("Mais de 24 horas num único registro: divida em um registro por dia."); return false; }
      if (!f.descricao.trim()) { toast("Descreva o serviço executado."); return false; }
      const r = putAtv(a.id, n => { const row = { id: rid || uid(), ...row0, dataFim: f.fim ? f.dataFim : "", descricao: f.descricao.trim(), ocorrencias: f.ocorrencias.trim(), pendencias: f.pendencias.trim(), orientacoes: f.orientacoes.trim(), proximos: f.proximos.trim(), por: x.por || me() };
        n.execucoes = rid ? (n.execucoes || []).map(e => e.id === rid ? { ...e, ...row } : e) : [...(n.execucoes || []), row]; if (n.situacao === "afazer") n.situacao = "execucao"; });
      if (!r) return false; dropDraft(key); toast(d != null && f.dataFim !== f.data ? `Execução registrada (${fmtDur(d)}, terminando em ${fmt(f.dataFim)}).` : "Execução registrada.");
    } });
  const form = document.getElementById("mform"); if (!form) return;
  const upd = () => { const E = form.elements, out = document.getElementById("osxDur"); if (!out) return;
    let df = E.dataFim.value || E.data.value; if (E.fim.value && E.inicio.value && df === E.data.value && E.fim.value <= E.inicio.value) { df = addDay(E.data.value); E.dataFim.value = df; }
    const d = durExec({ data: E.data.value, inicio: E.inicio.value, dataFim: df, fim: E.fim.value });
    out.textContent = d == null ? "" : d > 0 ? `Duração: ${fmtDur(d)}${df !== E.data.value ? " (termina em " + fmt(df) + ")" : ""}` : "O término está antes do início."; };
  form.addEventListener("input", upd); form.addEventListener("change", upd); upd();
}
/* ---------------- seletor de anexos: câmera, galeria, arquivo e Google Drive ---------------- */
const touchDev = () => matchMedia("(pointer:coarse)").matches || navigator.maxTouchPoints > 0;
const maxMb = () => num(window.BETELMIX_WEB_CONFIG?.maxUploadMb) || 20;
function pickerHTML(kind, multiple) {
  const acc = kind === "doc" ? "image/*,application/pdf" : "image/*", mul = multiple ? "multiple" : "";
  const b = (ico, txt, attrs) => `<label class="btn osx-pickbtn">${ico}<span>${txt}</span><input type="file" data-pick ${attrs} hidden></label>`;
  return `<div class="osx-pick-grid">${touchDev() ? b("📷", "Tirar foto", `accept="image/*" capture="environment"`) + b("🖼️", "Escolher da galeria", `accept="image/*" ${mul}`) : ""}${b("📁", touchDev() ? "Selecionar arquivo" : "Selecionar arquivo (pastas do Windows)", `accept="${acc}" ${mul}`)}${b("☁️", "Selecionar do Google Drive", `accept="${acc}" ${mul}`)}</div>
   <div class="muted osx-pickhint">${kind === "doc" ? "Aceita foto ou PDF. " : "Aceita imagens. "}Google Drive: no celular ou tablet, escolha "Drive" no seletor que abrir; no Windows, use a pasta do Google Drive para computador. A seleção direta dentro do ERP não está ativada (depende da autorização da API Google Picker).</div>`;
}
// liga os botões do seletor: valida tipo e tamanho, evita o mesmo arquivo duas vezes; cancelar a seleção não apaga nada
function bindPicker(root, kind, onFiles) {
  root.querySelectorAll("input[data-pick]").forEach(inp => inp.addEventListener("change", e => {
    const fs = [...(e.target.files || [])]; e.target.value = ""; if (!fs.length) return;
    const ok = [], bad = [];
    for (const f of fs) {
      const isImg = /^image\//.test(f.type) || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name), isPdf = f.type === "application/pdf" || /\.pdf$/i.test(f.name);
      if (!(isImg || (kind === "doc" && isPdf))) { bad.push(`${f.name}: tipo não aceito`); continue; }
      if (f.size > maxMb() * 1048576 && !isImg) { bad.push(`${f.name}: maior que ${maxMb()} MB`); continue; }
      ok.push(f);
    }
    if (bad.length) toast(bad.join("; "));
    if (ok.length) onFiles(ok);
  }));
}
const fileKey = f => `${f.name}|${f.size}|${f.lastModified || 0}`;
// fotos escolhidas ficam guardadas no aparelho até serem salvas: se o celular recarregar a página ao abrir a câmera, dá para recuperar
const stageKey = id => "osx-stage:" + id;
async function stageSave(atvId, st) { try { await W.IDB.set(stageKey(atvId), { ...st, files: st.files.map(f => ({ name: f.name, type: f.type, lastModified: f.lastModified || 0, blob: f, legenda: f._legenda || "" })), at: nowISO() }); W._osxStaged = W._osxStaged || new Set(); W._osxStaged.add(atvId); } catch (_) { } }
async function stageDrop(atvId) { try { await W.IDB.del(stageKey(atvId)); W._osxStaged?.delete(atvId); } catch (_) { } }
async function stageLoad(atvId) { const st = await W.IDB.get(stageKey(atvId)).catch(() => null); if (!st) return null; st.files = (st.files || []).map(x => { const f = new File([x.blob], x.name, { type: x.type, lastModified: x.lastModified }); f._legenda = x.legenda || ""; return f; }); return st; }
async function refreshStaged() { try { const k = await W.IDB.keys("osx-stage:"); W._osxStaged = new Set(k.map(x => String(x).slice(10))); } catch (_) { W._osxStaged = new Set(); } }

function linkOptions(a) {
  const o = osOf(a), base = [["geral", "Atendimento (geral)"], ["antes", "Antes do serviço"], ["depois", "Depois do serviço"]];
  if (o?.modalidade === "munck") base.push(["painel_saida", "Munck: painel na saída (odômetro)"], ["painel_retorno", "Munck: painel no retorno (odômetro)"], ["munck_operacao", "Munck: operação no local"]);
  return [...base, ...(a.execucoes || []).map(x => ["exec:" + x.id, `Execução de ${execPeriod(x)}`]), ...(a.materiais || []).flatMap(m => [["levado:" + m.id, `Material levado: ${m.item}`], ["trazido:" + m.id, `Material trazido/devolvido: ${m.item}`]])];
}
function photoModal(a, link, rid, replaceId, restored) {
  const def = rid ? `${link === "trazido" ? "trazido" : link === "exec" ? "exec" : "levado"}:${rid}` : (link || "geral");
  W._osxFiles = restored?.files || [];
  const meta0 = restored?.meta || { link: def, replaceId: replaceId || "" };
  modal({ title: replaceId || meta0.replaceId ? "Substituir anexo" : "Adicionar anexo", ok: "Salvar anexos",
    body: `${pickerHTML("foto", !(replaceId || meta0.replaceId))}
      <div id="osxPrev" class="osx-photos" style="margin-top:8px"></div>
      <label class="f">Vincular a<select class="in" name="vinculo">${opts(linkOptions(a), meta0.link || def)}</select></label>
      <div class="muted">Os anexos ficam salvos neste aparelho e são enviados em segundo plano; sem internet, vão quando a conexão voltar.</div>`,
    onSubmit: f => {
      const files = W._osxFiles || []; if (!files.length) { toast("Escolha ao menos uma foto."); return false; }
      const [tp, id] = String(f.vinculo || "geral").split(":");
      const meta = tp === "exec" ? { tipo: "execucao", id } : tp === "levado" ? { tipo: "levado", id } : tp === "trazido" ? { tipo: "trazido", id } : { tipo: tp, id: "" };
      files.forEach((x, i) => { const v = document.querySelector(`#mform [name="leg_${i}"]`)?.value; if (v != null) x._legenda = v.trim(); });
      W._osxFiles = [];
      (async () => { let n = 0; for (const x of files) { const done = await addFiles(a.id, [x], { ...meta, legenda: x._legenda || "", substitui: replaceId || meta0.replaceId || "" }); n += done.length; }
        await stageDrop(a.id); if (n) toast(`${n} anexo(s) salvo(s). O envio ao servidor acontece em segundo plano.`); render(); })();
    } });
  const form = document.getElementById("mform"); if (!form) return;
  const save = () => stageSave(a.id, { meta: { link: form.elements.vinculo?.value || def, replaceId: replaceId || meta0.replaceId || "" }, files: W._osxFiles });
  const prev = () => { const box = document.getElementById("osxPrev"); if (!box) return; const fs = W._osxFiles;
    box.innerHTML = fs.length ? fs.map((x, i) => `<figure class="osx-ph">${/^image\//.test(x.type) ? `<img src="${URL.createObjectURL(x)}" alt="prévia">` : `<div class="osx-file">📄 ${esc(x.name)}</div>`}<figcaption>${esc(x.name)} · ${(x.size / 1048576).toFixed(1)} MB</figcaption><input class="in" name="leg_${i}" placeholder="Legenda" value="${esc(x._legenda || "")}"><button type="button" class="btn sm ghost" data-a="osxDropFile" data-v="${i}">Remover</button></figure>`).join("") : `<div class="muted">Nenhum arquivo escolhido.</div>`;
    box.querySelectorAll("input[name^=leg_]").forEach((inp, i) => inp.addEventListener("input", () => { if (W._osxFiles[i]) W._osxFiles[i]._legenda = inp.value; save(); })); };
  W._osxPrev = () => { prev(); save(); };
  bindPicker(form, "foto", fs => { const have = new Set(W._osxFiles.map(fileKey)); const single = !!(replaceId || meta0.replaceId); W._osxFiles = single ? fs.slice(0, 1) : [...W._osxFiles, ...fs.filter(x => !have.has(fileKey(x)))]; prev(); save(); });
  form.elements.vinculo?.addEventListener("change", save);
  form.querySelector('[data-a="closeModal"]:not(.mback)')?.addEventListener("click", () => { if (!W._osxFiles.length) stageDrop(a.id); });
  prev();
}

/* ---------------- materiais: categoria, item do estoque, retirada, aplicação e devolução ---------------- */
const CONTROLE = [["aplicada", "Peça aplicada"], ["consumivel", "Insumo consumível"], ["retornavel", "Ferramenta ou equipamento retornável"]];
const catsAll = () => live(S.itemCats || []);
const catsTop = (all) => catsAll().filter(c => !c.paiId && (all || c.ativo !== false)).sort((a, b) => (a.ordem || 0) - (b.ordem || 0) || a.nome.localeCompare(b.nome, "pt-BR"));
const subsOf = (id, all) => catsAll().filter(c => c.paiId === id && (all || c.ativo !== false)).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
const catName = id => byId("itemCats", id)?.nome || "";
function itemMatches(i, cat, sub) { if (cat === "__sem") return !i.catId; if (cat && i.catId !== cat) return false; if (sub && i.subcatId !== sub) return false; return true; }
function matModal(a, rid) {
  const m = (a.materiais || []).find(x => x.id === rid) || {}, key = "mat:" + a.id + ":" + (rid || "novo");
  const cur = m.itemId && byId("items", m.itemId);
  formModal(key, { title: rid ? "Editar material" : "Adicionar material ou insumo", ok: "Salvar", restore: !rid,
    body: `<div class="osx-g2"><label class="f">Categoria<select class="in" name="fCat" id="osxMatCat">${opts(catsTop().map(c => [c.id, c.nome]), cur?.catId || "", "Todas as categorias")}</select></label><label class="f">Subcategoria<select class="in" name="fSub" id="osxMatSub"></select></label></div>
      <label class="f">Item do estoque<select class="in" name="itemId" id="osxMatItem"></select></label>
      <label class="f">Descrição do item<input class="in" name="itemNome" id="osxMatNome" value="${esc(m.item || "")}" autocomplete="off" placeholder="Preenchida ao escolher o item; ou digite se não for do estoque"></label>
      <div class="osx-g2">${fIn("unidade", "Unidade", m.unidade || "un")}${fIn("data", "Data", m.data || todayISO(), "date")}</div>
      <div class="osx-g2">${fSel("origem", "Procedência", MAT_ORIG, m.origem || "betelmix")}${fSel("natureza", "Controle", MAT_NAT, m.natureza || "consumivel")}</div>
      <div class="osx-g3">${fIn("qtdSaida", "Retirado / levado", m.qtdSaida ?? "", "number", 'min="0" step="any" inputmode="decimal"')}${fIn("qtdConsumida", "Aplicado / consumido", m.qtdConsumida ?? "", "number", 'min="0" step="any" inputmode="decimal"')}${fIn("qtdDevolvida", "Devolvido", m.qtdDevolvida ?? "", "number", 'min="0" step="any" inputmode="decimal"')}</div>
      <label class="f">Destino do que sobrar<select class="in" name="destino">${opts([["estoque", "Devolver ao estoque BetelMIX"], ["cliente", "Fica com o cliente"], ["descarte", "Descarte / sucata"]], m.destino || (m.origem === "cliente" ? "cliente" : "estoque"))}</select></label>
      ${fIn("obs", "Observação", m.obs || "")}
      <div id="osxMatSaldo" class="osx-dur muted"></div>
      <div class="muted">Ferramenta retornável não é consumida: informe o que saiu e o que voltou. Fotos do material levado e trazido: botão "Foto" na lista.</div>`,
    onSubmit: f => {
      const it = f.itemId && byId("items", f.itemId);
      const nome = (f.itemNome || "").trim() || (it ? `${it.codigo || ""} ${it.nome}`.trim() : "");
      if (!nome) { toast("Escolha o item do estoque ou descreva o material."); return false; }
      const q = k => f[k] === "" ? "" : num(f[k]);
      if (f.natureza === "retornavel" && num(f.qtdConsumida) > 0) { toast("Ferramenta ou equipamento retornável não é consumido. Deixe \"Aplicado\" em branco."); return false; }
      if ([f.qtdSaida, f.qtdConsumida, f.qtdDevolvida].some(v => v !== "" && num(v) < 0)) { toast("Quantidades não podem ser negativas."); return false; }
      if (f.qtdSaida !== "" && num(f.qtdConsumida) + num(f.qtdDevolvida) > num(f.qtdSaida) + 1e-9) { toast("Aplicado + devolvido passa do que foi retirado. Confira as quantidades."); return false; }
      if (f.qtdSaida === "" && num(f.qtdDevolvida) > 0) { toast("Informe quanto foi retirado antes de registrar a devolução."); return false; }
      const r = putAtv(a.id, n => { const row = { id: rid || uid(), item: nome, itemId: f.itemId || "", unidade: (f.unidade || "").trim() || it?.unidade || "", data: f.data, origem: f.origem, natureza: f.natureza, qtdSaida: q("qtdSaida"), qtdConsumida: f.natureza === "retornavel" ? "" : q("qtdConsumida"), qtdDevolvida: q("qtdDevolvida"), destino: f.destino, obs: f.obs.trim(), responsavel: m.responsavel || lc(a.responsavel) || me(), lancadoPor: m.lancadoPor || me() };
        n.materiais = rid ? (n.materiais || []).map(x => x.id === rid ? { ...x, ...row } : x) : [...(n.materiais || []), row]; if (n.situacao === "afazer") n.situacao = "execucao"; });
      if (!r) return false; dropDraft(key); toast("Material salvo." + (f.itemId && f.origem === "betelmix" ? " A retirada e a devolução entram no estoque quando a gestão lançar (ou ao finalizar a O.S.)." : ""));
    } });
  const form = document.getElementById("mform"); if (!form) return;
  const E = form.elements, selCat = E.fCat, selSub = E.fSub, selIt = E.itemId;
  const fillSub = () => { const v = selSub.value; selSub.innerHTML = opts(subsOf(selCat.value).map(c => [c.id, c.nome]), v, selCat.value ? "Todas as subcategorias" : "—"); };
  const fillItems = () => { const keep = selIt.value || m.itemId || ""; const L = live(S.items).filter(i => i.controlaEstoque && itemMatches(i, selCat.value, selSub.value)).sort((x, y) => (x.codigo || "").localeCompare(y.codigo || ""));
    if (keep && !L.some(i => i.id === keep) && byId("items", keep)) L.unshift(byId("items", keep));
    selIt.innerHTML = opts(L.map(i => [i.id, `${i.codigo || ""} ${i.nome}${i.unidade ? " (" + i.unidade + ")" : ""}`.trim()]), keep, L.length ? "Material fora do estoque (digitar abaixo)" : "Nenhum item nesta categoria"); };
  const saldo = () => { const out = document.getElementById("osxMatSaldo"); if (!out) return; const ret = E.natureza.value === "retornavel"; const p = r2(num(E.qtdSaida.value) - (ret ? 0 : num(E.qtdConsumida.value)) - num(E.qtdDevolvida.value));
    out.textContent = E.qtdSaida.value === "" ? "" : p > 0 ? `Ainda em poder do colaborador / vinculado à O.S.: ${fmtQ(p)} ${E.unidade.value}` : p < 0 ? "Aplicado + devolvido passa do retirado." : "Tudo aplicado ou devolvido."; };
  selCat.addEventListener("change", () => { selSub.value = ""; fillSub(); fillItems(); });
  selSub.addEventListener("change", fillItems);
  selIt.addEventListener("change", () => { const it = byId("items", selIt.value); if (it) { E.itemNome.value = `${it.codigo || ""} ${it.nome}`.trim(); if (it.unidade) E.unidade.value = it.unidade; if (it.controle) E.natureza.value = it.controle === "retornavel" ? "retornavel" : "consumivel"; } saldo(); });
  form.addEventListener("input", saldo); fillSub(); if (cur?.subcatId) selSub.value = cur.subcatId; fillItems(); saldo();
}
function despModal(a, rid) {
  const d = (a.despesas || []).find(x => x.id === rid) || {}, key = "desp:" + a.id + ":" + (rid || "novo");
  W._osxComp = null;
  formModal(key, { title: rid ? "Editar despesa" : "Adicionar despesa", ok: "Salvar", restore: !rid,
    body: `<div class="osx-g2">${fSel("categoria", "Categoria", DESP_CAT, d.categoria || "combustivel")}${fIn("data", "Data", d.data || todayISO(), "date")}</div>
      <div class="osx-g2">${fIn("valor", "Valor (R$)", d.valor ?? "", "number", 'min="0" step="0.01" inputmode="decimal"')}${fIn("descricao", "Descrição", d.descricao || "")}</div>
      <div class="f"><span>Comprovante (foto ou PDF da nota ou recibo)</span>${pickerHTML("doc", false)}</div>
      <div id="osxCompPrev" class="muted">${rid ? "Para trocar o comprovante, escolha um novo arquivo: o anterior fica no histórico." : ""}</div>`,
    onSubmit: f => {
      if (!(num(f.valor) > 0)) { toast("Informe o valor da despesa."); return false; }
      const file = W._osxComp, id = rid || uid();
      const r = putAtv(a.id, n => { const row = { id, categoria: f.categoria, data: f.data, valor: r2(num(f.valor)), descricao: f.descricao.trim(), responsavel: d.responsavel || me() };
        n.despesas = rid ? (n.despesas || []).map(x => x.id === rid ? { ...x, ...row } : x) : [...(n.despesas || []), row]; if (n.situacao === "afazer") n.situacao = "execucao"; });
      if (!r) return false; dropDraft(key); W._osxComp = null;
      if (file) { const old = docsOf(a.id, x => x.vinculo?.tipo === "despesa" && x.vinculo.id === id)[0]; addFiles(a.id, [file], { tipo: "despesa", id, legenda: `Comprovante: ${label(DESP_CAT, f.categoria)} ${brl(f.valor)}`, substitui: old?.id || "" }).then(x => { if (x.length) { toast("Comprovante salvo. O envio acontece em segundo plano."); render(); } }); }
      else toast(rid ? "Despesa atualizada." : "Despesa registrada. Lembre de anexar o comprovante.");
    } });
  const form = document.getElementById("mform"); if (!form) return;
  bindPicker(form, "doc", fs => { const f = fs[0]; W._osxComp = f; const b = document.getElementById("osxCompPrev"); if (b) b.innerHTML = /^image\//.test(f.type) ? `<img src="${URL.createObjectURL(f)}" alt="comprovante" style="max-width:180px;border-radius:6px"> ${esc(f.name)}` : `📄 ${esc(f.name)} (${(f.size / 1048576).toFixed(1)} MB)`; });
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
      setTimeout(() => openAtv(n.id), 30);
    } });
}
/* ---------------- tela exclusiva de assinatura (dedo ou caneta stylus) ---------------- */
function signScreen(a) {
  const o = osOf(a);
  const elig = atvsOf(a.osId).filter(x => x.situacao !== "finalizada" && (isEd() || isOwner(x)) && !(x.tipo === "extra" && x.revisao?.decisao === "recusado"));
  const pre = new Set([a.id, ...elig.filter(x => x.paiId === a.id || x.id === a.paiId).map(x => x.id)]);
  const prev = sigsOf(a.osId).filter(s => (s.escopo || []).includes(a.id)).pop();
  document.getElementById("osxSign")?.remove();
  const el = document.createElement("div"); el.id = "osxSign"; el.className = "osx-signscreen"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-label", "Assinatura do cliente");
  el.innerHTML = `<header class="osx-sign-h"><div><b>Assinatura do cliente</b><span>${esc(o?.numero || "")} · ${esc(clientName(o))}</span></div></header>
   <div class="osx-sign-body">
    <div class="osx-sign-info">
     ${elig.length > 1 ? `<div class="osx-scope"><span class="muted">Serviços que o cliente está confirmando</span>${elig.map(x => `<label class="osx-chk"><input type="checkbox" class="osxScope" value="${esc(x.id)}" ${pre.has(x.id) ? "checked" : ""}> ${esc(x.titulo)}${x.tipo === "extra" ? " (extra)" : ""}</label>`).join("")}</div>` : ""}
     <details class="osx-sign-sum" open><summary>Resumo do atendimento que será assinado</summary><pre class="osx-resumo" id="osxResumo"></pre></details>
     <label class="f">Nome de quem está assinando<input class="in" id="osxSignName" autocomplete="name" enterkeyhint="done" placeholder="${esc(o?.contato ? "Ex.: " + o.contato : "Nome completo")}"></label>
     <label class="f">Documento ou cargo (opcional)<input class="in" id="osxSignDoc" enterkeyhint="done"></label>
     ${prev ? `<div class="muted">Já existe uma assinatura anterior (${esc(prev.nome)}, ${fmtDT(prev.at)}). Ela fica guardada no histórico.</div>` : ""}
    </div>
    <div class="osx-sign-padwrap"><canvas id="osxPad" class="osx-pad2" aria-label="Área para assinar com o dedo ou a caneta"></canvas><div class="osx-sign-line"><span>Assine acima da linha</span></div></div>
   </div>
   <footer class="osx-sign-f"><button type="button" class="btn" data-sig="clear">Limpar</button><span class="sp"></span><button type="button" class="btn" data-sig="cancel">Cancelar</button><button type="button" class="btn primary" data-sig="ok" disabled>Confirmar</button></footer>`;
  document.body.appendChild(el); document.documentElement.classList.add("osx-noscroll");
  const $q = s => el.querySelector(s), pad = $q("#osxPad"), name = $q("#osxSignName"), okBtn = $q('[data-sig="ok"]');
  const scope = () => { const ids = [...el.querySelectorAll(".osxScope:checked")].map(i => i.value); return ids.length ? ids : (elig.length > 1 ? [] : [a.id]); };
  const updSum = () => { const ids = scope(); $q("#osxResumo").textContent = ids.length ? resumoTexto(a.osId, ids) : "Marque ao menos um serviço."; check(); };
  // traços guardados nas medidas da área em que começaram (bw x bh); ao girar a tela, o desenho inteiro é
  // reencaixado na nova área mantendo a proporção (escala s, centralizado)
  const strokes = []; let cur = null, ctx, dpr = 1, bw = 0, bh = 0, cw = 1, chh = 1, sc = 1, ox = 0, oy = 0;
  const fit = () => { if (!bw) { sc = 1; ox = oy = 0; return; } sc = Math.min(cw / bw, chh / bh); ox = (cw - bw * sc) / 2; oy = (chh - bh * sc) / 2; };
  const resize = () => { const r = pad.getBoundingClientRect(); dpr = Math.max(1, window.devicePixelRatio || 1); cw = Math.max(1, r.width); chh = Math.max(1, r.height); if (!strokes.length) { bw = 0; bh = 0; } pad.width = Math.round(cw * dpr); pad.height = Math.round(chh * dpr); ctx = pad.getContext("2d"); fit(); redraw(); };
  const X = p => (ox + p.x * sc) * dpr, Y = p => (oy + p.y * sc) * dpr;
  const drawSeg = (p, q2, w) => { ctx.lineWidth = w * sc * dpr; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = "#111"; ctx.beginPath(); ctx.moveTo(X(p), Y(p)); ctx.lineTo(X(q2), Y(q2)); ctx.stroke(); };
  const width = p => p.t === "pen" ? 1.2 + 2.6 * (p.p || 0.5) : 2.6;
  const redraw = () => { if (!ctx) return; ctx.clearRect(0, 0, pad.width, pad.height); strokes.forEach(s => { for (let i = 1; i < s.length; i++) drawSeg(s[i - 1], s[i], width(s[i])); if (s.length === 1) drawSeg(s[0], { x: s[0].x + 0.5, y: s[0].y }, width(s[0])); }); };
  const pos = e => { const r = pad.getBoundingClientRect(); if (!bw) { bw = cw; bh = chh; fit(); } return { x: (e.clientX - r.left - ox) / sc, y: (e.clientY - r.top - oy) / sc, p: e.pressure || 0.5, t: e.pointerType }; };
  const inked = () => strokes.reduce((t, s) => t + s.length, 0) >= 4;
  const check = () => { okBtn.disabled = !(name.value.trim() && inked() && scope().length); };
  pad.addEventListener("pointerdown", e => { e.preventDefault(); try { pad.setPointerCapture(e.pointerId); } catch (_) { } cur = [pos(e)]; strokes.push(cur); redraw(); });
  pad.addEventListener("pointermove", e => { if (!cur) return; e.preventDefault(); let evs = e.getCoalescedEvents ? e.getCoalescedEvents() : null; if (!evs || !evs.length) evs = [e]; for (const ev of evs) { const p = pos(ev), last = cur[cur.length - 1]; cur.push(p); drawSeg(last, p, width(p)); } });
  const up = () => { if (cur) { cur = null; check(); } };
  pad.addEventListener("pointerup", up); pad.addEventListener("pointercancel", up); pad.addEventListener("lostpointercapture", up);
  ["touchstart", "touchmove"].forEach(t => pad.addEventListener(t, e => e.preventDefault(), { passive: false }));
  const ro = new ResizeObserver(() => resize()); ro.observe(pad);
  name.addEventListener("input", check);
  el.querySelectorAll(".osxScope").forEach(i => i.addEventListener("change", updSum));
  let closed = false;
  const close = (viaBack) => { if (closed) return; closed = true; ro.disconnect(); window.removeEventListener("popstate", onPop); el.remove(); document.documentElement.classList.remove("osx-noscroll"); if (!viaBack && history.state && history.state.osxSign) history.back(); };
  const onPop = () => close(true);
  try { history.pushState({ ...(history.state || {}), osxSign: 1 }, ""); } catch (_) { }
  window.addEventListener("popstate", onPop);
  $q('[data-sig="clear"]').onclick = () => { strokes.length = 0; bw = bh = 0; fit(); redraw(); check(); };
  $q('[data-sig="cancel"]').onclick = () => { if (inked() && !confirm("Descartar a assinatura desenhada?")) return; close(false); };
  okBtn.onclick = () => {
    const escopo = scope(); if (!escopo.length || !name.value.trim() || !inked()) return check();
    const resumo = resumoTexto(a.osId, escopo);
    const k = 900 / bw, out = document.createElement("canvas"); out.width = 900; out.height = Math.max(200, Math.round(bh * k));
    const cx = out.getContext("2d"); cx.fillStyle = "#fff"; cx.fillRect(0, 0, out.width, out.height); cx.strokeStyle = "#111"; cx.lineCap = "round"; cx.lineJoin = "round";
    strokes.forEach(s => { for (let i = 1; i < s.length; i++) { cx.lineWidth = width(s[i]) * k; cx.beginPath(); cx.moveTo(s[i - 1].x * k, s[i - 1].y * k); cx.lineTo(s[i].x * k, s[i].y * k); cx.stroke(); } });
    const rec = { id: uid(), osId: a.osId, escopo, tipo: o?.modalidade === "munck" ? "aceite" : "ciencia", nome: name.value.trim(), documento: $q("#osxSignDoc").value.trim(), at: nowISO(), resumo, hash: cyrb(resumo), img: out.toDataURL("image/png"), coletadoPor: me(), substitui: prev?.id || "", dispositivo: `${touchDev() ? "toque" : "mouse"}${strokes.some(s => s[0]?.t === "pen") ? " · caneta" : ""} · ${Math.round(screen.width)}x${Math.round(screen.height)}` };
    const msg = W.clientCheck("osAss", null, rec); if (msg) { toast(msg); return; }
    Store.put("osAss", rec); close(false); render(); toast("Assinatura coletada.");
    setTimeout(() => document.getElementById("osxSec-assinatura")?.scrollIntoView({ block: "start", behavior: "smooth" }), 80);
  };
  resize(); updSum(); setTimeout(() => name.focus({ preventScroll: true }), 50);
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
      <ul><li>as atividades ficam finalizadas e bloqueadas;</li><li>as retiradas e devoluções de materiais do estoque BetelMIX ainda não lançadas são lançadas (sem duplicar);</li><li>o relatório final em PDF é gerado e arquivado na O.S.</li></ul>
      ${internal ? `<h3>Validação interna</h3>${fIn("valPor", "Validado por", W.me?.name || me())}${fTa("valObs", "Observação da validação", "", 2)}` : ""}`,
    onSubmit: f => { if (internal && !String(f.valPor || "").trim()) { toast("Informe quem validou."); return false; } doFinalize(o.id, internal ? { por: me(), nome: f.valPor.trim(), obs: (f.valObs || "").trim(), em: nowISO() } : null); } });
}
/* ---------------- materiais da O.S. no estoque ----------------
   Regra: a retirada (Retirado/levado) dá saída física do estoque e a devolução dá entrada de volta.
   O que foi aplicado/consumido fica como consumo da O.S. (saída − devolução). Cada linha de material
   tem uma chave (atividade:material); lança só a diferença ainda não lançada, então correções e
   reenvios não duplicam. Ferramenta retornável segue a mesma regra: enquanto não volta, fica fora do estoque. */
const stockLine = m => m.origem === "betelmix" && !!m.itemId && byId("items", m.itemId)?.controlaEstoque !== false;
function stockPosted(a, m) { const key = `${a.id}:${m.id}`; return r2(S.moves.filter(x => x.origem?.linha === key && !x.estornoDe && !(typeof isReversed === "function" && isReversed(x.id))).reduce((t, x) => t + (x.linhas || []).reduce((s2, l) => s2 + (x.tipo === "saida" ? num(l.qtd) : x.tipo === "devolucao" ? -num(l.qtd) : 0), 0), 0)); }
const stockTarget = m => r2(num(m.qtdSaida) - num(m.qtdDevolvida));
const stockPending = (a, m) => r2(stockTarget(m) - stockPosted(a, m));
function stockStatus(a, m) {
  if (m.reqId && !W.isAdmin() && W.level("estoque") < 1) return `<span class="pos">entregue pelo almoxarifado (${esc(m.reqNumero || "")})</span>`;
  if (!stockLine(m)) return `<span class="muted">${m.origem === "cliente" ? "do cliente" : m.origem === "compra" ? "compra da O.S." : "fora do estoque"}</span>`;
  const p = stockPending(a, m), d = stockPosted(a, m);
  return Math.abs(p) < 1e-9 ? `<span class="pos">lançado (${fmtQ(d)})</span>` : `<span class="osx-warn">a lançar: ${p > 0 ? "saída " + fmtQ(p) : "devolução " + fmtQ(-p)}</span>`;
}
function postStockAtv(a) {
  const o = osOf(a); let n = 0;
  for (const m of (a.materiais || [])) {
    if (!stockLine(m)) continue; const diff = stockPending(a, m); if (Math.abs(diff) < 1e-9) continue;
    const mv = postMove({ tipo: diff > 0 ? "saida" : "devolucao", linhas: [{ itemId: m.itemId, qtd: Math.abs(diff) }], origem: { tipo: "os", id: o.id, numero: o.numero, linha: `${a.id}:${m.id}`, atvId: a.id, responsavel: m.responsavel || a.responsavel || "" }, obs: `${o.numero} · ${a.titulo} · ${m.item} · ${diff > 0 ? "retirada por" : "devolução de"} ${nameOf(m.responsavel || a.responsavel)}` });
    if (!mv) return { ok: false, msg: `Estoque de ${m.item} não lançado.`, n };
    n++;
  }
  return { ok: true, n };
}
async function doFinalize(osId, val) {
  const o = byId("sos", osId), inc = includedAtvs(o);
  // estoque: retirada e devolução lançadas sem duplicar (só a diferença ainda não lançada de cada linha)
  if (W.level("estoque") >= 2) { for (const a of inc) { const r = postStockAtv(a); if (!r.ok) { toast(r.msg + " Corrija o estoque e finalize de novo (nada é lançado em dobro)."); return; } } }
  else if (inc.some(a => (a.materiais || []).some(m => stockLine(m) && stockPending(a, m)))) toast("Sem permissão no Estoque: a retirada e a devolução dos materiais não foram lançadas. Peça a quem cuida do estoque.");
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
    if (ex2.length) tb(["Data", "Início", "Término", "Duração", "Descrição / ocorrências / pendências"], ex2.map(x => [fmt(x.data), x.inicio || "", (x.dataFim && x.dataFim !== x.data ? fmt(x.dataFim).slice(0, 5) + " " : "") + (x.fim || ""), fmtDur(durExec(x)), [x.descricao, x.ocorrencias && "Ocorrências: " + x.ocorrencias, x.pendencias && "Pendências: " + x.pendencias, x.orientacoes && "Orientações: " + x.orientacoes, x.proximos && "Próximos passos: " + x.proximos].filter(Boolean).join("\n")]), { columnStyles: { 0: { cellWidth: 20 }, 1: { cellWidth: 14 }, 2: { cellWidth: 16 }, 3: { cellWidth: 16 } } });
    if (o.modalidade === "munck" && a.munck && !ex && o.relMunck !== false) { const k = a.munck, c = munckCalc(k); tb(["Munck: deslocamento e operação", ""], [["Saída da base", fmtDTl(k.saidaEm)], ["Chegada ao local", fmtDTl(k.chegadaEm)], ["Início / término da operação", `${fmtDTl(k.inicioOp)} / ${fmtDTl(k.fimOp)}`], ["Retorno à base", fmtDTl(k.retornoEm)], ["Local", k.local || o.local || ""], ["Odômetro saída / retorno", `${k.odoSaida ?? ""} / ${k.odoRetorno ?? ""} km`], ["Quilometragem percorrida", c.km != null ? c.km.toLocaleString("pt-BR") + " km" : ""], ["Tempo total fora da base", fmtDur(c.fora)], ["Tempo de operação", fmtDur(c.op)]], { columnStyles: { 0: { fontStyle: "bold", cellWidth: 60 } } }); }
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
      ${(() => { const partner = byId("partners", o.partnerId), cs = [...(o.contatoTelefone ? [{ nome: o.contato || "Contato da O.S.", tel: o.contatoTelefone }] : []), ...(partner?.contatos || []).filter(c => c.telefone || c.celular || c.whatsapp).map(c => ({ nome: c.nome || "Contato", tel: c.whatsapp || c.celular || c.telefone, cargo: c.cargo }))].filter((c, i, L) => L.findIndex(x => digits(x.tel) === digits(c.tel)) === i);
        return cs.length ? `<label class="f">Contato do cliente<select class="in" id="osxWaPick">${cs.map(c => `<option value="${esc(c.tel)}">${esc(c.nome)}${c.cargo ? " · " + esc(c.cargo) : ""} — ${esc(c.tel)}</option>`).join("")}<option value="">Outro número (digitar)</option></select></label>` : `<div class="muted">Nenhum contato com telefone no cadastro do cliente. Digite o número.</div>`; })()}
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
  const pk = document.getElementById("osxWaPick"), fe = document.querySelector('#mform [name="fone"]'); if (pk && fe) { const sync = () => { if (pk.value) fe.value = pk.value; }; pk.addEventListener("change", sync); if (!fe.value) sync(); }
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
  osxOpen: (d, el, e) => { e?.preventDefault?.(); openAtv(d.id); },
  osxCloseSel: () => { UI.oqSel = null; render(); },
  osxCatTab: d => { UI.catTab = d.v; render(); },
  osxOsRespF: d => { UI.osResp = d.v; UI.osFilter = "todas"; render(); },
  osxCatNew: d => { if (canCats()) catModal("", d.id || ""); },
  osxCatEdit: d => { if (canCats()) catModal(d.id); },
  osxCatToggle: d => { const c = byId("itemCats", d.id); if (!c || !canCats()) return; const on = c.ativo === false; mut("itemCats", c.id, n => { n.ativo = on; }, on ? "Reativada" : "Inativada"); toast(on ? "Reativada." : "Inativada: deixa de aparecer para novas classificações."); },
  osxCatSeed: () => { if (!canCats()) return; const novos = []; CAT_SEED.forEach(([c, subs], i) => { const cid = "cat-" + slugify(c); if (!byId("itemCats", cid)) novos.push({ id: cid, nome: c, paiId: "", ordem: i + 1 }); subs.forEach(s2 => { const sid = cid + "--" + slugify(s2); if (!byId("itemCats", sid)) novos.push({ id: sid, nome: s2, paiId: cid, ordem: 0 }); }); });
    if (!novos.length) return toast("A classificação sugerida já está cadastrada.");
    confirmBox(`Cadastrar ${novos.filter(x => !x.paiId).length} categoria(s) e ${novos.filter(x => x.paiId).length} subcategoria(s) da classificação sugerida? As que já existem não são alteradas.`, () => { novos.forEach(x => Store.put("itemCats", { ...x, ativo: true, createdAt: nowISO(), criadoPor: me(), history: [{ at: nowISO(), text: "Criada pela classificação sugerida" }] })); toast("Classificação sugerida cadastrada."); }, "Cadastrar"); },
  osxCatApply: () => { const sel = UI.catSel || new Set(), cat = document.getElementById("osxBCat")?.value, sub = document.getElementById("osxBSub")?.value, ctl = document.getElementById("osxBCtl")?.value;
    if (!sel.size) return toast("Marque ao menos um item."); if (!cat) return toast("Escolha a categoria.");
    const its = [...sel].map(id => byId("items", id)).filter(Boolean);
    confirmBox(`Classificar ${its.length} item(ns) em <b>${esc(catName(cat))}${sub ? " › " + esc(catName(sub)) : ""}</b>${ctl ? ` como <b>${esc(label(CONTROLE, ctl))}</b>` : ""}?<div class="muted" style="margin-top:6px">${its.slice(0, 12).map(i => esc(`${i.codigo || ""} ${i.nome}`)).join("<br>")}${its.length > 12 ? "<br>…" : ""}</div>`, () => {
      its.forEach(i => mut("items", i.id, n => { n.catId = cat; n.subcatId = sub || ""; if (ctl) n.controle = ctl; }, `Classificado em ${catName(cat)}${sub ? " › " + catName(sub) : ""}`)); UI.catSel = new Set(); toast(`${its.length} item(ns) classificado(s).`); render(); }, "Classificar"); },
  osxGo: d => { const el = document.getElementById("osxSec-" + d.v); if (el) el.scrollIntoView({ block: "start", behavior: "smooth" }); },
  osxStock: d => { const a = byId("osAtv", d.id); if (!a || W.level("estoque") < 2) return toast("Somente quem cuida do estoque lança retiradas e devoluções."); const r = postStockAtv(a); if (r.ok) toast(r.n ? `${r.n} lançamento(s) de estoque registrado(s).` : "Nada a lançar."); else toast(r.msg); render(); },
  osxTab: d => { UI.oq = { ...(UI.oq || {}), tab: d.v }; render(); },
  osxF2: d => { UI.oq = { ...(UI.oq || {}), tab: "atv", sit: "todas", [d.k]: d.v }; setView("atividades"); },
  osxSit: d => { UI.oq = { ...(UI.oq || {}), sit: UI.oq?.sit === d.v ? "abertas" : d.v }; render(); },
  osxExec: d => { const a = byId("osAtv", d.id); if (a && canEditAtv(a)) execModal(a, d.rid); },
  osxNowField: d => { const i = document.querySelector(`#mform [name="${d.f}"]`); if (i) { i.value = nowHM(); i.dispatchEvent(new Event("input", { bubbles: true })); } },
  osxPhoto: d => { const a = byId("osAtv", d.id); if (a && canEditAtv(a)) photoModal(a, d.link, d.rid); },
  osxReplace: d => { const doc = byId("docs", d.id), a = doc && byId("osAtv", String(doc.reference).slice(6)); if (!a || !canEditAtv(a)) return; const t = doc.vinculo?.tipo || "geral", vid = doc.vinculo?.id || ""; photoModal(a, vid ? (t === "execucao" ? "exec" : t === "trazido" ? "trazido" : "levado") : t, vid, doc.id); },
  osxRecover: d => { const a = byId("osAtv", d.id); if (!a) return; stageLoad(a.id).then(st => { if (!st || !st.files.length) { stageDrop(a.id); render(); return toast("Nada para recuperar."); } photoModal(a, st.meta?.link, "", st.meta?.replaceId || "", st); }); },
  osxDiscard: d => { stageDrop(d.id).then(() => render()); },
  osxDropFile: d => { (W._osxFiles || []).splice(+d.v, 1); W._osxPrev?.(); },
  osxMat: d => { const a = byId("osAtv", d.id); if (a && canEditAtv(a)) matModal(a, d.rid); },
  osxDesp: d => { const a = byId("osAtv", d.id); if (a && canEditAtv(a)) despModal(a, d.rid); },
  osxExtra: d => { const a = byId("osAtv", d.id); if (a) extraModal(a); },
  osxEditExtra: d => { const a = byId("osAtv", d.id); if (a && canEditAtv(a)) extraModal(a, a.id); },
  osxSign: d => { const a = byId("osAtv", d.id); if (a) signScreen(a); },
  osxSigView: d => { const s = byId("osAss", d.id); if (s) modal({ title: `Assinatura de ${esc(s.nome)}`, ok: "Fechar", body: `<div class="muted">${fmtDT(s.at)} · coletada por ${esc(nameOf(s.coletadoPor))} · resumo ${esc(s.hash)}</div><img src="${s.img}" alt="assinatura" style="max-width:100%;background:#fff;border-radius:8px"><pre class="osx-resumo">${esc(s.resumo)}</pre>`, onSubmit: () => { } }); },
  osxSend: d => { const a = byId("osAtv", d.id); if (a) sendToReview(a); },
  osxMunckNow: d => { const a = byId("osAtv", d.id); if (a && canEditAtv(a)) putAtv(a.id, n => { n.munck = { ...(n.munck || {}), [d.k]: nowLocal() }; if (n.situacao === "afazer") n.situacao = "execucao"; }); },
  osxReturn: d => { const a = byId("osAtv", d.id); if (!a) return; modal({ title: "Devolver para correção", ok: "Devolver", body: `${fTa("texto", "O que precisa ser corrigido", "", 3)}<label class="row" style="gap:6px"><input type="checkbox" name="todas" value="1" checked> Devolver também as outras atividades deste responsável nesta O.S. que estão em revisão</label>`, onSubmit: f => { if (!f.texto.trim()) { toast("Descreva a correção."); return false; } const L = f.todas ? atvsOf(a.osId).filter(x => lc(x.responsavel) === lc(a.responsavel) && x.situacao === "revisao") : [a]; if (!L.includes(a)) L.push(a); L.forEach(x => putAtv(x.id, n => { n.situacao = "correcao"; n.correcao = { texto: f.texto.trim(), por: me(), porNome: W.me?.name || "", em: nowISO() }; })); toast("Devolvido para correção."); } }); },
  osxCommercial: d => { const a = byId("osAtv", d.id), ac = a?.aprovacaoComercial || {}; if (!a) return; modal({ title: "Aprovação comercial do serviço extra", ok: "Salvar", body: `<div class="muted">Registro separado da assinatura de ciência do atendimento.</div><div class="grid2">${fSel("status", "Situação", DECISAO, ac.status || "aprovado")}${fSel("forma", "Forma", FORMA, ac.forma || "whatsapp")}</div><div class="grid2">${fIn("cliente", "Aprovado por (cliente)", ac.cliente || "")}${fIn("em", "Data", ac.em || todayISO(), "date")}</div>${fIn("valor", "Valor combinado (R$, opcional)", ac.valor ?? "", "number", 'min="0" step="0.01"')}${fTa("obs", "Observação", ac.obs || "", 2)}`, onSubmit: f => { putAtv(a.id, n => { n.aprovacaoComercial = { status: f.status, forma: f.forma, cliente: f.cliente.trim(), em: f.em, valor: f.valor === "" ? "" : r2(num(f.valor)), obs: f.obs.trim(), registradoPor: me(), registradoEm: nowISO() }; }, "Aprovação comercial registrada."); } }); },
  osxAddAtv: d => { const o = byId("sos", d.id); if (!o) return; refreshAssignees().then(() => { formModal("atv:" + o.id, { title: "Adicionar atividade prevista", ok: "Adicionar", restore: false,
    body: `${fIn("titulo", "Atividade (serviço previsto)", "")}${fTa("descricao", "O que fazer (informações para a execução)", "", 3)}<div class="grid2">${respInput("responsavel", o.responsavel || "", "Responsável pela atividade")}${fIn("prazo", "Prazo", o.prazo || "", "date")}</div>${fIn("programada", "Data programada (aparece no calendário do responsável)", o.programada || "", "date")}${osResp(o) ? `<div class="muted">Sugerido o responsável pela O.S. (${esc(nameOf(o.responsavel))}). Troque se outra pessoa for executar.</div>` : ""}`,
    onSubmit: f => { if (!f.titulo.trim()) { toast("Informe a atividade."); return false; } const R = parseResp(f.responsavel); if (R.error || !R.email) { toast(R.error || "Escolha o responsável pela atividade."); return false; }
      const n = { id: uid(), osId: o.id, tipo: "prevista", titulo: f.titulo.trim(), descricao: f.descricao.trim(), responsavel: R.email, responsavelNome: R.name, prazo: f.prazo, programada: f.programada || "", situacao: "afazer", execucoes: [], materiais: [], despesas: [], createdAt: nowISO(), criadoPor: me() };
      Store.put("osAtv", n); dropDraft("atv:" + o.id); toast(`Atividade atribuída a ${R.name}${o.rascunho ? " (a O.S. ainda é rascunho: libere para execução)" : ""}.`); } }); }); },
  osxResp: d => { const o = byId("sos", d.id); if (!o) return; refreshAssignees().then(() => {
    const cur = osResp(o), L = atvsOf(o.id).filter(a => cur && lc(a.responsavel) === cur && a.situacao !== "finalizada");
    modal({ title: cur ? `Transferir responsabilidade da ${esc(o.numero)}` : `Responsável pela ${esc(o.numero)}`, ok: cur ? "Transferir" : "Salvar",
      body: `${cur ? `<div class="muted">Atual: <b>${esc(nameOf(cur))}</b></div>` : ""}${respInput("novo", "", "Novo responsável pela O.S.")}
        ${L.length ? `<label class="row osx-chk"><input type="checkbox" name="levar" value="1"> Transferir também ${L.length} atividade(s) em aberto de ${esc(nameOf(cur))} para o novo responsável</label><div class="muted">Sem marcar, as atividades continuam com quem já está executando.</div>` : ""}
        ${fIn("motivo", "Motivo (fica no histórico)", "")}`,
      onSubmit: f => { const R = parseResp(f.novo); if (R.error || !R.email) { toast(R.error || "Escolha o novo responsável."); return false; } if (R.email === cur) { toast("Este já é o responsável."); return false; }
        mut("sos", o.id, n => { n.responsavel = R.email; n.responsavelNome = R.name; n.transferencias = [...(n.transferencias || []), { de: cur, para: R.email, em: nowISO(), por: me(), motivo: f.motivo.trim(), atividades: f.levar ? L.map(a => a.id) : [] }]; }, cur ? `Responsabilidade transferida de ${nameOf(cur)} para ${R.name}${f.motivo ? " (" + f.motivo.trim() + ")" : ""}` : `Responsável definido: ${R.name}`);
        if (f.levar) L.forEach(a => putAtv(a.id, n => { n.responsavel = R.email; n.responsavelNome = R.name; }));
        toast(cur ? `Responsabilidade transferida para ${R.name}${f.levar ? ` com ${L.length} atividade(s)` : ""}.` : `Responsável definido: ${R.name}.`); } }); }); },
  osxRelease: d => { const o = byId("sos", d.id); if (!o) return; if (!osResp(o)) { toast("Defina o responsável pela O.S. antes de liberar para execução."); return A.osxResp(d); }
    const L = atvsOf(o.id); confirmBox(`Liberar a ${esc(o.numero)} para execução? ${L.length ? `${L.length} atividade(s) passam a aparecer para os responsáveis.` : "Ainda não há atividades: o responsável pela O.S. já poderá vê-la."}`, () => { mut("sos", o.id, n => { n.rascunho = false; n.liberadaEm = nowISO(); n.liberadaPor = me(); if (n.status === "aberta") n.status = "programada"; }, "Liberada para execução"); toast("O.S. liberada para execução."); }, "Liberar"); },
  osxFinalize: d => { const o = byId("sos", d.id); if (o) finalizeOS(o); },
  osxReportGet: d => { const o = byId("sos", d.id); if (o) reportBlob(o).then(({ blob, name }) => saveFile(name, blob)).catch(e => toast(e.message || String(e))); },
  osxWhats: d => { const o = byId("sos", d.id); if (o) sendWhats(o); },
  osxHist: d => showHistory(d.id, d.atv),
  osxNewOS: () => newOSModal()
});
Object.assign(C, {
  osxF: el => { UI.oq = { ...(UI.oq || {}), [el.dataset.k]: el.value }; render(); },
  osxOsResp: el => { UI.osResp = el.value; render(); },
  osxCatF: el => { UI.catF = { ...(UI.catF || {}), [el.dataset.k]: el.value, ...(el.dataset.k === "cat" ? { sub: "" } : {}) }; render(); },
  osxCatPick: el => { const s2 = UI.catSel || (UI.catSel = new Set()); el.checked ? s2.add(el.dataset.id) : s2.delete(el.dataset.id); UI.catB = { cat: document.getElementById("osxBCat")?.value, sub: document.getElementById("osxBSub")?.value, ctl: document.getElementById("osxBCtl")?.value }; render(); },
  osxCatAll: el => { UI.catSel = new Set(el.checked ? unclassified().map(i => i.id) : []); UI.catB = { cat: document.getElementById("osxBCat")?.value, sub: document.getElementById("osxBSub")?.value, ctl: document.getElementById("osxBCtl")?.value }; render(); },
  osxItemCat: el => { if (!UI.drawer) return; const k = el.dataset.k, v = el.value; mut("items", UI.drawer.id, n => { n[k] = v; if (k === "catId") n.subcatId = ""; }, k === "controle" ? `Controle: ${label(CONTROLE, v) || "não definido"}` : `Classificação: ${catPath({ catId: k === "catId" ? v : byId("items", UI.drawer.id)?.catId, subcatId: k === "subcatId" ? v : "" }) || "sem categoria"}`); },
  osxRelMunck: el => { if (!isEd()) return; mut("sos", el.dataset.id, n => { n.relMunck = el.checked; }, el.checked ? "Dados do Munck aprovados para o relatório do cliente" : "Dados do Munck retirados do relatório do cliente"); },
  osxMunck: el => { const a = byId("osAtv", el.dataset.id); if (!a || !canEditAtv(a)) return; const k = el.dataset.k, v = el.type === "number" ? (el.value === "" ? "" : num(el.value)) : el.value; putAtv(a.id, n => { n.munck = { ...(n.munck || {}), [k]: v }; if (n.situacao === "afazer") n.situacao = "execucao"; }); const c = munckCalc({ ...(a.munck || {}), [k]: v }); if (c.erros.length) toast(c.erros[0]); },
  osxDocRep: el => { const d = byId("docs", el.dataset.id); if (d) Store.put("docs", { ...clean(d), noRelatorio: el.checked }); },
  osxResp: el => { const a = byId("osAtv", el.dataset.id); if (a && el.value) putAtv(a.id, n => { n.responsavel = lc(el.value); n.responsavelNome = nameOf(el.value); }, `Responsável alterado para ${nameOf(el.value)}.`); },
  osxAtvF: el => { const a = byId("osAtv", el.dataset.id); if (a) putAtv(a.id, n => { n[el.dataset.k] = el.value; }); },
  osxRev: el => { const a = byId("osAtv", el.dataset.id); if (a) putAtv(a.id, n => { n.revisao = { ...(n.revisao || {}), [el.dataset.k]: el.type === "checkbox" ? el.checked : el.value, por: me(), em: nowISO() }; }); },
  osxInterna: el => mut("sos", el.dataset.id, n => { n.interna = el.checked; if (el.checked) n.partnerId = n.partnerId || ""; }),
  osxShare: el => { if (!W.isAdmin()) return; mut("sos", el.dataset.id, n => { n.compartilhamento = { autorizado: el.checked, por: me(), em: nowISO() }; }, el.checked ? "Compartilhamento com o cliente autorizado" : "Compartilhamento com o cliente revogado"); }
});
document.addEventListener("change", e => { if (e.target?.id === "osxBCat") { UI.catB = { cat: e.target.value, sub: "", ctl: document.getElementById("osxBCtl")?.value }; render(); } });
document.addEventListener("input", e => { if (e.target?.id === "osxQ") { clearTimeout(W._oqT); const v = e.target.value; W._oqT = setTimeout(() => { UI.oq = { ...(UI.oq || {}), q: v }; render(); const i = document.getElementById("osxQ"); if (i) { i.focus(); i.setSelectionRange(v.length, v.length); } }, 250); } });

function newOSModal() {
  if (!isEd()) return toast("Somente a gestão abre O.S.");
  const clients = live(S.partners).filter(p => p.tipo !== "fornecedor").sort((a, b) => (a.razao || "").localeCompare(b.razao || "", "pt-BR")).map(p => [p.id, p.fantasia || p.razao]);
  formModal("novaos", { title: "Nova ordem de serviço", ok: "Abrir O.S.",
    body: `<div class="grid2">${fSel("modalidade", "Tipo de atendimento", MODAL, "campo")}${fSel("tipo", "Natureza do serviço", OS_TYPES, "corretiva")}</div>
      <label class="f">Cliente<select class="in" name="partnerId">${opts(clients, "", "Sem cliente (O.S. interna de galpão)")}</select></label>
      <div class="grid2">${fIn("local", "Local de atendimento", "")}${fIn("prazo", "Prazo", "", "date")}</div>
      <div class="grid2">${fIn("contato", "Contato no local", "")}${fIn("contatoTelefone", "Telefone / WhatsApp", "", "tel")}</div>
      ${respInput("responsavel", "", "Responsável pela O.S.")}
      ${fTa("escopo", "Serviços previstos", "", 3)}
      <div class="muted">Sem responsável, a O.S. fica como <b>rascunho</b> e só vai para os colaboradores depois de "Liberar para execução". Para O.S. interna (sem cliente), escolha Galpão e informe o equipamento, setor ou projeto na tela da O.S.</div>`,
    onSubmit: f => {
      if (!f.partnerId && f.modalidade !== "galpao") { toast("Escolha o cliente. Sem cliente, só O.S. interna de galpão."); return false; }
      const R = parseResp(f.responsavel); if (R.error) { toast(R.error); return false; }
      const o = { id: uid(), numero: nextNumber("os"), partnerId: f.partnerId, responsavel: R.email, responsavelNome: R.name || "", rascunho: !R.email, liberadaEm: R.email ? nowISO() : "", interna: !f.partnerId, modalidade: f.modalidade, tipo: f.tipo, status: "aberta", abertura: todayISO(), programada: "", prazo: f.prazo, local: f.local.trim(), contato: f.contato.trim(), contatoTelefone: f.contatoTelefone.trim(), escopo: f.escopo.trim(), problema: f.escopo.trim(), tecnico: "", checklist: [], materiais: [], horas: [], despesas: [], createdAt: nowISO(), history: [{ at: nowISO(), text: "OS aberta" + (R.email ? " e liberada para " + R.name : " como rascunho (sem responsável)") }] };
      Store.put("sos", o); dropDraft("novaos"); toast(R.email ? `${o.numero} aberta e liberada. Agora adicione as atividades.` : `${o.numero} salva como rascunho. Defina o responsável para liberar.`); setTimeout(() => setView("os-det", o.id), 30);
    } });
}

/* ================= Categorias de itens (estoque e catálogo) ================= */
const CAT_SEED = [
  ["Elétrica e automação", ["Cabos", "Bornes", "Proteção", "Comando", "Sensores", "Fontes", "CLPs e IHMs"]],
  ["Pesagem e instrumentação", ["Células de carga", "Indicadores", "Caixas de junção", "Acessórios"]],
  ["Pneumática", ["Válvulas", "Cilindros", "Conexões", "Preparação de ar"]],
  ["Hidráulica", ["Bombas", "Válvulas", "Mangueiras", "Conexões", "Vedações"]],
  ["Mecânica e transmissão", ["Rolamentos", "Mancais", "Correias", "Roletes", "Redutores e motorredutores"]],
  ["Aço e fabricação", ["Chapas", "Tubos", "Perfis", "Barras"]],
  ["Fixação e montagem", ["Parafusos", "Porcas", "Arruelas", "Chumbadores", "Cabos de aço", "Grampos"]],
  ["Consumíveis", ["Soldagem", "Abrasivos", "Lubrificação", "Pintura", "Limpeza", "Vedação"]],
  ["Ferramentas e equipamentos", ["Ferramentas manuais", "Ferramentas elétricas", "Instrumentos retornáveis"]],
  ["Segurança e EPI", ["EPI", "Sinalização"]]
];
const slugify = t => String(t).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const canCats = () => W.level("catalogo") >= 2;
const catPath = i => i?.catId ? catName(i.catId) + (i.subcatId ? " › " + catName(i.subcatId) : "") : "";
const unclassified = () => live(S.items).filter(i => !i.catId && i.tipo !== "servico" && i.tipo !== "equipamento");
function catFilterBar(scope) {
  const F = (UI.catF = UI.catF || { cat: "", sub: "" });
  return `<div class="osx-filters osx-catbar" data-scope="${scope}"><select class="in" data-c="osxCatF" data-k="cat" aria-label="Categoria">${opts([...catsTop(true).map(c => [c.id, c.nome + (c.ativo === false ? " (inativa)" : "")]), ["__sem", "Itens a classificar"]], F.cat, "Todas as categorias")}</select>
   ${F.cat && F.cat !== "__sem" ? `<select class="in" data-c="osxCatF" data-k="sub" aria-label="Subcategoria">${opts(subsOf(F.cat, true).map(c => [c.id, c.nome]), F.sub, "Todas as subcategorias")}</select>` : ""}
   ${catsAll().length ? "" : `<span class="muted">Sem categorias cadastradas.${canCats() ? ` <button type="button" class="link-btn" data-a="nav" data-v="categorias">Criar categorias</button>` : ""}</span>`}</div>`;
}
const catFilterOn = () => !!(UI.catF && (UI.catF.cat || UI.catF.sub));
const itemInCat = i => !catFilterOn() || itemMatches(i, UI.catF.cat, UI.catF.sub);
function withItems(pred, fn) { const keep = S.items; try { S.items = keep.filter(i => i.deletedAt || pred(i)); return fn(); } finally { S.items = keep; } }

function vCats() {
  if (W.level("catalogo") < 1 && W.level("estoque") < 1) return emptyBox("Sem permissão para ver as categorias de itens.");
  const tab = UI.catTab || "arvore", ed = canCats(), tops = catsTop(true), pend = unclassified();
  const head = `<div class="ph"><div><h1>Categorias de itens</h1><div class="sub">Classificação usada no cadastro de itens, no estoque, nos relatórios e na escolha de materiais da O.S. A categoria é separada do tipo de controle (peça aplicada, insumo consumível ou ferramenta retornável).</div></div><span class="sp"></span>${ed ? `<button class="btn" data-a="osxCatSeed">Criar classificação sugerida</button><button class="btn primary" data-a="osxCatNew">${ic("plus")}Nova categoria</button>` : ""}</div>
  <div class="tabs">${[["arvore", "Categorias"], ["classificar", `Itens a classificar (${pend.length})`], ["relatorio", "Relatório por categoria"]].map(([k, l]) => `<button class="${tab === k ? "on" : ""}" data-a="osxCatTab" data-v="${k}">${l}</button>`).join("")}</div>`;
  if (tab === "classificar") {
    if (!pend.length) return head + emptyBox("Todos os itens estão classificados.");
    const sel = UI.catSel || (UI.catSel = new Set());
    return head + `<div class="muted" style="margin-bottom:8px">Marque os itens, escolha a categoria, a subcategoria e o tipo de controle e confirme. Nada é alterado antes da confirmação.</div>
    ${ed ? `<div class="osx-filters"><select class="in" id="osxBCat" aria-label="Categoria">${opts(catsTop().map(c => [c.id, c.nome]), UI.catB?.cat || "", "Categoria…")}</select><select class="in" id="osxBSub" aria-label="Subcategoria">${opts(UI.catB?.cat ? subsOf(UI.catB.cat).map(c => [c.id, c.nome]) : [], UI.catB?.sub || "", "Subcategoria…")}</select><select class="in" id="osxBCtl" aria-label="Controle">${opts(CONTROLE, UI.catB?.ctl || "", "Controle: manter")}</select><button class="btn primary" data-a="osxCatApply">Classificar selecionados (${sel.size})</button></div>` : ""}
    <div class="tbwrap"><table class="tb"><thead><tr>${ed ? `<th><input type="checkbox" data-c="osxCatAll" aria-label="Marcar todos" ${sel.size === pend.length ? "checked" : ""}></th>` : ""}<th>Código</th><th>Nome</th><th>Tipo</th><th>Un.</th><th>Estoque</th><th>Sugestão</th></tr></thead><tbody>
    ${pend.sort((a, b) => (a.codigo || "").localeCompare(b.codigo || "")).map(i => { const sg = suggestCat(i); return `<tr>${ed ? `<td><input type="checkbox" data-c="osxCatPick" data-id="${esc(i.id)}" ${sel.has(i.id) ? "checked" : ""} aria-label="Selecionar ${esc(i.nome)}"></td>` : ""}<td>${esc(i.codigo || "")}</td><td>${esc(i.nome)}</td><td>${esc(label(ITEM_TYPES, i.tipo))}</td><td>${esc(i.unidade || "")}</td><td>${i.controlaEstoque ? fmtQ(stockOf(i.id).fis) : "—"}</td><td>${sg ? `<span class="muted">${esc(catName(sg.cat))}${sg.sub ? " › " + esc(catName(sg.sub)) : ""}</span>` : ""}</td></tr>`; }).join("")}
    </tbody></table></div>`;
  }
  if (tab === "relatorio") {
    const since = addDays(todayISO(), -90), rows = [...catsTop(true).map(c => ({ c, its: live(S.items).filter(i => i.catId === c.id) })), { c: { id: "__sem", nome: "Sem categoria" }, its: live(S.items).filter(i => !i.catId) }];
    const cons = {}; S.moves.filter(m => m.origem?.tipo === "os" && m.data >= since && !m.estornoDe && !isReversed(m.id)).forEach(m => (m.linhas || []).forEach(l => { const q = (m.tipo === "saida" ? 1 : m.tipo === "devolucao" ? -1 : 0) * num(l.qtd); cons[l.itemId] = (cons[l.itemId] || 0) + q * num(l.custoUnit); }));
    return head + `<div class="tbwrap"><table class="tb"><thead><tr><th>Categoria</th><th class="num">Itens</th><th class="num">Com estoque</th><th class="num">Valor em estoque</th><th class="num">Abaixo do mínimo</th><th class="num">Consumo em O.S. (90 dias)</th></tr></thead><tbody>
    ${rows.filter(r => r.its.length || r.c.id !== "__sem").map(({ c, its }) => { const st = its.filter(i => i.controlaEstoque), val = st.reduce((t, i) => { const s2 = stockOf(i.id); return t + s2.fis * s2.cm; }, 0), low = st.filter(i => num(i.estMin) && stockOf(i.id).fis < num(i.estMin)).length, co = its.reduce((t, i) => t + (cons[i.id] || 0), 0);
      return `<tr><td><b>${esc(c.nome)}</b>${c.ativo === false ? ` <span class="chip">inativa</span>` : ""}</td><td class="num">${its.length}</td><td class="num">${st.length}</td><td class="num">${W.level("estoque") >= 1 ? brl(val) : "—"}</td><td class="num ${low ? "neg" : ""}">${low}</td><td class="num">${W.level("estoque") >= 1 ? brl(co) : "—"}</td></tr>`; }).join("")}
    </tbody></table></div><div class="muted">Valores pelo custo médio do estoque; consumo = saídas − devoluções lançadas com origem em O.S.</div>`;
  }
  if (!tops.length) return head + emptyBox(ed ? "Nenhuma categoria. Use \"Criar classificação sugerida\" para cadastrar as 10 categorias padrão (elétrica, pesagem, pneumática, hidráulica, mecânica, aço, fixação, consumíveis, ferramentas e EPI) e ajuste depois." : "Nenhuma categoria cadastrada.");
  const cnt = id => live(S.items).filter(i => i.catId === id || i.subcatId === id).length;
  return head + `<div class="osx-cats">${tops.map(c => `<section class="sec ${c.ativo === false ? "osx-off" : ""}"><h2>${esc(c.nome)}<small class="muted"> · ${cnt(c.id)} item(ns)</small>${c.ativo === false ? ` <span class="chip">inativa</span>` : ""}<span class="sp"></span>${ed ? `<button class="btn sm ghost" data-a="osxCatEdit" data-id="${esc(c.id)}">Renomear</button><button class="btn sm ghost" data-a="osxCatToggle" data-id="${esc(c.id)}">${c.ativo === false ? "Reativar" : "Inativar"}</button><button class="btn sm" data-a="osxCatNew" data-id="${esc(c.id)}">${ic("plus")}Subcategoria</button>` : ""}</h2>
    <div class="osx-subs">${subsOf(c.id, true).map(s2 => `<span class="osx-sub ${s2.ativo === false ? "osx-off" : ""}">${esc(s2.nome)} <small class="muted">${cnt(s2.id)}</small>${ed ? `<button type="button" class="link-btn" data-a="osxCatEdit" data-id="${esc(s2.id)}" aria-label="Renomear ${esc(s2.nome)}">✎</button><button type="button" class="link-btn" data-a="osxCatToggle" data-id="${esc(s2.id)}">${s2.ativo === false ? "reativar" : "inativar"}</button>` : ""}</span>`).join("") || `<span class="muted">Sem subcategorias.</span>`}</div></section>`).join("")}</div>
  <div class="muted">Categorias não são excluídas: inativadas, deixam de aparecer para novas classificações, mas continuam nos itens e relatórios antigos. As alterações ficam no histórico (auditoria do servidor).</div>`;
}
// sugestão por palavra-chave no nome do item (só sugestão; a classificação é feita pelo usuário)
function suggestCat(i) {
  const t = slugify(`${i.nome} ${i.descricao || ""}`), K = [["cabo", "Elétrica e automação", "Cabos"], ["borne", "Elétrica e automação", "Bornes"], ["disjuntor", "Elétrica e automação", "Proteção"], ["contator", "Elétrica e automação", "Comando"], ["rele", "Elétrica e automação", "Comando"], ["sensor", "Elétrica e automação", "Sensores"], ["fonte", "Elétrica e automação", "Fontes"], ["clp", "Elétrica e automação", "CLPs e IHMs"], ["ihm", "Elétrica e automação", "CLPs e IHMs"], ["celula", "Pesagem e instrumentação", "Células de carga"], ["indicador", "Pesagem e instrumentação", "Indicadores"], ["juncao", "Pesagem e instrumentação", "Caixas de junção"], ["cilindro", "Pneumática", "Cilindros"], ["mangueira", "Hidráulica", "Mangueiras"], ["bomba", "Hidráulica", "Bombas"], ["rolamento", "Mecânica e transmissão", "Rolamentos"], ["mancal", "Mecânica e transmissão", "Mancais"], ["correia", "Mecânica e transmissão", "Correias"], ["rolete", "Mecânica e transmissão", "Roletes"], ["redutor", "Mecânica e transmissão", "Redutores e motorredutores"], ["chapa", "Aço e fabricação", "Chapas"], ["tubo", "Aço e fabricação", "Tubos"], ["perfil", "Aço e fabricação", "Perfis"], ["barra", "Aço e fabricação", "Barras"], ["parafuso", "Fixação e montagem", "Parafusos"], ["porca", "Fixação e montagem", "Porcas"], ["arruela", "Fixação e montagem", "Arruelas"], ["chumbador", "Fixação e montagem", "Chumbadores"], ["eletrodo", "Consumíveis", "Soldagem"], ["solda", "Consumíveis", "Soldagem"], ["disco", "Consumíveis", "Abrasivos"], ["graxa", "Consumíveis", "Lubrificação"], ["oleo", "Consumíveis", "Lubrificação"], ["tinta", "Consumíveis", "Pintura"], ["luva", "Segurança e EPI", "EPI"], ["capacete", "Segurança e EPI", "EPI"], ["oculos", "Segurança e EPI", "EPI"]];
  for (const [k, c, s2] of K) if (t.includes(k)) { const cid = "cat-" + slugify(c), sid = cid + "--" + slugify(s2); if (byId("itemCats", cid)) return { cat: cid, sub: byId("itemCats", sid) ? sid : "" }; }
  return null;
}
function catModal(id, paiId) {
  const c = id && byId("itemCats", id);
  modal({ title: c ? "Renomear" : paiId ? `Nova subcategoria em ${esc(catName(paiId))}` : "Nova categoria", ok: "Salvar", body: fIn("nome", "Nome", c?.nome || ""),
    onSubmit: f => { const nome = f.nome.trim(); if (!nome) { toast("Informe o nome."); return false; }
      const pai = c ? c.paiId || "" : paiId || "", dup = catsAll().find(x => x.id !== id && (x.paiId || "") === pai && lc(x.nome) === lc(nome)); if (dup) { toast("Já existe com este nome."); return false; }
      if (c) mut("itemCats", c.id, n => { n.nome = nome; }, `Renomeada de "${c.nome}" para "${nome}"`);
      else { const nid = pai ? pai + "--" + slugify(nome) : "cat-" + slugify(nome); if (byId("itemCats", nid)) { toast("Já existe com este nome."); return false; } Store.put("itemCats", { id: nid, nome, paiId: pai, ativo: true, ordem: pai ? 0 : catsTop(true).length + 1, createdAt: nowISO(), criadoPor: me(), history: [{ at: nowISO(), text: "Criada" }] }); }
      toast("Salvo."); } });
}

/* ---------------- integração com o app ---------------- */
HASH.atividades = "atividades"; DETAIL.atv = "atv-"; HASH.categorias = "categorias";
const insertAt = (h, marker, html, after) => { const i = h.indexOf(marker); return i < 0 ? h : after ? h.slice(0, i + marker.length) + html + h.slice(i + marker.length) : h.slice(0, i) + html + h.slice(i); };
const _viewHTML = viewHTML;
viewHTML = function () {
  if (UI.view === "painel" && isColab()) return vMeuPainel();
  if (UI.view === "painel" && !W.isAdmin()) return limitDash(_viewHTML());
  if (UI.view === "pedidos") return vPedidos();
  if (UI.view === "almoxarifado") return vAlmox();
  if (UI.view === "pedido") return vPedido();
  if (UI.view === "atividades") return vQuadro();
  if (UI.view === "atv") { const a0 = byId("osAtv", UI.id); if (a0 && (S.reqs || []).some(r => r.atvId === a0.id)) setTimeout(() => syncReqMats(byId("osAtv", a0.id)), 60); return vAtv(); }
  if (UI.view === "categorias") return vCats();
  if (UI.view === "cobranca") return vCobranca();
  if (UI.view === "calendario") return vCalendario();
  if (UI.view === "solicitacoes") return vSolicitacoes();
  if (UI.view === "caixa") return vCaixa();
  if (UI.view === "solic") return vSolic();
  let h;
  if (UI.view === "os" && isMgr()) {
    // lista de O.S.: filtro por responsável, responsável abaixo do número e aviso das O.S. sem responsável
    const R = UI.osResp || "", keep = S.sos;
    try { if (R) S.sos = keep.filter(o => o.deletedAt || (R === "__sem" ? !osResp(o) : R === "__rasc" ? o.rascunho : osResp(o) === R)); h = _viewHTML(); } finally { S.sos = keep; }
    const people = [...new Set(live(S.sos).map(osResp).filter(Boolean))].map(e => [e, nameOf(e)]).sort((a, b) => a[1].localeCompare(b[1], "pt-BR"));
    h = insertAt(h, `<select class="in" data-c="osFilter"`, `<select class="in" data-c="osxOsResp" style="width:auto" aria-label="Responsável pela O.S.">${opts([["__sem", "Sem responsável"], ["__rasc", "Rascunhos"], ...people], R, "Todos os responsáveis")}</select>`);
    live(S.sos).forEach(o => { const a = `data-a="openOS" data-id="${o.id}" style="color:var(--ink);font-weight:500">${esc(o.numero)}</a>`; h = h.replace(a, a + `<div class="muted" style="font-size:12px">${osResp(o) ? esc(nameOf(o.responsavel)) : `<span class="osx-warn">sem responsável</span>`}${o.rascunho ? " · rascunho" : ""}</div>`); });
    const sem = live(S.sos).filter(osNeedsResp).length;
    if (sem) h = insertAt(h, `<div class="toolbar">`, `<div class="banner osx-warnbox">${sem} O.S. em aberto sem responsável. <button type="button" class="btn sm" data-a="osxOsRespF" data-v="__sem">Mostrar</button></div>`);
    h = h.replace(`<button class="btn primary" data-a="newOS">`, `<button class="btn" data-a="nav" data-v="atividades">Quadro de atividades</button><button class="btn primary" data-a="newOS">`);
    return h;
  }
  if (UI.view === "catalogo" && catFilterOn()) h = withItems(itemInCat, () => _viewHTML());
  else if (UI.view === "estoque" && catFilterOn()) { const keepM = S.moves; try { h = withItems(itemInCat, () => { if ((UI.stockTab || "saldos") === "movimentos") { const ids = new Set(live(S.items).filter(itemInCat).map(i => i.id)); S.moves = keepM.filter(m => (m.linhas || []).some(l => ids.has(l.itemId))); } return _viewHTML(); }); } finally { S.moves = keepM; } }
  else h = _viewHTML();
  if (UI.view === "catalogo" || UI.view === "estoque") { const bar = catFilterBar(UI.view); h = UI.view === "estoque" ? insertAt(h, `<div class="tabs">`, bar) : insertAt(h, `<div class="tbwrap">`, bar) === h ? insertAt(h, `<div class="panel empty">`, bar) : insertAt(h, `<div class="tbwrap">`, bar); }
  if (UI.view === "catalogo" && W.level("catalogo") >= 2) h = insertAt(h, `<button class="btn primary" data-a="newItem">`, `<button class="btn" data-a="osxImport">Importar planilha</button>`);
  if (UI.view === "catalogo") live(S.items).forEach(i => { if (!i.catId) return; const a = `data-a="openItem" data-id="${i.id}" style="color:var(--ink);font-weight:500">${esc(i.nome)}</a>`; h = h.replace(a, a + `<div class="muted" style="font-size:12px">${esc(catPath(i))}</div>`); });
  if (UI.view === "venda" && isMgr()) { const sv = byId("sales", UI.id); if (sv && sv.tipoOrigem !== "fabricacao") {
    if (isEd() && sv.status !== "cancelada") h = insertAt(h, `<button class="btn sm" data-a="financeFromSale"`, `<button class="btn sm primary" data-a="osxSaleOS" data-id="${esc(sv.id)}">Gerar O.S.</button>`);
    h = insertAt(h, `<section class="sec"><h2>Plano de parcelas`, saleOSSection(sv)); } }
  if (UI.view === "os-det") { const o = byId("sos", UI.id); if (o) {
    if (o.saleId) h = insertAt(h, `<span class="chip" style="max-width:none">`, byId("sales", o.saleId) ? `<a href="#" class="chip" data-a="openSale" data-id="${esc(o.saleId)}">Venda ${esc(o.saleNumero || "")}${o.faturamento === "os" ? "" : " · faturada pela venda"}</a>` : `<span class="chip">Venda ${esc(o.saleNumero || "")}${o.faturamento === "os" ? "" : " · faturada pela venda"}</span>`);
    h = insertAt(h, `<span class="chip" style="max-width:none">`, `<span class="chip osx-respchip ${osResp(o) ? "" : "osx-warn"}" style="max-width:none">👤 ${osResp(o) ? esc(nameOf(o.responsavel)) : "Sem responsável"}${o.rascunho ? " · rascunho" : ""}</span>`);
    if (isMgr()) { const i = h.indexOf("<fieldset"); const sec = osSection(o); h = i >= 0 ? h.slice(0, i) + sec + h.slice(i) : h + sec; }
    h = h.replace(/<label class="f s4">Fotos antes e depois \(links, um por linha\)<textarea[^>]*id="os_fotos"[\s\S]*?<\/textarea><\/label>/, () => osPhotoBlock(o)); } }
  return h;
};
// cadastro do item: categoria, subcategoria e tipo de controle
if (typeof itemDrawer === "function") { const _id = itemDrawer; itemDrawer = function (i) { const h = _id(i), ed = W.level("catalogo") >= 2 ? "" : "disabled";
  const blk = `<div class="grid2 osx-itemcat"><label class="f">Categoria<select class="in" data-c="osxItemCat" data-k="catId" ${ed}>${opts(catsTop().concat(i.catId && byId("itemCats", i.catId)?.ativo === false ? [byId("itemCats", i.catId)] : []).map(c => [c.id, c.nome]), i.catId || "", "A classificar")}</select></label>
    <label class="f">Subcategoria<select class="in" data-c="osxItemCat" data-k="subcatId" ${ed} ${i.catId ? "" : "disabled"}>${opts(i.catId ? subsOf(i.catId).map(c => [c.id, c.nome]) : [], i.subcatId || "", "—")}</select></label>
    <label class="f">Tipo de controle no estoque<select class="in" data-c="osxItemCat" data-k="controle" ${ed}>${opts(CONTROLE, i.controle || "", "Não definido")}</select></label></div>`;
  return insertAt(h, `<label class="f">Descrição<textarea`, blk); }; }
// "Nova OS" sem equipamento abre o formulário completo (campo, galpão, Munck e O.S. interna)
const _newOS = A.newOS; A.newOS = (d, ...r) => d && d.asset ? _newOS(d, ...r) : newOSModal();
// Faturar a O.S. exige o título a receber no Financeiro: sem recebível, a O.S. não fica "faturada"
const osRecebiveis = o => live(S.finance).filter(x => x.reference === `os:${o.id}` && x.type === "entrada" && finStatus(x) !== "cancelado");
A.osInvoice = d => {
  const o = byId("sos", d.id); if (!o) return;
  if (o.tipo === "garantia") return toast("OS de garantia não é faturada.");
  if (o.saleId && o.faturamento !== "os") {
    const sv = byId("sales", o.saleId), rec = live(S.finance).filter(x => x.reference === `sale:${o.saleId}` && x.type === "entrada" && finStatus(x) !== "cancelado"), tot = r2(rec.reduce((t, x) => t + num(x.amount), 0));
    if (!rec.length) return toast(`Esta O.S. é faturada pela venda ${o.saleNumero || ""}, que ainda não tem recebível no Financeiro. Registre o recebível na venda antes.`);
    return confirmBox(`A ${esc(o.numero)} é faturada pela venda <b>${esc(o.saleNumero || sv?.numero || "")}</b>, que já tem ${rec.length} título(s) a receber (${brl(tot)}). Marcar a O.S. como faturada, sem gerar outro recebível?`, () => { mut("sos", o.id, x => { x.status = "faturada"; x.faturadoEm = todayISO(); x.faturadoPor = me(); }, `Faturada pela venda ${o.saleNumero || ""} (recebíveis da venda: ${brl(tot)})`); toast(`${o.numero} faturada pela venda.`); }, "Faturar");
  }
  const total = r2(num(o.valorCobrado)); if (!(total > 0)) return toast("Informe o valor a faturar.");
  const ja = r2(osRecebiveis(o).reduce((t, x) => t + num(x.amount), 0)), falta = r2(total - ja);
  const marcar = n => mut("sos", o.id, x => { x.status = "faturada"; x.faturadoEm = todayISO(); x.faturadoPor = me(); }, `Faturada por ${brl(total)}${n ? `; ${n} título(s) a receber gerado(s)` : `; recebível já registrado (${brl(ja)})`}`);
  if (falta <= 0.009) return confirmBox(`Faturar ${esc(o.numero)} por ${brl(total)}? O título a receber já está no Financeiro (${brl(ja)}).`, () => { marcar(0); toast(`${o.numero} faturada.`); }, "Faturar");
  if (W.level("financeiro") < 2) return toast(`Para faturar, o título a receber de ${brl(falta)} precisa ser lançado no Financeiro. Peça a quem tem o módulo Financeiro em "editar".`);
  const venc0 = addDays(todayISO(), 30);
  modal({ title: `Faturar ${esc(o.numero)}`, ok: "Gerar título(s) e faturar",
    body: `<div class="muted">Valor a faturar ${brl(total)}${ja ? `; já lançado no Financeiro ${brl(ja)}` : ""}. Serão gerados os títulos a receber de <b>${brl(falta)}</b>, ligados a esta O.S.</div>
      <div class="osx-g2">${fIn("parcelas", "Parcelas", "1", "number", 'min="1" max="24" step="1" inputmode="numeric"')}${fIn("venc", "1º vencimento", venc0, "date")}</div>
      <div class="osx-g2">${fIn("intervalo", "Dias entre parcelas", "30", "number", 'min="1" step="1" inputmode="numeric"')}${fSel("method", "Forma de pagamento", FIN_METHODS, "Boleto")}</div>
      <div class="osx-g2">${fIn("document", "Nº documento / NF", "")}${typeof costCenterField === "function" ? costCenterField("costCenter", "Centro de custo", "Manutenção") : fIn("costCenter", "Centro de custo", "Manutenção")}</div>
      <div id="osxParc" class="muted"></div>`,
    onSubmit: f => {
      const n = Math.max(1, Math.min(24, Math.round(num(f.parcelas) || 1))), dias = Math.max(1, Math.round(num(f.intervalo) || 30));
      if (!f.venc) { toast("Informe o 1º vencimento."); return false; }
      const base = Math.floor(falta / n * 100) / 100, cli = partnerName(o.partnerId) || clientName(o), T = nowISO();
      for (let i = 0; i < n; i++) {
        const amount = i === n - 1 ? r2(falta - base * (n - 1)) : base;
        Store.put("finance", { id: uid(), type: "entrada", status: "pendente", description: `Recebível da OS ${o.numero}${n > 1 ? ` (parcela ${i + 1}/${n})` : ""}`, counterparty: cli, category: "Receita", costCenter: String(f.costCenter || "").trim(), amount, dueDate: addDays(f.venc, i * dias), paidAmount: 0, paidDate: "", method: f.method, document: String(f.document || "").trim(), reference: `os:${o.id}`, notes: `Gerado ao faturar a ${o.numero}`, kind: "lancamento", createdAt: T });
      }
      marcar(n); toast(`${o.numero} faturada: ${n} título(s) a receber de ${brl(falta)} no Financeiro.`);
    } });
  const form = document.getElementById("mform"); if (!form) return;
  const prev = () => { const n = Math.max(1, Math.min(24, Math.round(num(form.elements.parcelas.value) || 1))), dias = Math.max(1, Math.round(num(form.elements.intervalo.value) || 30)), base = Math.floor(falta / n * 100) / 100, v = form.elements.venc.value;
    document.getElementById("osxParc").innerHTML = v ? Array.from({ length: n }, (_, i) => `${i + 1}ª: ${brl(i === n - 1 ? r2(falta - base * (n - 1)) : base)} em ${fmt(addDays(v, i * dias))}`).join("<br>") : ""; };
  form.addEventListener("input", prev); prev();
};
/* ---------------- venda → O.S. ----------------
   A O.S. nasce da venda com cliente, escopo (itens vendidos), ativo, prazo e responsável.
   Faturamento: "pela venda" (padrão; os recebíveis são os da venda, a O.S. não gera outro título)
   ou "pela O.S." (valor próprio, faturado na O.S.). Assim a mesma receita não é lançada duas vezes. */
const SALE_TO_OS_TYPE = { prev: "preventiva", corr: "corretiva", pred: "preditiva", inst: "instalacao", assist: "corretiva", serv: "corretiva" };
const osOfSale = sid => live(S.sos).filter(o => o.saleId === sid);
function saleOSModal(sv) {
  if (!isEd()) return toast("Somente quem tem Ordens de serviço em \"editar\" gera O.S.");
  const ja = osOfSale(sv.id), partner = byId("partners", sv.partnerId), c0 = (partner?.contatos || []).find(c => c.telefone) || (partner?.contatos || [])[0] || {};
  const escopo = (sv.itens || []).map(i => `${num(i.qtd) && num(i.qtd) !== 1 ? fmtQ(i.qtd) + " " + (i.unidade || "") + " · " : ""}${i.descricao || ""}`.trim()).filter(Boolean).join("\n");
  const tipos = OS_TYPES.map(([k]) => k), tipo = tipos.includes(SALE_TO_OS_TYPE[sv.tipoVenda]) ? SALE_TO_OS_TYPE[sv.tipoVenda] : "corretiva";
  refreshAssignees().then(() => formModal("saleos:" + sv.id, { title: `Gerar O.S. da venda ${esc(sv.numero)}`, ok: "Gerar O.S.", restore: false,
    body: `${ja.length ? `<div class="banner">Esta venda já tem ${ja.length} O.S.: ${ja.map(o => esc(o.numero)).join(", ")}. Gere outra só se for uma nova visita ou etapa.</div>` : ""}
      <div class="osx-g2">${fSel("modalidade", "Tipo de atendimento", MODAL, "campo")}${fSel("tipo", "Natureza do serviço", OS_TYPES, tipo)}</div>
      <div class="osx-g2">${fIn("local", "Local de atendimento", partner?.cidade || "")}${fIn("prazo", "Prazo", sv.prazoEntrega || "", "date")}</div>
      <div class="osx-g2">${fIn("contato", "Contato no local", c0.nome || "")}${fIn("contatoTelefone", "Telefone / WhatsApp", c0.telefone || "", "tel")}</div>
      ${respInput("responsavel", "", "Responsável pela O.S.")}
      ${fTa("escopo", "Serviços previstos (dos itens vendidos)", escopo, 4)}
      <label class="f">Faturamento<select class="in" name="faturamento" id="osxFatSel">${opts([["venda", `Pela venda ${sv.numero} (não gera outro recebível)`], ["os", "Pela O.S. (valor próprio)"]], "venda")}</select></label>
      <div id="osxFatVal" hidden>${fIn("valorCobrado", "Valor a faturar na O.S. (R$)", "", "number", 'min="0" step="0.01" inputmode="decimal"')}</div>
      <div class="muted">Sem responsável, a O.S. fica como rascunho até ser liberada.</div>`,
    onSubmit: f => {
      const R = parseResp(f.responsavel); if (R.error) { toast(R.error); return false; }
      const porOS = f.faturamento === "os"; if (porOS && !(num(f.valorCobrado) > 0)) { toast("Informe o valor a faturar na O.S. ou escolha faturar pela venda."); return false; }
      const T = nowISO(), o = { id: uid(), numero: nextNumber("os"), partnerId: sv.partnerId, interna: false, modalidade: f.modalidade, tipo: f.tipo, status: "aberta", abertura: todayISO(), programada: "", prazo: f.prazo, local: f.local.trim(), contato: f.contato.trim(), contatoTelefone: f.contatoTelefone.trim(), escopo: f.escopo.trim(), problema: f.escopo.trim(), tecnico: "", assetId: sv.assetId || "",
        responsavel: R.email || "", responsavelNome: R.name || "", rascunho: !R.email, liberadaEm: R.email ? T : "",
        saleId: sv.id, saleNumero: sv.numero, quoteId: sv.quoteId || "", faturamento: porOS ? "os" : "venda", valorCobrado: porOS ? r2(num(f.valorCobrado)) : 0,
        checklist: [], materiais: [], horas: [], despesas: [], createdAt: T, history: [{ at: T, text: `OS gerada a partir da venda ${sv.numero}${porOS ? "; faturamento pela O.S." : "; faturamento pela venda"}${R.email ? "; liberada para " + R.name : "; rascunho (sem responsável)"}` }] };
      Store.put("sos", o); dropDraft("saleos:" + sv.id);
      if (W.level("vendas") >= 2) mut("sales", sv.id, n => { n.osIds = [...new Set([...(n.osIds || []), o.id])]; }, `O.S. ${o.numero} gerada`);
      toast(`${o.numero} gerada da venda ${sv.numero}.`); setTimeout(() => setView("os-det", o.id), 30);
    } }));
  setTimeout(() => { const sel = document.getElementById("osxFatSel"), box = document.getElementById("osxFatVal"); if (sel && box) sel.addEventListener("change", () => { box.hidden = sel.value !== "os"; }); }, 1200);
}
A.osxSaleOS = d => { const sv = byId("sales", d.id); if (sv) saleOSModal(sv); };
function saleOSSection(sv) {
  const L = osOfSale(sv.id);
  return `<section class="sec"><h2>Ordens de serviço desta venda<span class="sp"></span>${isEd() && sv.status !== "cancelada" ? `<button class="btn sm primary" data-a="osxSaleOS" data-id="${esc(sv.id)}">${ic("plus")}Gerar O.S.</button>` : ""}</h2>
   ${L.length ? `<div class="tbwrap"><table class="tb"><thead><tr><th>O.S.</th><th>Responsável</th><th>Tipo</th><th>Status</th><th>Faturamento</th></tr></thead><tbody>${L.map(o => `<tr><td><a href="#" data-a="openOS" data-id="${esc(o.id)}" style="color:var(--ink);font-weight:600">${esc(o.numero)}</a></td><td>${osResp(o) ? esc(nameOf(o.responsavel)) : `<span class="osx-warn">sem responsável</span>`}${o.rascunho ? " · rascunho" : ""}</td><td>${esc(modalLabel(o))} · ${esc(label(OS_TYPES, o.tipo))}</td><td>${esc(label(OS_STATUS, o.status))}</td><td>${o.faturamento === "os" ? "Pela O.S. · " + brl(o.valorCobrado) : "Pela venda"}</td></tr>`).join("")}</tbody></table></div>`
     : `<div class="muted">Nenhuma O.S. gerada. Use "Gerar O.S." para levar cliente, itens vendidos e prazo para a execução.</div>`}</section>`;
}
/* ---------------- Importação de itens por planilha (1.3.2) ----------------
   Lê .xlsx (primeira aba), .csv/.txt ou texto colado do Excel. Mostra a conferência linha a linha
   antes de gravar. Itens existentes (mesmo código) só são alterados se a opção for marcada.
   Saldo inicial vira um único movimento de entrada "Saldo inicial importado", e só para item sem movimentos. */
const IMP_COLS = {
  codigo: ["codigo", "cod", "codigo-do-item", "sku", "referencia", "ref"],
  nome: ["nome", "descricao", "item", "produto", "descricao-do-item", "nome-do-item", "material"],
  unidade: ["unidade", "un", "und", "unid", "unidade-de-medida"],
  categoria: ["categoria", "grupo", "familia"],
  subcategoria: ["subcategoria", "subgrupo", "sub-categoria"],
  controle: ["controle", "tipo-de-controle", "controle-no-estoque"],
  tipo: ["tipo", "tipo-do-item"],
  custo: ["custo", "custo-unitario", "preco-de-custo", "valor-de-custo", "custo-un"],
  preco: ["preco", "preco-de-venda", "valor-de-venda", "preco-venda"],
  saldo: ["saldo", "saldo-inicial", "estoque", "estoque-atual", "quantidade", "qtd", "qtde", "quant"],
  estMin: ["estoque-minimo", "minimo", "est-min", "estoque-min"],
  local: ["local", "localizacao", "endereco", "prateleira", "posicao"]
};
const IMP_LABEL = { codigo: "Código", nome: "Nome", unidade: "Unidade", categoria: "Categoria", subcategoria: "Subcategoria", controle: "Controle", tipo: "Tipo", custo: "Custo", preco: "Preço", saldo: "Saldo inicial", estMin: "Estoque mínimo", local: "Local" };
const impNum = v => { if (v == null || v === "") return null; if (typeof v === "number") return v; let t = String(v).trim().replace(/^R\$\s*/i, "").replace(/\s/g, ""); if (!t) return null; if (t.includes(",")) t = t.replace(/\./g, "").replace(",", "."); const n = Number(t); return Number.isFinite(n) ? n : NaN; };
const impCtl = v => { const t = slugify(v || ""); if (!t) return ""; if (/aplic|peca/.test(t)) return "aplicada"; if (/consum|insumo/.test(t)) return "consumivel"; if (/retorn|ferrament|equip/.test(t)) return "retornavel"; return null; };
const impTipo = v => { const t = slugify(v || ""); if (!t) return ""; if (/serv/.test(t)) return "servico"; if (/equip/.test(t)) return "equipamento"; if (/peca|compon/.test(t)) return "peca"; if (/prod|mater/.test(t)) return "produto"; return null; };

function impCSV(text) {
  text = text.replace(/^\uFEFF/, "");
  const first = text.split(/\r?\n/).find(l => l.trim()) || "", cnt = c => first.split(c).length - 1;
  const d = cnt("\t") > 0 ? "\t" : cnt(";") >= cnt(",") ? ";" : ",";
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) { const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
    if (ch === '"' && cell === "") q = true; else if (ch === d) { row.push(cell); cell = ""; } else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; } else cell += ch; }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
async function impUnzip(buf) {
  const v = new DataView(buf), u8 = new Uint8Array(buf); let e = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 70000); i--) if (v.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error("O arquivo não é uma planilha .xlsx válida.");
  const n = v.getUint16(e + 10, true); let p = v.getUint32(e + 16, true); const files = {};
  for (let k = 0; k < n; k++) {
    const method = v.getUint16(p + 10, true), csize = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), el = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true), off = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nl)); files[name] = { method, csize, off }; p += 46 + nl + el + cl;
  }
  return async name => { const f = files[name]; if (!f) return null; const lnl = v.getUint16(f.off + 26, true), lel = v.getUint16(f.off + 28, true), data = u8.subarray(f.off + 30 + lnl + lel, f.off + 30 + lnl + lel + f.csize);
    if (f.method === 0) return new TextDecoder().decode(data);
    if (f.method !== 8 || typeof DecompressionStream === "undefined") throw new Error("Este navegador não consegue abrir .xlsx. Salve a planilha como CSV.");
    return await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text(); };
}
async function impXLSX(buf) {
  const get = await impUnzip(buf), X = s => new DOMParser().parseFromString(s, "application/xml");
  const wb = X(await get("xl/workbook.xml") || ""), sh = wb.getElementsByTagName("sheet")[0]; if (!sh) throw new Error("A planilha não tem abas.");
  const rid = sh.getAttribute("r:id") || sh.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
  let path = "xl/worksheets/sheet1.xml"; const rels = await get("xl/_rels/workbook.xml.rels");
  if (rels && rid) { const r = [...X(rels).getElementsByTagName("Relationship")].find(x => x.getAttribute("Id") === rid); if (r) { const t = r.getAttribute("Target"); path = t.startsWith("/") ? t.slice(1) : "xl/" + t.replace(/^\.\//, ""); } }
  const ssx = await get("xl/sharedStrings.xml"), ss = ssx ? [...X(ssx).getElementsByTagName("si")].map(si => [...si.getElementsByTagName("t")].map(t => t.textContent).join("")) : [];
  const ws = X(await get(path) || ""), rows = [], col = r => { let c = 0; for (const ch of r.replace(/\d+/g, "")) c = c * 26 + ch.charCodeAt(0) - 64; return c - 1; };
  [...ws.getElementsByTagName("row")].forEach(rw => { const ri = Number(rw.getAttribute("r")) - 1, out = rows[ri] = [];
    [...rw.getElementsByTagName("c")].forEach(c => { const t = c.getAttribute("t"), vv = c.getElementsByTagName("v")[0]?.textContent; let val;
      if (t === "s") val = ss[Number(vv)] ?? ""; else if (t === "inlineStr") val = [...c.getElementsByTagName("t")].map(x => x.textContent).join(""); else if (t === "b") val = vv === "1" ? "sim" : "não"; else if (t === "str" || t === "e") val = vv ?? ""; else val = vv == null ? "" : Number(vv);
      out[col(c.getAttribute("r"))] = val; }); });
  return Array.from(rows, r => Array.from(r || [], x => x ?? ""));
}
async function impReadFile(file) {
  const buf = await file.arrayBuffer(), head = new Uint8Array(buf.slice(0, 2));
  if (head[0] === 0x50 && head[1] === 0x4b) return impXLSX(buf);
  if (/\.xls$/i.test(file.name)) throw new Error("Formato .xls antigo: no Excel use Salvar como .xlsx ou CSV.");
  let text; try { text = new TextDecoder("utf-8", { fatal: true }).decode(buf); } catch (_) { text = new TextDecoder("windows-1252").decode(buf); }
  return impCSV(text);
}
// conferência: transforma as linhas da planilha no que será gravado, sem gravar nada
function impPlan(rows, opt) {
  const res = { linhas: [], mapa: {}, erro: "", novos: 0, atualiza: 0, ignora: 0, erros: 0, saldos: 0, catsNovas: [] };
  rows = rows.map((r, i) => { r = r || []; r.lin = i + 1; return r; }).filter(r => r.some(c => String(c).trim() !== ""));
  if (!rows.length) { res.erro = "A planilha está vazia."; return res; }
  const hi = rows.slice(0, 10).findIndex(r => r.some(c => IMP_COLS.codigo.includes(slugify(c))) && r.some(c => IMP_COLS.nome.includes(slugify(c))));
  if (hi < 0) { res.erro = 'Não encontrei a linha de cabeçalho com as colunas "Código" e "Nome" nas 10 primeiras linhas.'; return res; }
  rows[hi].forEach((c, i) => { const s = slugify(c); const k = Object.keys(IMP_COLS).find(k => IMP_COLS[k].includes(s)); if (k && res.mapa[k] == null) res.mapa[k] = i; });
  const M = res.mapa, cel = (r, k) => M[k] == null ? "" : String(r[M[k]] ?? "").trim(), raw = (r, k) => M[k] == null ? "" : r[M[k]];
  const porCod = new Map(live(S.items).map(i => [String(i.codigo || "").trim().toLowerCase(), i])), vistos = new Set();
  const catsNovas = new Map(), achaCat = (nome, pai, L0) => { const s = slugify(nome); const L = pai ? subsOf(pai, true) : catsTop(true); const ex = L.find(c => slugify(c.nome) === s) || catsNovas.get((pai || "") + "|" + s); if (ex) return ex;
    const pre = L.filter(c => slugify(c.nome).startsWith(s + "-")); if (pre.length === 1) { L0?.avisos.push(`"${nome}" entendido como "${pre[0].nome}"`); return pre[0]; } return null; };
  const temMov = id => S.moves.some(m => (m.linhas || []).some(l => l.itemId === id));
  rows.slice(hi + 1).forEach((r, k) => {
    const L = { n: r.lin, codigo: cel(r, "codigo"), nome: cel(r, "nome"), avisos: [], erros: [] };
    if (!L.codigo && !L.nome) return;
    if (!L.codigo) L.erros.push("sem código"); if (!L.nome) L.erros.push("sem nome");
    const key = L.codigo.toLowerCase(); if (L.codigo && vistos.has(key)) L.erros.push("código repetido na planilha"); vistos.add(key);
    const nums = {}; ["custo", "preco", "saldo", "estMin"].forEach(f => { const x = impNum(raw(r, f)); if (Number.isNaN(x)) L.erros.push(`${IMP_LABEL[f]} inválido`); else nums[f] = x; });
    if (nums.saldo != null && nums.saldo < 0) L.erros.push("saldo negativo");
    if (nums.custo != null && nums.custo < 0) L.erros.push("custo negativo");
    const tipo = impTipo(cel(r, "tipo")); if (tipo === null) L.avisos.push(`tipo "${cel(r, "tipo")}" não reconhecido`);
    const ctl = impCtl(cel(r, "controle")); if (ctl === null) L.avisos.push(`controle "${cel(r, "controle")}" não reconhecido`);
    let cat = null, sub = null; const cn = cel(r, "categoria"), sn = cel(r, "subcategoria");
    if (cn) { cat = achaCat(cn, "", L); if (!cat) { if (opt.criarCats) { cat = { id: "cat-" + slugify(cn), nome: cn, paiId: "", novo: true }; catsNovas.set("|" + slugify(cn), cat); } else L.avisos.push(`categoria "${cn}" não existe`); } }
    if (sn) { if (!cat) L.avisos.push("subcategoria sem categoria"); else { sub = achaCat(sn, cat.id, L); if (!sub) { if (opt.criarCats) { sub = { id: cat.id + "--" + slugify(sn), nome: sn, paiId: cat.id, novo: true }; catsNovas.set(cat.id + "|" + slugify(sn), sub); } else L.avisos.push(`subcategoria "${sn}" não existe`); } } }
    const ex = porCod.get(key);
    L.dados = { nome: L.nome, unidade: cel(r, "unidade"), tipo: tipo || "", controle: ctl || "", catId: cat?.id || "", subcatId: sub?.id || "", local: cel(r, "local"), ...Object.fromEntries(Object.entries(nums).filter(([, v]) => v != null)) };
    if (L.erros.length) { L.acao = "erro"; res.erros++; }
    else if (ex && !opt.atualizar) { L.acao = "ignora"; L.avisos.push("já existe no catálogo"); res.ignora++; }
    else { L.acao = ex ? "atualiza" : "novo"; L.itemId = ex?.id; ex ? res.atualiza++ : res.novos++;
      if (nums.saldo > 0) { if (!opt.podeEstoque) L.avisos.push("saldo não lançado: precisa do módulo Estoque em editar"); else if (ex && temMov(ex.id)) L.avisos.push("saldo não lançado: o item já tem movimentos (use ajuste de inventário)"); else { L.saldo = nums.saldo; res.saldos++; } } }
    res.linhas.push(L);
  });
  res.catsNovas = [...catsNovas.values()].filter(c => res.linhas.some(l => l.acao !== "erro" && l.acao !== "ignora" && (l.dados.catId === c.id || l.dados.subcatId === c.id)));
  return res;
}
function impPreview(P) {
  if (P.erro) return `<div class="errbox">${esc(P.erro)}</div>`;
  const cols = Object.keys(IMP_LABEL).filter(k => P.mapa[k] != null), falta = ["unidade", "categoria", "controle", "saldo"].filter(k => P.mapa[k] == null);
  const tag = { novo: "Novo", atualiza: "Atualizar", ignora: "Ignorado", erro: "Erro" };
  const L = P.linhas.slice(0, 300);
  return `<div class="osx-imp-sum"><b>${P.novos}</b> novo(s) · <b>${P.atualiza}</b> a atualizar · <b>${P.ignora}</b> ignorado(s) · <b class="${P.erros ? "osx-warn" : ""}">${P.erros}</b> com erro · saldo inicial em <b>${P.saldos}</b>${P.catsNovas.length ? ` · ${P.catsNovas.length} categoria(s) nova(s)` : ""}</div>
   <div class="muted">Colunas reconhecidas: ${cols.map(k => IMP_LABEL[k]).join(", ")}.${falta.length ? ` Sem coluna de ${falta.map(k => IMP_LABEL[k].toLowerCase()).join(", ")}.` : ""}</div>
   <div class="tbwrap osx-imp-tb"><table class="tb"><thead><tr><th>Linha</th><th>Situação</th><th>Código</th><th>Nome</th><th>Un.</th><th>Categoria</th><th>Controle</th><th class="num">Custo</th><th class="num">Saldo</th><th>Observação</th></tr></thead><tbody>
   ${L.map(l => `<tr class="osx-imp-${l.acao}"><td>${l.n}</td><td>${tag[l.acao]}</td><td>${esc(l.codigo)}</td><td>${esc(l.nome)}</td><td>${esc(l.dados.unidade)}</td><td>${esc([catName(l.dados.catId) || P.catsNovas.find(c => c.id === l.dados.catId)?.nome, catName(l.dados.subcatId) || P.catsNovas.find(c => c.id === l.dados.subcatId)?.nome].filter(Boolean).join(" › "))}</td><td>${esc(label(CONTROLE, l.dados.controle) || "")}</td><td class="num">${l.dados.custo != null ? brl(l.dados.custo) : ""}</td><td class="num">${l.saldo ? fmtQ(l.saldo) : ""}</td><td>${esc([...l.erros, ...l.avisos].join("; "))}</td></tr>`).join("")}
   </tbody></table></div>${P.linhas.length > 300 ? `<div class="muted">Mostrando 300 de ${P.linhas.length} linhas.</div>` : ""}`;
}
function impApply(P, fonte) {
  const T = nowISO(), ok = P.linhas.filter(l => l.acao === "novo" || l.acao === "atualiza"), saldo = [];
  P.catsNovas.forEach(c => { if (!byId("itemCats", c.id)) Store.put("itemCats", { id: c.id, nome: c.nome, paiId: c.paiId || "", ativo: true, createdAt: T }); });
  ok.forEach(l => { const d = l.dados;
    if (l.acao === "novo") { const tipo = d.tipo || "produto", id = uid();
      Store.put("items", { id, codigo: l.codigo, nome: d.nome, tipo, unidade: d.unidade || (tipo === "servico" ? "serv" : "un"), anexo: tipo === "servico" ? "III" : "II", preco: d.preco || 0, custo: d.custo || 0, subconjuntos: [], controlaEstoque: tipo !== "servico" && tipo !== "equipamento", catId: d.catId, subcatId: d.subcatId, controle: d.controle, estMin: d.estMin ?? "", local: d.local, createdAt: T, history: [{ at: T, text: `Cadastrado pela importação de ${fonte}` }] });
      if (l.saldo) saldo.push({ itemId: id, qtd: l.saldo, custoUnit: d.custo || 0 }); }
    else { const mud = []; mut("items", l.itemId, n => { const set = (k, v) => { if (v !== "" && v != null && n[k] !== v) { n[k] = v; mud.push(IMP_LABEL[k] || k); } };
        set("nome", d.nome); set("unidade", d.unidade); if (d.tipo) set("tipo", d.tipo); set("controle", d.controle); set("catId", d.catId); set("subcatId", d.subcatId); set("local", d.local); set("custo", d.custo); set("preco", d.preco); set("estMin", d.estMin);
        if (l.saldo && !n.controlaEstoque && n.tipo !== "servico") { n.controlaEstoque = true; } }, `Atualizado pela importação de ${fonte}`);
      if (l.saldo) saldo.push({ itemId: l.itemId, qtd: l.saldo, custoUnit: d.custo ?? num(byId("items", l.itemId)?.custo) }); }
  });
  let mv = null; if (saldo.length) mv = postMove({ tipo: "entrada", linhas: saldo, origem: { tipo: "importacao", ref: fonte }, obs: `Saldo inicial importado de ${fonte}`, data: todayISO() });
  return { itens: ok.length, saldo: saldo.length, mov: mv?.numero || "" };
}
function impModeloCSV() {
  const csv = "\uFEFFCódigo;Nome;Unidade;Categoria;Subcategoria;Controle;Tipo;Custo;Preço;Saldo inicial;Estoque mínimo;Local\nROL-6205;Rolamento 6205 2RS;un;Mecânica;Rolamentos;Peça aplicada;Peça;35,90;;12;4;Prateleira A1\nGRX-01;Graxa EP2 (balde 20 kg);kg;Lubrificação;Graxas;Insumo consumível;Produto;28,50;;40;10;Almoxarifado\nCHV-TORQ;Chave de torque 1/2\";un;Ferramentas;Manuais;Ferramenta retornável;Produto;890;;1;;Ferramentaria\n";
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" })); a.download = "modelo-importacao-itens.csv"; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
A.osxImpModelo = () => impModeloCSV();
A.osxImport = () => {
  if (W.level("catalogo") < 2) return toast('Importar itens exige o módulo Produtos e serviços em "editar".');
  const podeEstoque = W.level("estoque") >= 2; let rows = null, fonte = "", P = null;
  modal({ title: "Importar itens de planilha", ok: "Gravar itens",
    body: `<div class="muted">Planilha .xlsx (primeira aba) ou .csv, com uma linha de cabeçalho. Obrigatórias: <b>Código</b> e <b>Nome</b>. Opcionais: Unidade, Categoria, Subcategoria, Controle (peça aplicada, insumo consumível, ferramenta retornável), Tipo, Custo, Preço, Saldo inicial, Estoque mínimo, Local. <a href="#" data-a="osxImpModelo" style="color:var(--accent)">Baixar planilha modelo</a></div>
      <label class="f">Arquivo<input class="in" type="file" id="osxImpFile" accept=".xlsx,.csv,.txt,text/csv"></label>
      <details><summary class="muted" style="cursor:pointer">ou colar as linhas copiadas do Excel</summary><textarea class="in" id="osxImpPaste" rows="4" placeholder="Copie no Excel as linhas com o cabeçalho e cole aqui"></textarea></details>
      <label class="osx-chk"><input type="checkbox" id="osxImpUpd"> Atualizar itens que já existem (mesmo código)</label>
      ${canCats() ? `<label class="osx-chk"><input type="checkbox" id="osxImpCats" checked> Criar categorias e subcategorias que não existirem</label>` : ""}
      ${podeEstoque ? "" : `<div class="banner">Seu acesso não inclui Estoque em "editar": os itens serão cadastrados, mas o saldo inicial não será lançado.</div>`}
      <div id="osxImpPrev" class="muted">Escolha o arquivo para conferir antes de gravar. Nada é gravado até você confirmar.</div>`,
    onSubmit: () => {
      if (!P || P.erro) { toast("Escolha uma planilha válida."); return false; }
      const n = P.novos + P.atualiza; if (!n) { toast("Nenhum item para gravar."); return false; }
      const r = impApply(P, fonte); toast(`${r.itens} item(ns) gravado(s)${r.saldo ? `; saldo inicial de ${r.saldo} item(ns) no movimento ${r.mov}` : ""}.`); setTimeout(render, 30);
    } });
  const form = document.getElementById("mform"); if (!form) return;
  const box = form.closest(".modal, .mbox, [role=dialog]") || form; box.classList.add("osx-imp-wide");
  const prev = document.getElementById("osxImpPrev"), opt = () => ({ atualizar: document.getElementById("osxImpUpd").checked, criarCats: !!document.getElementById("osxImpCats")?.checked, podeEstoque });
  const redo = () => { if (!rows) return; P = impPlan(rows.map(r => [...(r || [])]), opt()); prev.className = ""; prev.innerHTML = impPreview(P); };
  document.getElementById("osxImpFile").addEventListener("change", async e => { const f = e.target.files[0]; if (!f) return; prev.className = "muted"; prev.textContent = "Lendo a planilha…";
    try { rows = await impReadFile(f); fonte = f.name; redo(); } catch (err) { rows = null; P = null; prev.className = ""; prev.innerHTML = `<div class="errbox">${esc(err.message || "Não consegui ler o arquivo.")}</div>`; } });
  document.getElementById("osxImpPaste").addEventListener("input", e => { const t = e.target.value; if (!t.trim()) return; rows = impCSV(t); fonte = "texto colado"; redo(); });
  ["osxImpUpd", "osxImpCats"].forEach(id => document.getElementById(id)?.addEventListener("change", redo));
};
/* ---------------- Cobrança (1.3.3) ----------------
   Lista diária de títulos a receber vencidos ou perto do vencimento, agrupada por cliente,
   seguindo uma régua de contato. Cada contato fica registrado no próprio título (campo cobrancas).
   Régua padrão (a validar com o financeiro): lembrete 3 dias antes; depois 1, 5, 10, 20 e 30 dias
   de atraso; passando de 30, a cada 15 dias. Promessa de pagamento pausa a régua até a data prometida. */
const REGUA = [-3, 1, 5, 10, 20, 30], REGUA_REPETE = 15, COB_ANTES = 3;
const COB_CANAIS = [["WhatsApp", "WhatsApp"], ["Telefone", "Telefone"], ["E-mail", "E-mail"], ["Presencial", "Presencial"], ["Outro", "Outro"]];
const COB_RES = [["enviada", "Mensagem enviada, aguardando resposta"], ["sem_resposta", "Não atendeu / sem resposta"], ["promessa", "Prometeu pagar em uma data"], ["segunda_via", "Pediu 2ª via ou boleto"], ["contestou", "Contestou o valor ou serviço"], ["ja_pago", "Diz que já pagou (conferir e dar baixa)"], ["outro", "Outro"]];
const canCob = () => W.level("financeiro") >= 2;
const cobAberto = t => Math.max(0, r2(num(t.amount) - num(t.paidAmount)));
const cobDia = at => { const d = new Date(at); return isNaN(d) ? String(at || "").slice(0, 10) : iso(d); };
const cobHora = at => { const d = new Date(at); return isNaN(d) ? String(at || "") : d.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }); };
const cobLast = t => (t.cobrancas || []).slice().sort((a, b) => String(a.at).localeCompare(String(b.at))).pop();
function cobEtapa(t, hoje) {
  const atraso = diffDays(t.dueDate, hoje); let passo = null;
  REGUA.forEach(p => { if (atraso >= p) passo = p; });
  if (atraso > REGUA[REGUA.length - 1]) passo = REGUA[REGUA.length - 1] + Math.floor((atraso - REGUA[REGUA.length - 1]) / REGUA_REPETE) * REGUA_REPETE;
  const ult = cobLast(t), ultDia = ult ? cobDia(ult.at) : "", prom = [...(t.cobrancas || [])].reverse().find(c => c.resultado === "promessa" && c.promessa);
  let hojeSim = false, motivo = "", pausa = "";
  if (prom && prom.promessa >= hoje) pausa = prom.promessa;
  else if (prom && prom.promessa < hoje && ultDia <= prom.promessa) { hojeSim = true; motivo = `promessa de ${fmt(prom.promessa)} não cumprida`; }
  if (!pausa && !hojeSim && passo !== null) { const dataPasso = addDays(t.dueDate, passo); if (!ultDia || ultDia < dataPasso) { hojeSim = true; motivo = passo < 0 ? "lembrete antes do vencimento" : `etapa de ${passo} dia(s) de atraso`; } }
  return { atraso, passo, ult, pausa, hoje: hojeSim, motivo };
}
function cobPartner(t) {
  const ref = String(t.reference || ""), [k, id] = ref.split(":");
  const viaRef = k === "os" ? byId("sos", id)?.partnerId : k === "sale" ? byId("sales", id)?.partnerId : k === "quote" ? byId("quotes", id)?.partnerId : "";
  if (viaRef && byId("partners", viaRef)) return byId("partners", viaRef);
  const n = String(t.counterparty || "").trim().toLowerCase(); if (!n) return null;
  return live(S.partners).find(p => [p.razao, p.fantasia].some(x => String(x || "").trim().toLowerCase() === n)) || null;
}
function cobContatos(p) {
  if (!p) return [];
  const L = [...(p.contatos || []).map(c => ({ nome: c.nome || "Contato", cargo: c.cargo || "", tel: c.whatsapp || c.celular || c.telefone || "", email: c.email || "" })), ...(p.telefone || p.email ? [{ nome: p.fantasia || p.razao, cargo: "", tel: p.telefone || "", email: p.email || "" }] : [])];
  const seen = new Set(); return L.filter(c => { const k = digits(c.tel) + "|" + c.email.toLowerCase(); if (k === "|" || seen.has(k)) return false; seen.add(k); return true; });
}
function cobGrupos() {
  const hoje = todayISO(), lim = addDays(hoje, COB_ANTES), map = new Map();
  live(S.finance).filter(t => t.type === "entrada" && !["pago", "cancelado", "previsto"].includes(finStatus(t)) && t.dueDate && t.dueDate <= lim && cobAberto(t) > 0).forEach(t => {
    const p = cobPartner(t), key = p ? "p:" + p.id : "n:" + String(t.counterparty || "Sem cliente").trim().toLowerCase();
    const g = map.get(key) || { key, partner: p, nome: p ? (p.fantasia || p.razao) : (t.counterparty || "Sem cliente informado"), titulos: [] };
    g.titulos.push({ t, e: cobEtapa(t, hoje) }); map.set(key, g); });
  return [...map.values()].map(g => { g.titulos.sort((a, b) => a.t.dueDate.localeCompare(b.t.dueDate)); g.total = r2(g.titulos.reduce((s, x) => s + cobAberto(x.t), 0)); g.vencido = r2(g.titulos.filter(x => x.e.atraso > 0).reduce((s, x) => s + cobAberto(x.t), 0));
    g.atraso = Math.max(...g.titulos.map(x => x.e.atraso)); g.hoje = g.titulos.some(x => x.e.hoje); g.pausa = g.titulos.map(x => x.e.pausa).filter(Boolean).sort()[0] || "";
    g.ult = g.titulos.map(x => x.e.ult).filter(Boolean).sort((a, b) => String(a.at).localeCompare(String(b.at))).pop(); g.contatos = cobContatos(g.partner); return g; })
    .sort((a, b) => (b.hoje - a.hoje) || (b.atraso - a.atraso) || (b.total - a.total));
}
const cobAtrasoTxt = d => d > 0 ? `${d} dia(s) de atraso` : d === 0 ? "vence hoje" : `vence em ${-d} dia(s)`;
function vCobranca() {
  if (W.level("financeiro") < 1) return emptyBox("Sem permissão para ver a cobrança.");
  const all = cobGrupos(), tab = UI.cobTab || "hoje", q = (UI.cobQ || "").toLowerCase();
  const filt = { hoje: g => g.hoje, vencidos: g => g.atraso > 0, breve: g => g.titulos.some(x => x.e.atraso <= 0), promessas: g => !!g.pausa }[tab] || (() => true);
  const L = all.filter(filt).filter(g => !q || (g.nome + " " + g.titulos.map(x => x.t.description).join(" ")).toLowerCase().includes(q));
  const cnt = k => all.filter({ hoje: g => g.hoje, vencidos: g => g.atraso > 0, breve: g => g.titulos.some(x => x.e.atraso <= 0), promessas: g => !!g.pausa }[k]).length;
  const venc = r2(all.reduce((s, g) => s + g.vencido, 0)), contHoje = all.filter(g => g.ult && cobDia(g.ult.at) === todayISO()).length;
  const card = g => `<section class="sec osx-cob ${g.hoje ? "osx-cob-hoje" : ""}">
    <h2><span>${g.partner ? `<a href="#" data-a="openPartner" data-id="${esc(g.partner.id)}" style="color:var(--ink)">${esc(g.nome)}</a>` : esc(g.nome)}</span><span class="sp"></span><span class="osx-cob-tot">${brl(g.total)}</span></h2>
    <div class="muted osx-cob-meta">${g.atraso > 0 ? `<b class="osx-warn">${g.atraso} dia(s) de atraso</b>` : cobAtrasoTxt(g.atraso)}${g.hoje ? ` · <b>contatar hoje</b>: ${esc(g.titulos.find(x => x.e.hoje).e.motivo)}` : ""}${g.pausa ? ` · aguardando pagamento prometido para ${fmt(g.pausa)}` : ""}${g.ult ? ` · último contato ${fmt(cobDia(g.ult.at))} (${esc(g.ult.canal)}: ${esc(label(COB_RES, g.ult.resultado))})` : " · nenhum contato registrado"}</div>
    <div class="tbwrap" style="border:0"><table class="tb"><thead><tr><th>Título</th><th>Vencimento</th><th>Situação</th><th class="num">Em aberto</th></tr></thead><tbody>
    ${g.titulos.map(({ t, e }) => `<tr><td><a href="#" data-a="osxCobFin" data-id="${esc(t.id)}" style="color:var(--ink)">${esc(t.description || "Título")}</a>${t.document ? ` <span class="muted">· ${esc(t.document)}</span>` : ""}</td><td>${fmt(t.dueDate)}</td><td>${e.atraso > 0 ? `<span class="osx-warn">${cobAtrasoTxt(e.atraso)}</span>` : cobAtrasoTxt(e.atraso)}${(t.cobrancas || []).length ? ` · ${(t.cobrancas || []).length} contato(s)` : ""}</td><td class="num">${brl(cobAberto(t))}</td></tr>`).join("")}</tbody></table></div>
    <div class="row osx-cob-acts">${g.contatos.length ? `<span class="muted">${g.contatos.slice(0, 3).map(c => esc(c.nome) + (c.tel ? " · " + esc(c.tel) : "") + (c.email ? " · " + esc(c.email) : "")).join(" — ")}</span>` : `<span class="muted">Cliente sem telefone ou e-mail cadastrado${g.partner ? "" : " (o título não está ligado a um cadastro de parceiro)"}.</span>`}<span class="sp"></span>
      ${canCob() ? `<button class="btn sm" data-a="osxCobMsg" data-k="${esc(g.key)}">Mensagem</button><button class="btn sm primary" data-a="osxCobReg" data-k="${esc(g.key)}">Registrar contato</button>` : ""}<button class="btn sm ghost" data-a="osxCobHist" data-k="${esc(g.key)}">Histórico</button></div></section>`;
  return `<div class="ph"><div><h1>Cobrança</h1><div class="sub">Títulos a receber vencidos ou que vencem em até ${COB_ANTES} dias, por cliente. Régua: lembrete ${-REGUA[0]} dias antes, depois ${REGUA.slice(1).join(", ")} dias de atraso e, a partir daí, a cada ${REGUA_REPETE} dias (régua padrão, a validar com o financeiro).</div></div></div>
   <div class="kgrid"><div class="kbox"><div class="l">Vencido em aberto</div><div class="n">${brl(venc)}</div></div><div class="kbox"><div class="l">Clientes para contatar hoje</div><div class="n">${cnt("hoje")}</div></div><div class="kbox"><div class="l">Clientes com atraso</div><div class="n">${cnt("vencidos")}</div></div><div class="kbox"><div class="l">Contatados hoje</div><div class="n">${contHoje}</div></div></div>
   <div class="tabs">${[["hoje", "Para hoje"], ["vencidos", "Vencidos"], ["breve", "Vencem em breve"], ["promessas", "Promessas"], ["todos", "Todos"]].map(([k, l]) => `<button class="${tab === k ? "on" : ""}" data-a="osxCobTab" data-k="${k}">${l} <span class="muted">${k === "todos" ? all.length : cnt(k)}</span></button>`).join("")}</div>
   <div class="osx-filters"><input class="in" id="osxCobQ" placeholder="Buscar cliente ou título…" value="${esc(UI.cobQ || "")}" data-c="osxCobQ"></div>
   ${L.length ? L.map(card).join("") : emptyBox(tab === "hoje" ? "Nenhum cliente para contatar hoje pela régua." : "Nenhum título nesta lista.")}`;
}
const cobGroup = k => cobGrupos().find(g => g.key === k);
function cobTexto(g) {
  const antes = g.titulos.every(x => x.e.atraso <= 0), c = g.contatos[0];
  const linhas = g.titulos.map(({ t }) => `• ${t.description || "Título"}${t.document ? " (" + t.document + ")" : ""} — venc. ${fmt(t.dueDate)} — ${brl(cobAberto(t))}`).join("\n");
  return antes ? `Olá${c ? ", " + c.nome.split(" ")[0] : ""}! Aqui é da BETELMIX. Lembramos do(s) vencimento(s) abaixo:\n${linhas}\nTotal: ${brl(g.total)}.\nSe precisar de boleto ou outra forma de pagamento, é só responder. Obrigado!`
    : `Olá${c ? ", " + c.nome.split(" ")[0] : ""}! Aqui é da BETELMIX. Consta em aberto:\n${linhas}\nTotal: ${brl(g.total)}.\nPode nos informar a previsão de pagamento? Se já pagou, por favor desconsidere e nos envie o comprovante. Obrigado!`;
}
function cobMsgModal(g) {
  const cs = g.contatos;
  modal({ title: `Mensagem de cobrança · ${esc(g.nome)}`, ok: "Abrir mensagem",
    body: `<div class="muted">O app abre o WhatsApp ou o e-mail com a mensagem pronta; o envio é feito por você e não é confirmado automaticamente. Depois, registre o contato.</div>
      ${cs.length ? `<label class="f">Contato<select class="in" id="osxCobPick">${cs.map((c, i) => `<option value="${i}">${esc(c.nome)}${c.cargo ? " · " + esc(c.cargo) : ""}${c.tel ? " — " + esc(c.tel) : ""}${c.email ? " — " + esc(c.email) : ""}</option>`).join("")}</select></label>` : ""}
      <div class="osx-g2">${fSel("canal", "Enviar por", [["WhatsApp", "WhatsApp"], ["E-mail", "E-mail"]], cs[0]?.tel || !cs[0]?.email ? "WhatsApp" : "E-mail")}${fIn("dest", "WhatsApp (com DDD) ou e-mail", cs[0]?.tel || cs[0]?.email || "")}</div>
      ${fTa("msg", "Mensagem", cobTexto(g), 8)}`,
    onSubmit: f => {
      const dest = String(f.dest || "").trim();
      if (f.canal === "E-mail") { if (!/@/.test(dest)) { toast("Informe o e-mail."); return false; } location.href = `mailto:${encodeURIComponent(dest)}?subject=${encodeURIComponent("BETELMIX · títulos em aberto")}&body=${encodeURIComponent(f.msg)}`; }
      else { let t = digits(dest); if (t.length === 10 || t.length === 11) t = "55" + t; if (t.length < 12) { toast("Informe o WhatsApp com DDD."); return false; } window.open(`https://wa.me/${t}?text=${encodeURIComponent(f.msg)}`, "_blank", "noopener"); }
      setTimeout(() => cobRegModal(g, { canal: f.canal, resultado: "enviada", obs: `Mensagem aberta para ${dest}` }), 60);
    } });
  const pk = document.getElementById("osxCobPick"), form = document.getElementById("mform");
  if (pk && form) { const sync = () => { const c = cs[Number(pk.value)]; form.elements.dest.value = form.elements.canal.value === "E-mail" ? (c.email || "") : (c.tel || ""); const m = form.elements.msg; m.value = m.value.replace(/^Olá(, [^!]+)?!/, `Olá, ${c.nome.split(" ")[0]}!`); };
    pk.addEventListener("change", sync); form.elements.canal.addEventListener("change", sync); }
}
function cobRegModal(g, pre = {}) {
  modal({ title: `Registrar contato · ${esc(g.nome)}`, ok: "Registrar",
    body: `<div class="f"><span>Títulos</span>${g.titulos.map(({ t }) => `<label class="osx-chk"><input type="checkbox" name="tit_${esc(t.id)}" checked> ${esc(t.description || "Título")} · ${fmt(t.dueDate)} · ${brl(cobAberto(t))}</label>`).join("")}</div>
      <div class="osx-g2">${fSel("canal", "Canal", COB_CANAIS, pre.canal || "Telefone")}${fSel("resultado", "Resultado", COB_RES, pre.resultado || "sem_resposta")}</div>
      <div id="osxCobProm" ${pre.resultado === "promessa" ? "" : "hidden"}>${fIn("promessa", "Data prometida para pagamento", addDays(todayISO(), 3), "date")}</div>
      ${fIn("contato", "Falou com", g.contatos[0]?.nome || "")}${fTa("obs", "Observação", pre.obs || "", 2)}`,
    onSubmit: f => {
      const ids = g.titulos.map(x => x.t.id).filter(id => f["tit_" + id]); if (!ids.length) { toast("Marque ao menos um título."); return false; }
      if (f.resultado === "promessa" && !f.promessa) { toast("Informe a data prometida."); return false; }
      const reg = { at: nowISO(), por: me(), canal: f.canal, resultado: f.resultado, promessa: f.resultado === "promessa" ? f.promessa : "", contato: String(f.contato || "").trim(), obs: String(f.obs || "").trim() };
      ids.forEach(id => mut("finance", id, n => { n.cobrancas = [...(n.cobrancas || []), { id: uid(), ...reg }]; }, `Cobrança (${reg.canal}): ${label(COB_RES, reg.resultado)}${reg.promessa ? " para " + fmt(reg.promessa) : ""}`));
      toast(f.resultado === "ja_pago" ? "Contato registrado. Confira o recebimento e dê baixa no Financeiro." : `Contato registrado em ${ids.length} título(s).`);
    } });
  const form = document.getElementById("mform"); if (form) form.elements.resultado.addEventListener("change", e => { document.getElementById("osxCobProm").hidden = e.target.value !== "promessa"; });
}
function cobHistModal(g) {
  const H = g.titulos.flatMap(({ t }) => (t.cobrancas || []).map(c => ({ ...c, tit: t.description }))).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  modal({ title: `Histórico de cobrança · ${esc(g.nome)}`, ok: "Fechar",
    body: H.length ? `<div class="tbwrap"><table class="tb"><thead><tr><th>Quando</th><th>Quem</th><th>Canal</th><th>Resultado</th><th>Título</th><th>Observação</th></tr></thead><tbody>${H.map(c => `<tr><td>${esc(cobHora(c.at))}</td><td>${esc(nameOf(c.por))}</td><td>${esc(c.canal)}</td><td>${esc(label(COB_RES, c.resultado))}${c.promessa ? " · " + fmt(c.promessa) : ""}</td><td>${esc(c.tit || "")}</td><td>${esc([c.contato ? "com " + c.contato : "", c.obs].filter(Boolean).join(" · "))}</td></tr>`).join("")}</tbody></table></div>` : `<div class="muted">Nenhum contato registrado para estes títulos.</div>`,
    onSubmit: () => true });
}
const cobOk = k => { if (!canCob()) { toast('Registrar cobrança exige o Financeiro em "editar".'); return null; } const g = cobGroup(k); if (!g) toast("Cliente não está mais na lista."); return g; };
A.osxCobTab = d => { UI.cobTab = d.k; render(); };
A.osxCobMsg = d => { const g = cobOk(d.k); if (g) cobMsgModal(g); };
A.osxCobReg = d => { const g = cobOk(d.k); if (g) cobRegModal(g); };
A.osxCobHist = d => { const g = cobGroup(d.k); if (g) cobHistModal(g); };
A.osxCobFin = (d, el, e) => { e?.preventDefault?.(); const t = byId("finance", d.id); if (t && typeof financeModal === "function" && W.level("financeiro") >= 2) financeModal(t); else setView("financeiro"); };
C.osxCobQ = el => { UI.cobQ = el.value; render(); };
HASH.cobranca = "cobranca";
/* ================= Área do colaborador: calendário e solicitações (1.4.0) ================= */
const atvProg = a => a.programada || osOf(a)?.programada || "";
const myAtvs = () => live(S.osAtv).filter(a => isOwner(a) && !osOf(a)?.rascunho);
const DOW = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"], MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const solStaff = () => W.isAdmin() || W.level("solicitacoes") >= 1, solAgent = () => W.isAdmin() || W.level("solicitacoes") >= 2;
function areaTabs(cur) {
  if (isMgr() && cur === "atividades") return "";
  const n = solUnreadMine().length;
  const t = [...(isColab() ? [["painel", "Início"]] : []), ["atividades", isMgr() ? "Quadro geral" : "Minhas atividades"], ["calendario", "Meu calendário"], [reqStaff() ? "almoxarifado" : "pedidos", reqStaff() ? "Pedidos de material" : "Meus pedidos"], ...(solStaff() ? [["caixa", "Caixa de solicitações"]] : [["solicitacoes", `Minhas solicitações${n ? ` <span class="cnt">${n}</span>` : ""}`]])];
  return `<div class="osx-area" role="tablist">${t.map(([v, l]) => `<button type="button" role="tab" class="${cur === v ? "on" : ""}" data-a="nav" data-v="${v}">${l}</button>`).join("")}</div>`;
}
function vCalendario() {
  const hoje = todayISO(), ym = UI.calM || hoje.slice(0, 7), [Y, M] = ym.split("-").map(Number), first = new Date(Y, M - 1, 1), dias = new Date(Y, M, 0).getDate();
  const F = calF(), L = F.atv ? myAtvs() : [], porDia = {}; L.forEach(a => { const d = atvProg(a); if (d) (porDia[d] = porDia[d] || []).push(a); });
  const fin = calFin(F), finDia = {}; fin.forEach(x => { const d = calFinDia(x); if (d) (finDia[d] = finDia[d] || []).push(x); });
  const sel = UI.calD && UI.calD.startsWith(ym) ? UI.calD : (hoje.startsWith(ym) ? hoje : ym + "-01");
  const semData = F.atv ? L.filter(a => !atvProg(a) && a.situacao !== "finalizada").length : 0;
  const cells = []; for (let i = 0; i < first.getDay(); i++) cells.push(`<div class="osx-cal-c osx-cal-x"></div>`);
  for (let d = 1; d <= dias; d++) { const iso = `${ym}-${String(d).padStart(2, "0")}`, A2 = porDia[iso] || [], late = A2.some(a => a.situacao !== "finalizada" && a.prazo && a.prazo < hoje), C2 = finDia[iso] || [];
    cells.push(`<button type="button" class="osx-cal-c ${iso === hoje ? "hoje" : ""} ${iso === sel ? "sel" : ""} ${A2.length || C2.length ? "tem" : ""}" data-a="osxCalDay" data-k="${iso}" aria-label="${d} de ${MESES[M - 1]}: ${A2.length} atividade(s), ${C2.length} conta(s)"><span class="n">${d}</span>${A2.length ? `<span class="osx-cal-dots">${A2.slice(0, 3).map(a => `<i class="osx-cal-d ${a.situacao === "finalizada" ? "fin" : late ? "late" : ""}"></i>`).join("")}${A2.length > 3 ? `<small>+${A2.length - 3}</small>` : ""}</span><span class="osx-cal-t">${A2.slice(0, 2).map(a => esc(osOf(a)?.numero || "") + " " + esc(a.titulo || "")).join("<br>")}</span>` : ""}${C2.length ? calFinCell(C2) : ""}</button>`); }
  const contasDia = (finDia[sel] || []).sort((a, b) => calFinOrd(a) - calFinOrd(b) || num(b.amount) - num(a.amount));
  const doDia = (porDia[sel] || []).sort((a, b) => String(osOf(a)?.numero).localeCompare(String(osOf(b)?.numero)));
  const card = a => { const o = osOf(a); return `<button type="button" class="osx-card" data-a="osxOpen" data-id="${esc(a.id)}"><div class="osx-card-top"><b>${esc(o?.numero || "O.S.")}</b><span class="osx-mod osx-m-${esc(o?.modalidade || "campo")}">${esc(modalLabel(o))}</span>${sitPill(a.situacao)}</div><div class="osx-card-t">${esc(a.titulo || "Atividade")}</div><div class="osx-card-m"><span>${esc(clientName(o))}</span>${a.programada ? "" : `<span class="muted">data da O.S.</span>`}${a.prazo ? `<span>Prazo ${fmt(a.prazo)}</span>` : ""}</div></button>`; };
  const prev = new Date(Y, M - 2, 1), next = new Date(Y, M, 1), ymOf = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  return `<div class="ph"><div><h1>Meu calendário</h1><div class="sub">${calFinVer() ? "Suas atividades e as contas a pagar e a receber (no vencimento; as pagas, na data do pagamento)." : "Suas atividades na data programada."} Toque em um dia para ver o que está previsto.</div></div></div>${areaTabs("calendario")}
   <div class="osx-cal-nav"><button type="button" class="btn sm" data-a="osxCalM" data-k="${ymOf(prev)}" aria-label="Mês anterior">‹</button><b>${MESES[M - 1].charAt(0).toUpperCase() + MESES[M - 1].slice(1)} de ${Y}</b><button type="button" class="btn sm" data-a="osxCalM" data-k="${ymOf(next)}" aria-label="Próximo mês">›</button><span class="sp"></span>${ym !== hoje.slice(0, 7) ? `<button type="button" class="btn sm ghost" data-a="osxCalM" data-k="${hoje.slice(0, 7)}">Hoje</button>` : ""}</div>
   ${calFinVer() ? calFiltros(F) + calResumo(fin, ym) : ""}
   <div class="osx-cal-wrap"><div class="osx-cal">${DOW.map(d => `<div class="osx-cal-h">${d}</div>`).join("")}${cells.join("")}</div>
   <div class="osx-cal-day"><h3>${fmt(sel)}${sel === hoje ? " · hoje" : ""}</h3>${contasDia.length ? `<div class="osx-calfin-list">${contasDia.map(calFinCard).join("")}</div>` : ""}${F.atv ? (doDia.length ? `<div class="osx-list">${doDia.map(card).join("")}</div>` : `<div class="muted">Nenhuma atividade sua programada para este dia.</div>`) : contasDia.length ? "" : `<div class="muted">Nenhuma conta neste dia.</div>`}
   ${semData ? `<div class="muted" style="margin-top:10px">${semData} atividade(s) em aberto sem data programada: veja em <button type="button" class="link-btn" data-a="nav" data-v="atividades">${isMgr() ? "Quadro geral" : "Minhas atividades"}</button>.</div>` : ""}</div></div>`;
}
A.osxCalM = d => { UI.calM = d.k; UI.calD = ""; render(); };
// ---- contas no calendário (1.6.4): só para quem vê o Financeiro. Em aberto ficam no vencimento; pagas, na data do pagamento.
const calFinVer = () => W.isAdmin() || W.level("financeiro") >= 1;
function calF() { const f = UI.calF || (UI.calF = { atv: true, pagar: true, receber: true, pagas: true }); if (!calFinVer()) return { atv: true }; return f; }
function calFin(F) { if (!calFinVer() || !(F.pagar || F.receber)) return [];
  return live(S.finance || []).filter(x => (x.type === "saida" ? F.pagar : x.type === "entrada" ? F.receber : false) && finStatus(x) !== "cancelado" && (F.pagas || finStatus(x) !== "pago")); }
const calFinDia = x => finStatus(x) === "pago" ? (x.paidDate || x.dueDate || "") : (x.dueDate || "");
const calFinSt = x => typeof finDueStatus === "function" ? finDueStatus(x) : finStatus(x);
const calFinOrd = x => ({ vencido: 0, hoje: 1, proximo: 2, emdia: 3, "sem-data": 4, pago: 5 })[calFinSt(x)] ?? 3;
function calFinCell(C2) { const pag = C2.filter(x => x.type === "saida"), rec = C2.filter(x => x.type === "entrada"), soma = L => L.reduce((a, x) => a + num(x.amount), 0);
  return `<span class="osx-cal-dots">${C2.slice(0, 4).map(x => `<i class="osx-cal-f ${calFinSt(x)}" title="${esc(typeof finStatusText === "function" ? finStatusText(x) : "")}"></i>`).join("")}${C2.length > 4 ? `<small>+${C2.length - 4}</small>` : ""}</span><span class="osx-cal-m">${pag.length ? `<span class="pg">−${brl(soma(pag))}</span>` : ""}${rec.length ? `<span class="rc">+${brl(soma(rec))}</span>` : ""}</span>`; }
function calFinCard(x) { const st = calFinSt(x), pago = st === "pago", parc = finStatus(x) === "parcial";
  return `<div class="osx-calfin ${x.type === "entrada" ? "rc" : "pg"}"><div class="osx-calfin-top"><span class="fin-badge ${st}">${esc(typeof finStatusText === "function" ? finStatusText(x) : st)}${parc ? " · parcial" : ""}</span><span class="osx-calfin-tp">${x.type === "entrada" ? "A receber" : "A pagar"}</span>${x.fixa ? `<span class="chip osx-fx">🔁 fixa</span>` : ""}</div>
    <div class="osx-calfin-d"><b>${esc(x.description || "Lançamento")}</b><span class="osx-calfin-v">${x.type === "entrada" ? "+" : "−"}${brl(num(x.amount))}</span></div>
    <div class="osx-calfin-m">${x.counterparty ? `<span>${esc(x.counterparty)}</span>` : ""}${x.category ? `<span>${esc(x.category)}</span>` : ""}<span>Venc. ${x.dueDate ? fmt(x.dueDate) : "—"}</span>${pago ? `<span>${x.type === "entrada" ? "Recebido" : "Pago"} em ${x.paidDate ? fmt(x.paidDate) : "—"}</span>` : parc ? `<span>Baixado ${brl(num(x.paidAmount))} de ${brl(num(x.amount))}</span>` : ""}${x.valorConfirmar && !pago ? `<span class="chip osx-fx-conf">valor a confirmar</span>` : ""}</div>
    <div class="osx-calfin-a"><button type="button" class="btn sm ghost" data-a="osxCalFinOpen" data-id="${esc(x.id)}">${finEd() ? "Abrir / editar" : "Ver"}</button>${finEd() && !pago ? `<button type="button" class="btn sm" data-a="osxCalFinPay" data-id="${esc(x.id)}">${x.type === "entrada" ? "Dar baixa (recebido)" : "Dar baixa (pago)"}</button>` : ""}</div></div>`; }
function calFiltros(F) { const b = (k, l) => `<button type="button" class="osx-calf-b ${F[k] ? "on" : ""}" data-a="osxCalF" data-k="${k}" aria-pressed="${F[k] ? "true" : "false"}">${l}</button>`;
  return `<div class="osx-calf">${b("atv", "Atividades")}${b("pagar", "Contas a pagar")}${b("receber", "Contas a receber")}${b("pagas", "Mostrar pagas")}<span class="osx-calf-leg"><i class="osx-cal-f vencido"></i>vencida <i class="osx-cal-f hoje"></i>vence hoje/logo <i class="osx-cal-f emdia"></i>em dia <i class="osx-cal-f pago"></i>paga</span></div>`; }
function calResumo(fin, ym) { const doMes = fin.filter(x => calFinDia(x).startsWith(ym)), hoje = todayISO();
  const s = (L, f) => L.reduce((a, x) => a + f(x), 0), aberto = x => Math.max(0, num(x.amount) - num(x.paidAmount));
  const pagar = doMes.filter(x => x.type === "saida" && finStatus(x) !== "pago"), pago = doMes.filter(x => x.type === "saida" && finStatus(x) === "pago");
  const receber = doMes.filter(x => x.type === "entrada" && finStatus(x) !== "pago"), recebido = doMes.filter(x => x.type === "entrada" && finStatus(x) === "pago");
  const venc = fin.filter(x => finStatus(x) !== "pago" && x.dueDate && x.dueDate < hoje);
  const k = (l, v, n, cls = "") => `<div class="osx-calr-k ${cls}"><span>${l}</span><b>${brl(v)}</b><small>${n} conta(s)</small></div>`;
  return `<div class="osx-calr">${k("A pagar no mês", s(pagar, aberto), pagar.length)}${k("Pago no mês", s(pago, x => num(x.paidAmount) || num(x.amount)), pago.length, "ok")}${k("A receber no mês", s(receber, aberto), receber.length)}${k("Recebido no mês", s(recebido, x => num(x.paidAmount) || num(x.amount)), recebido.length, "ok")}${venc.length ? k("Vencidas (todas)", s(venc, aberto), venc.length, "late") : ""}</div>`; }
A.osxCalF = d => { const F = calF(); F[d.k] = !F[d.k]; render(); };
A.osxCalFinOpen = d => { const t = byId("finance", d.id); if (!t) return; if (finEd() && typeof financeModal === "function") financeModal(t); else { UI.financeTab = "lancamentos"; setView("financeiro"); } };
A.osxCalFinPay = d => { const x = byId("finance", d.id); if (!x || !finEd()) return; const falta = Math.max(0, num(x.amount) - num(x.paidAmount)); if (!falta) return toast("Este lançamento já está quitado.");
  if (x.valorConfirmar) return toast("Valor a confirmar: abra o lançamento, informe o valor real e salve antes de dar baixa.");
  confirmBox(`Dar baixa em <b>${esc(x.description || "lançamento")}</b>: ${x.type === "entrada" ? "recebido" : "pago"} ${brl(num(x.amount))} hoje (${fmt(todayISO())})?<br><small>Para outra data, valor parcial ou comprovante, use "Abrir / editar".</small>`, () => {
    const n = { ...x, paidAmount: num(x.amount), paidDate: todayISO(), updatedAt: nowISO() }; const msg = W.clientCheck ? W.clientCheck("finance", x, n) : ""; if (msg) return toast(msg);
    Store.put("finance", n); toast("Baixa registrada."); render(); }, "Dar baixa"); };
A.osxCalDay = d => { UI.calD = d.k; render(); if (!wide()) setTimeout(() => document.querySelector(".osx-cal-day")?.scrollIntoView({ behavior: "smooth", block: "start" }), 30); };
C.osxAtvProg = el => { putAtv(el.dataset.id, n => { n[el.dataset.k] = el.value; }); };

/* ---------- solicitações ---------- */
const SOL_ST = [["aberta", "Aberta"], ["atendimento", "Em atendimento"], ["aguardando", "Aguardando informação"], ["concluida", "Concluída"]];
const SOL_CATS = [["material", "Material ou ferramenta"], ["equipamento", "Equipamento ou manutenção"], ["seguranca", "Segurança e EPI"], ["os", "Dúvida sobre O.S. ou atividade"], ["rh", "RH e pessoal"], ["reembolso", "Reembolso ou despesa"], ["sistema", "Acesso ao sistema"], ["outro", "Outro"]];
const SOL_TIPO = { complemento: "Complemento do solicitante", resposta: "Resposta da equipe", interna: "Anotação interna (só a equipe vê)", pedido_info: "Pedido de complemento", situacao: "Situação" };
const solMsgs = id => live(S.solicMsg || []).filter(m => m.solicId === id).sort((a, b) => String(a.at || a.createdAt).localeCompare(String(b.at || b.createdAt)));
const solDocs = id => live(S.docs).filter(d => d.reference === "solic:" + id);
const solLast = s => solMsgs(s.id).filter(m => m.tipo !== "situacao").pop();
const solPill = st => `<span class="osx-sit osx-sol-${esc(st)}">${esc(label(SOL_ST, st))}</span>`;
const solHora = at => { const d = new Date(at); return isNaN(d) ? "" : d.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }); };
// novidades: para o solicitante, mensagens da equipe (não internas) depois da última leitura; para a equipe, mensagens do solicitante
function solUnreadMine() { const eu = me(); return live(S.solic || []).filter(s => lc(s.autor) === eu && s.status !== "concluida_lida" && solMsgs(s.id).some(m => lc(m.autor) !== eu && m.tipo !== "interna" && String(m.at) > String(s.lidoAutorEm || ""))); }
function solNovasEquipe() { return live(S.solic || []).filter(s => s.status !== "concluida" && (!s.lidoEquipeEm || solMsgs(s.id).some(m => lc(m.autor) === lc(s.autor) && String(m.at) > String(s.lidoEquipeEm)))); }
function solVinculoTxt(s) { const a = s.atvId && byId("osAtv", s.atvId), o = byId("sos", s.osId || a?.osId); return o ? `${o.numero}${a ? " · " + (a.titulo || "atividade") : ""}` : s.osNumero ? s.osNumero + (s.atvTitulo ? " · " + s.atvTitulo : "") : ""; }
function vSolicitacoes() {
  const eu = me(), L = live(S.solic || []).filter(s => lc(s.autor) === eu).sort((a, b) => String(b.ultimaMsgEm || b.abertaEm || b.createdAt).localeCompare(String(a.ultimaMsgEm || a.abertaEm || a.createdAt)));
  const unread = new Set(solUnreadMine().map(s => s.id));
  return `<div class="ph"><div><h1>Minhas solicitações</h1><div class="sub">Pedidos à equipe: material, dúvidas, equipamento, reembolso e outros. Você acompanha a situação e as respostas aqui.</div></div><span class="sp"></span><button class="btn primary" data-a="osxSolNew">${ic("plus")}Nova solicitação</button></div>${areaTabs("solicitacoes")}
   ${L.length ? `<div class="osx-list">${L.map(s => `<button type="button" class="osx-card ${unread.has(s.id) ? "osx-sol-new" : ""}" data-a="osxSolOpen" data-id="${esc(s.id)}"><div class="osx-card-top"><b>${esc(s.assunto)}</b>${solPill(s.status)}${unread.has(s.id) ? `<span class="osx-mod osx-new">Nova resposta</span>` : ""}</div><div class="osx-card-m"><span>${esc(label(SOL_CATS, s.categoria) || "")}</span><span>Aberta em ${solHora(s.abertaEm || s.createdAt)}</span>${solVinculoTxt(s) ? `<span>${esc(solVinculoTxt(s))}</span>` : ""}</div></button>`).join("")}</div>`
     : emptyBox("Você ainda não abriu solicitações. Use \"Nova solicitação\" para pedir algo à equipe, com ou sem O.S. vinculada.")}`;
}
function vCaixa() {
  if (!solStaff()) return emptyBox("Sem permissão para a Caixa de solicitações.");
  const tab = UI.solTab || "abertas", q = (UI.solQ || "").toLowerCase(), novas = new Set(solNovasEquipe().map(s => s.id));
  const F = { abertas: s => s.status === "aberta" || s.status === "atendimento", aguardando: s => s.status === "aguardando", concluidas: s => s.status === "concluida", todas: () => true };
  const all = live(S.solic || []), L = all.filter(F[tab] || F.todas).filter(s => !q || [s.assunto, s.descricao, s.autorNome, s.autor, solVinculoTxt(s)].join(" ").toLowerCase().includes(q)).sort((a, b) => (novas.has(b.id) - novas.has(a.id)) || String(b.ultimaMsgEm || b.abertaEm || "").localeCompare(String(a.ultimaMsgEm || a.abertaEm || "")));
  return `<div class="ph"><div><h1>Caixa de solicitações</h1><div class="sub">Pedidos enviados pelos colaboradores. Responda, peça complemento, registre anotações internas e encerre.</div></div></div>${areaTabs("caixa")}
   <div class="tabs">${[["abertas", "Em aberto"], ["aguardando", "Aguardando informação"], ["concluidas", "Concluídas"], ["todas", "Todas"]].map(([k, l]) => `<button class="${tab === k ? "on" : ""}" data-a="osxSolTab" data-k="${k}">${l} <span class="muted">${all.filter(F[k]).length}</span></button>`).join("")}</div>
   <div class="osx-filters"><input class="in" placeholder="Buscar assunto, solicitante ou O.S.…" value="${esc(UI.solQ || "")}" data-c="osxSolQ"></div>
   ${L.length ? `<div class="tbwrap"><table class="tb"><thead><tr><th>Solicitante</th><th>Aberta em</th><th>Assunto</th><th>Categoria</th><th>Situação</th><th>O.S.</th><th>Última mensagem</th></tr></thead><tbody>
   ${L.map(s => { const u = solLast(s); return `<tr class="${novas.has(s.id) ? "osx-sol-newrow" : ""}"><td>${esc(s.autorNome || nameOf(s.autor))}</td><td>${solHora(s.abertaEm || s.createdAt)}</td><td><a href="#" data-a="osxSolOpen" data-id="${esc(s.id)}" style="color:var(--ink);font-weight:600">${esc(s.assunto)}</a>${novas.has(s.id) ? ` <span class="osx-mod osx-new">Novo</span>` : ""}</td><td>${esc(label(SOL_CATS, s.categoria) || "")}</td><td>${solPill(s.status)}</td><td>${s.osId || s.atvId ? esc(solVinculoTxt(s)) : `<span class="muted">sem O.S.</span>`}</td><td>${u ? `${esc(u.autorNome || nameOf(u.autor))} · ${solHora(u.at)}` : "—"}</td></tr>`; }).join("")}</tbody></table></div>`
     : emptyBox("Nenhuma solicitação nesta lista.")}`;
}
function vSolic() {
  const s = byId("solic", UI.id), eu = me();
  if (!s) return emptyBox("Solicitação não encontrada ou sem acesso.", `<button class="btn" data-a="nav" data-v="${solStaff() ? "caixa" : "solicitacoes"}">Voltar</button>`);
  const dono = lc(s.autor) === eu, agent = solAgent(), staff = solStaff();
  // marca como lida (o solicitante e quem atende registram a leitura no próprio pedido)
  setTimeout(() => { const cur = byId("solic", s.id); if (!cur) return; const k = dono && !agent ? "lidoAutorEm" : agent ? "lidoEquipeEm" : ""; if (!k) return;
    const last = solMsgs(s.id).filter(m => lc(m.autor) !== eu && m.tipo !== (dono ? "interna" : "")).map(m => String(m.at)).sort().pop() || "";
    if (k === "lidoEquipeEm" && cur.lidoEquipeEm && last <= cur.lidoEquipeEm) return; if (k === "lidoAutorEm" && (!last || last <= String(cur.lidoAutorEm || ""))) return;
    const n = clean(cur); n[k] = nowISO(); if (!W.clientCheck("solic", clean(cur), n)) { W.quiet = true; try { Store.put("solic", n); } finally { W.quiet = false; } } }, 50);
  const M = solMsgs(s.id).filter(m => staff || m.tipo !== "interna"), D = solDocs(s.id), aberta = s.status !== "concluida";
  const a = s.atvId && byId("osAtv", s.atvId), o = byId("sos", s.osId || a?.osId);
  const vinc = o || a ? `${a ? `<button type="button" class="link-btn" data-a="osxOpen" data-id="${esc(a.id)}">${esc(solVinculoTxt(s))}</button>` : isMgr() ? `<button type="button" class="link-btn" data-a="openOS" data-id="${esc(o.id)}">${esc(o.numero)}</button>` : esc(o.numero)}` : s.osNumero ? esc(s.osNumero) : "Sem O.S. vinculada";
  const msg = m => `<li class="osx-sol-m osx-sol-${esc(m.tipo)}"><div class="osx-sol-mh"><b>${esc(m.autorNome || nameOf(m.autor))}</b><span class="muted">${esc(SOL_TIPO[m.tipo] || m.tipo)} · ${solHora(m.at || m.createdAt)}</span></div>${m.tipo === "situacao" ? `<div>${m.de ? `${esc(label(SOL_ST, m.de))} → ` : ""}<b>${esc(label(SOL_ST, m.para))}</b></div>` : `<div class="osx-sol-txt">${esc(m.texto || "").replace(/\n/g, "<br>")}</div>`}</li>`;
  const voltar = `<div class="row" style="margin-bottom:6px"><button class="btn sm ghost" data-a="nav" data-v="${staff ? "caixa" : "solicitacoes"}">${ic("left")}${staff ? "Caixa de solicitações" : "Minhas solicitações"}</button></div>`;
  const acoesEquipe = agent ? `<section class="sec"><h2>Atender</h2><textarea class="in" id="osxSolTxt" rows="3" placeholder="Escreva a resposta, o pedido de complemento ou a anotação interna"></textarea>
     <div class="row osx-sol-acts"><button class="btn primary" data-a="osxSolSend" data-k="resposta" data-id="${esc(s.id)}">Responder ao colaborador</button><button class="btn" data-a="osxSolSend" data-k="pedido_info" data-id="${esc(s.id)}">Pedir complemento</button><button class="btn" data-a="osxSolSend" data-k="interna" data-id="${esc(s.id)}">🔒 Anotação interna</button><span class="sp"></span>
     <label class="f" style="min-width:190px">Situação<select class="in" data-c="osxSolSt" data-id="${esc(s.id)}">${opts(SOL_ST, s.status)}</select></label>${aberta ? `<button class="btn" data-a="osxSolClose" data-id="${esc(s.id)}">Encerrar</button>` : ""}</div>
     <div class="muted">A anotação interna fica só para a equipe da Caixa de solicitações; o colaborador não a recebe.</div></section>` : "";
  const acoesDono = dono && !agent ? (aberta ? `<section class="sec"><h2>${s.status === "aguardando" ? "Complementar o pedido (a equipe pediu mais informações)" : "Complementar o pedido"}</h2><textarea class="in" id="osxSolTxt" rows="3" placeholder="Escreva o complemento"></textarea>
     <label class="f">Anexos (opcional)<input class="in" type="file" id="osxSolFiles" multiple accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.txt"></label>
     <div class="row osx-sol-acts"><button class="btn primary" data-a="osxSolSend" data-k="complemento" data-id="${esc(s.id)}">Enviar complemento</button></div></section>` : `<div class="muted">Solicitação concluída. Se precisar de algo mais, abra uma nova solicitação.</div>`) : "";
  return `${voltar}<div class="ph"><div><h1>${esc(s.assunto)}</h1><div class="row" style="margin-top:6px;gap:8px;flex-wrap:wrap">${solPill(s.status)}<span class="chip">${esc(label(SOL_CATS, s.categoria) || "Sem categoria")}</span><span class="chip">${esc(s.autorNome || nameOf(s.autor))}</span><span class="muted">Aberta em ${solHora(s.abertaEm || s.createdAt)}</span></div></div></div>
   <section class="sec"><h2>Pedido</h2><div class="osx-kv"><div><span>Vínculo</span><b>${vinc}</b></div></div><div class="osx-sol-txt" style="margin-top:8px">${esc(s.descricao || "").replace(/\n/g, "<br>")}</div>
    ${D.length ? `<h3 style="margin-top:10px">Anexos</h3><div class="osx-sol-docs">${D.map(d => `<button type="button" class="chip" data-a="osxSolDoc" data-id="${esc(d.id)}">📎 ${esc(d.fileName || "arquivo")}${d.pendingUpload ? " (enviando…)" : ""}</button>`).join(" ")}</div>` : ""}</section>
   <section class="sec"><h2>Histórico</h2><ul class="osx-sol-tl">${M.map(msg).join("") || `<li class="muted">Sem mensagens.</li>`}</ul></section>${acoesEquipe}${acoesDono}`;
}
async function solAttach(id, files) { let n = 0; for (const f of files || []) { try { const d = await OneDriveSync.uploadDocument(f, "Solicitações", "solic:" + id); Store.put("docs", { ...d, createdAt: nowISO(), uploadedBy: me() }); n++; } catch (e) { toast(e.message || "Falha ao anexar " + f.name); } } return n; }
function solMsgPut(s, tipo, texto) { const m = { id: uid(), solicId: s.id, solicAutor: s.autor, tipo, texto, autor: me(), autorNome: W.me?.name || me(), at: nowISO(), createdAt: nowISO() }; const e = W.clientCheck("solicMsg", null, m); if (e) { toast(e); return null; } Store.put("solicMsg", m); return m; }
function solSet(s, fn) { const cur = byId("solic", s.id), n = clean(cur); fn(n); const e = W.clientCheck("solic", clean(cur), n); if (e) { toast(e); return false; } Store.put("solic", n); return true; }
A.osxSolNew = () => {
  const L = myAtvs().filter(a => a.situacao !== "finalizada"), osIds = [...new Set(myAtvs().map(a => a.osId))].concat(live(S.sos).filter(o => osResp(o) === me()).map(o => o.id));
  const vinc = [...L.map(a => ["atv:" + a.id, `${osOf(a)?.numero || "O.S."} · ${a.titulo || "atividade"}`]), ...[...new Set(osIds)].map(id => byId("sos", id)).filter(Boolean).map(o => ["os:" + o.id, `${o.numero} (O.S. inteira) · ${clientName(o)}`])];
  formModal("solnew", { title: "Nova solicitação", ok: "Enviar solicitação",
    body: `${fIn("assunto", "Assunto", "")}${fSel("categoria", "Categoria", SOL_CATS, "material")}${fTa("descricao", "Descrição", "", 4)}
      <label class="f">Vincular a uma atividade ou O.S. (opcional)<select class="in" name="vinculo"><option value="">Sem O.S. vinculada</option>${vinc.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join("")}</select></label>
      <label class="f">Anexos (opcional)<input class="in" type="file" id="osxSolNewFiles" multiple accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.txt"></label>`,
    onSubmit: f => {
      if (!f.assunto.trim() || !f.descricao.trim()) { toast("Informe assunto e descrição."); return false; }
      const [k, vid] = String(f.vinculo || "").split(":"), a = k === "atv" ? byId("osAtv", vid) : null, o = k === "os" ? byId("sos", vid) : a ? osOf(a) : null;
      const s = { id: uid(), autor: me(), autorNome: W.me?.name || me(), assunto: f.assunto.trim(), categoria: f.categoria, descricao: f.descricao.trim(), atvId: a?.id || "", atvTitulo: a?.titulo || "", osId: k === "os" ? o?.id || "" : "", osNumero: o?.numero || "", status: "aberta", abertaEm: nowISO(), ultimaMsgEm: nowISO(), ultimaMsgDe: me(), createdAt: nowISO() };
      const e = W.clientCheck("solic", null, s); if (e) { toast(e); return false; }
      const files = [...(document.getElementById("osxSolNewFiles")?.files || [])];
      Store.put("solic", s); dropDraft("solnew"); solAttach(s.id, files).then(n => { toast(`Solicitação enviada${n ? ` com ${n} anexo(s)` : ""}.`); setView("solic", s.id); });
    } });
};
A.osxSolOpen = (d, el, e) => { e?.preventDefault?.(); setView("solic", d.id); };
A.osxSolTab = d => { UI.solTab = d.k; render(); };
C.osxSolQ = el => { UI.solQ = el.value; render(); };
A.osxSolDoc = d => W.openDoc ? W.openDoc(d.id) : toast("Abra pelo menu Documentos.");
A.osxSolSend = async d => {
  const s = byId("solic", d.id), txt = (document.getElementById("osxSolTxt")?.value || "").trim(); if (!s) return;
  if (!txt) return toast(d.k === "interna" ? "Escreva a anotação." : "Escreva a mensagem.");
  const files = d.k === "complemento" ? [...(document.getElementById("osxSolFiles")?.files || [])] : [];
  if (!solMsgPut(s, d.k, txt)) return;
  const novo = d.k === "pedido_info" ? "aguardando" : d.k === "resposta" && s.status === "aberta" ? "atendimento" : d.k === "complemento" && s.status === "aguardando" ? "atendimento" : s.status;
  solSet(s, n => { n.status = novo; if (d.k !== "interna") { n.ultimaMsgEm = nowISO(); n.ultimaMsgDe = me(); } if (solAgent() && !n.atendente) { n.atendente = me(); n.atendenteNome = W.me?.name || me(); } if (solAgent()) n.lidoEquipeEm = nowISO(); });
  const nf = files.length ? await solAttach(s.id, files) : 0;
  toast({ resposta: "Resposta enviada ao colaborador.", pedido_info: "Pedido de complemento enviado; situação: Aguardando informação.", interna: "Anotação interna registrada (só a equipe vê).", complemento: `Complemento enviado${nf ? ` com ${nf} anexo(s)` : ""}.` }[d.k]); render();
};
C.osxSolSt = el => { const s = byId("solic", el.dataset.id); if (s && el.value !== s.status) { solSet(s, n => { n.status = el.value; }); toast(`Situação: ${label(SOL_ST, el.value)}.`); render(); } };
A.osxSolClose = d => { const s = byId("solic", d.id); if (!s) return; modal({ title: "Encerrar solicitação", ok: "Encerrar", body: `${fTa("texto", "Mensagem final ao colaborador (opcional)", "", 3)}`, onSubmit: f => { if (f.texto.trim()) solMsgPut(s, "resposta", f.texto.trim()); solSet(s, n => { n.status = "concluida"; n.lidoEquipeEm = nowISO(); if (f.texto.trim()) { n.ultimaMsgEm = nowISO(); n.ultimaMsgDe = me(); } }); toast("Solicitação concluída."); setTimeout(render, 30); } }); };
// espelho das regras do servidor para solicitações
const SOL_OWNER_FIELDS = ["lidoAutorEm", "ultimaMsgEm", "ultimaMsgDe"], SOL_STAFF_FIELDS = ["status", "lidoEquipeEm", "atendente", "atendenteNome", "ultimaMsgEm", "ultimaMsgDe", "categoria"];
const _osCheck = W.osCheck;
W.osCheck = (c, o, n) => {
  if (c === "solicMsg") { if (o) return "O histórico da solicitação não pode ser alterado."; if (!n) return null; const s = byId("solic", n.solicId); if (!s) return "Solicitação não encontrada.";
    if (n.tipo === "complemento") return lc(s.autor) === me() || solAgent() ? null : "Só o solicitante complementa o pedido."; return solAgent() ? null : "Sem permissão para atender solicitações."; }
  if (c === "solic") { if (!n || (n.deletedAt && !(o && o.deletedAt))) return "Solicitações não são excluídas; encerre como concluída.";
    if (!o) return lc(n.autor) === me() ? null : "A solicitação deve ser aberta em seu nome.";
    const allowed = solAgent() ? SOL_STAFF_FIELDS : lc(o.autor) === me() ? SOL_OWNER_FIELDS.concat(o.status === "aguardando" ? ["status"] : []) : [];
    for (const k of new Set([...Object.keys(o), ...Object.keys(n)])) { if (k === "id" || k === "updatedAt" || same(o[k], n[k])) continue; if (!allowed.includes(k)) return "Sem permissão para alterar esta solicitação."; }
    return null; }
  if (c === "docs" && String((n || o)?.reference || "").startsWith("solic:")) { const s = byId("solic", String((n || o).reference).slice(6)); if (!n || (n.deletedAt && !(o && o.deletedAt))) return "Anexos de solicitações não são apagados."; return s && (lc(s.autor) === me() || solAgent()) ? null : "Sem permissão para anexar nesta solicitação."; }
  return _osCheck(c, o, n);
};
HASH.calendario = "calendario"; HASH.solicitacoes = "solicitacoes"; HASH.caixa = "caixa"; DETAIL.solic = "solic-";
/* ================= Meu painel (colaborador) e pedidos ao almoxarifado (1.5.0) ================= */
// colaborador: sem gestão de O.S. e sem módulos com indicadores da empresa
const isColab = () => !W.isAdmin() && !isMgr() && ["financeiro", "relatorios", "crm", "vendas", "orcamentos", "compras", "estoque"].every(m => W.level(m) < 1);
const reqStaff = () => W.isAdmin() || W.level("estoque") >= 1 || isMgr(), reqAgent = () => W.isAdmin() || W.level("estoque") >= 2;
const REQ_ST = [["pendente", "Pendente"], ["separando", "Em separação"], ["parcial", "Entregue em parte"], ["entregue", "Entregue"], ["recusada", "Recusada"], ["cancelada", "Cancelada"]];
const REQ_OPEN = ["pendente", "separando", "parcial"];
const reqPill = st => `<span class="osx-sit osx-req-${esc(st)}">${esc(label(REQ_ST, st))}</span>`;
const reqFalta = l => r2(num(l.qtd) - num(l.qtdEntregue));
const mapsUrl = t => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(t)}`;
function ondeHTML(o, full) {
  if (!o) return "";
  const mod = o.modalidade || "campo", lugar = mod === "galpao" ? "No galpão" + (o.setor ? " · " + o.setor : "") : (o.local || "Local a confirmar");
  return `<div class="osx-onde osx-onde-${esc(mod)}"><span class="osx-mod osx-m-${esc(mod)}">${esc(modalLabel(o))}</span><b>📍 ${esc(lugar)}</b>${mod !== "galpao" && o.local ? ` <a href="${mapsUrl(o.local)}" target="_blank" rel="noopener" class="link-btn" data-stop="1">Abrir no mapa</a>` : ""}${full && o.contato ? `<span class="muted">Contato: ${esc(o.contato)}${o.contatoTelefone ? ` · <a href="tel:${esc(digits(o.contatoTelefone))}" class="link-btn">${esc(o.contatoTelefone)}</a>` : ""}</span>` : ""}</div>`;
}
function vMeuPainel() {
  const hoje = todayISO(), sem = addDays(hoje, 7), L = myAtvs().filter(a => a.situacao !== "finalizada");
  const atras = L.filter(a => a.prazo && a.prazo < hoje), atrasIds = new Set(atras.map(a => a.id));
  const doDia = L.filter(a => atvProg(a) === hoje && !atrasIds.has(a.id)), prox = L.filter(a => atvProg(a) > hoje && atvProg(a) <= sem && !atrasIds.has(a.id)).sort((a, b) => atvProg(a).localeCompare(atvProg(b)));
  const semData = L.filter(a => !atvProg(a) && !atrasIds.has(a.id)), passadas = L.filter(a => atvProg(a) && atvProg(a) < hoje && !atrasIds.has(a.id));
  const card = a => { const o = osOf(a); return `<div class="osx-mp-card"><button type="button" class="osx-mp-open" data-a="osxOpen" data-id="${esc(a.id)}"><div class="osx-card-top"><b>${esc(o?.numero || "O.S.")}</b>${sitPill(a.situacao)}${atvProg(a) ? `<span class="muted">📆 ${fmt(atvProg(a))}</span>` : ""}${a.prazo ? `<span class="${a.prazo < hoje ? "osx-warn" : "muted"}">prazo ${fmt(a.prazo)}</span>` : ""}</div><div class="osx-card-t">${esc(a.titulo || "Atividade")}</div><div class="muted">${esc(clientName(o))}</div></button>${ondeHTML(o, true)}</div>`; };
  const bloco = (t, L2, vazio) => `<section class="sec"><h2>${t} <span class="muted">${L2.length || ""}</span></h2>${L2.length ? `<div class="osx-mp-list">${L2.map(card).join("")}</div>` : `<div class="muted">${vazio}</div>`}</section>`;
  const reqs = live(S.reqs || []).filter(r => lc(r.autor) === me()).sort((a, b) => String(b.criadoEm || b.createdAt).localeCompare(String(a.criadoEm || a.createdAt))).slice(0, 4);
  const nS = solUnreadMine().length, emPoder = live(S.osAtv).filter(a => isOwner(a)).flatMap(a => a.materiais || []).filter(m => matPoder(m) > 1e-9).length;
  return `<div class="ph"><div><h1>Olá, ${esc((W.me?.name || "").split(" ")[0] || "colaborador")}</h1><div class="sub">${fmt(hoje)} · suas atividades, onde vai ser o serviço e seus pedidos.</div></div></div>${areaTabs("painel")}
   <div class="osx-mp-acts"><button class="btn primary" data-a="osxReqNew">📦 Pedir material ao almoxarifado</button><button class="btn" data-a="nav" data-v="calendario">📆 Abrir agenda</button><button class="btn" data-a="nav" data-v="solicitacoes">💬 Solicitações${nS ? ` <span class="cnt">${nS}</span>` : ""}</button>${emPoder ? `<button class="btn" data-a="osxGoMat">🧰 Materiais em meu poder (${emPoder})</button>` : ""}</div>
   ${atras.length ? bloco("⚠️ Atrasadas", atras, "") : ""}${bloco("Hoje", doDia, "Nenhuma atividade programada para hoje.")}${bloco("Próximos 7 dias", prox, "Nada programado para os próximos dias.")}
   ${passadas.length ? bloco("Programadas em dias anteriores e ainda abertas", passadas, "") : ""}${semData.length ? bloco("Sem data programada", semData, "") : ""}
   <section class="sec"><h2>Meus pedidos de material<span class="sp"></span><button class="btn sm ghost" data-a="nav" data-v="pedidos">Ver todos</button></h2>${reqs.length ? reqs.map(reqLine).join("") : `<div class="muted">Nenhum pedido. Use "Pedir material ao almoxarifado" para retirar peças, insumos ou ferramentas.</div>`}</section>`;
}
A.osxGoMat = () => { UI.oq = { sit: "abertas", mod: "", resp: "", osResp: "", prazo: "", q: "", ...(UI.oq || {}), tab: "mat" }; setView("atividades"); };
function reqLine(r) { return `<button type="button" class="osx-req-line" data-a="osxReqOpen" data-id="${esc(r.id)}"><span><b>${esc(r.numero)}</b> ${reqPill(r.status)}</span><span class="muted">${esc(r.destino || "")}</span><span class="muted">${(r.itens || []).map(l => `${fmtQ(l.qtd)} ${esc(l.unidade || "")} ${esc(l.nome || l.codigo || "")}`).join(" · ")}</span></button>`; }
function reqDestinos(prefAtv) {
  const L = myAtvs().filter(a => a.situacao !== "finalizada" && (a.situacao || "afazer") !== "revisao");
  return [...L.map(a => { const o = osOf(a); return ["atv:" + a.id, `${o?.numero || "O.S."} · ${a.titulo || "atividade"} — ${o?.modalidade === "galpao" ? "galpão" : o?.local || clientName(o)}`]; }), ["galpao", "Galpão (uso interno, sem O.S.)"], ["outro", "Outro destino (descrever)"]];
}
A.osxReqNew = d => {
  const its = live(S.items).filter(i => i.controlaEstoque && !i.deletedAt).sort((a, b) => String(a.codigo).localeCompare(String(b.codigo)));
  if (!its.length) return toast("Nenhum item com controle de estoque cadastrado. Peça ao almoxarifado para cadastrar os itens.");
  const dest = reqDestinos(), pre = d?.id ? "atv:" + d.id : dest[0]?.[0];
  const txt = i => `${i.codigo} — ${i.nome}`, map = new Map(its.map(i => [txt(i).toLowerCase(), i]));
  modal({ title: "Pedir material ao almoxarifado", ok: "Enviar pedido",
    body: `<label class="f">Para onde vai o material<select class="in" name="destino" id="osxReqDest">${dest.map(([v, l]) => `<option value="${esc(v)}" ${v === pre ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></label>
      <div id="osxReqOutro" hidden>${fIn("destinoTxt", "Descreva o destino", "")}</div>
      <datalist id="osxReqItens">${its.map(i => `<option value="${esc(txt(i))}"></option>`).join("")}</datalist>
      <div class="f"><span>Itens</span><div id="osxReqRows"></div><button type="button" class="btn sm" id="osxReqAdd">${ic("plus")}Adicionar item</button></div>
      <div class="osx-g2">${fIn("precisaEm", "Preciso para", todayISO(), "date")}${fIn("obs", "Observação (opcional)", "")}</div>`,
    onSubmit: f => {
      const rows = [...document.querySelectorAll("#osxReqRows .osx-req-row")].map(r => ({ it: map.get(r.querySelector("input[list]").value.trim().toLowerCase()), raw: r.querySelector("input[list]").value.trim(), q: num(r.querySelector("input[type=number]").value) })).filter(x => x.raw || x.q);
      if (!rows.length) { toast("Inclua ao menos um item."); return false; }
      const bad = rows.find(x => !x.it); if (bad) { toast(`Escolha o item da lista: "${bad.raw || "item em branco"}".`); return false; }
      if (rows.some(x => !(x.q > 0))) { toast("Informe a quantidade de cada item."); return false; }
      const [k, id] = String(f.destino).split(":"), a = k === "atv" ? byId("osAtv", id) : null, o = a ? osOf(a) : null;
      if (k === "outro" && !String(f.destinoTxt || "").trim()) { toast("Descreva o destino."); return false; }
      const destino = a ? `${o?.numero || ""} · ${a.titulo || ""} — ${o?.modalidade === "galpao" ? "galpão" : (o?.local || clientName(o))}` : k === "galpao" ? "Galpão (uso interno)" + (f.destinoTxt ? " · " + f.destinoTxt.trim() : "") : String(f.destinoTxt).trim();
      const r = { id: uid(), numero: `REQ-${todayISO().replace(/-/g, "").slice(2)}-${uid().slice(-4).toUpperCase()}`, autor: me(), autorNome: W.me?.name || me(), destinoTipo: a ? "atividade" : k, atvId: a?.id || "", atvTitulo: a?.titulo || "", osId: o?.id || "", osNumero: o?.numero || "", modalidade: o?.modalidade || "", destino, precisaEm: f.precisaEm, obs: String(f.obs || "").trim(),
        itens: rows.map(x => ({ id: uid(), itemId: x.it.id, codigo: x.it.codigo, nome: x.it.nome, unidade: x.it.unidade || "", controle: x.it.controle || "", qtd: x.q, qtdEntregue: 0 })), entregas: [], status: "pendente", createdAt: nowISO() };
      const e = W.clientCheck("reqs", null, r); if (e) { toast(e); return false; }
      Store.put("reqs", r); toast(`Pedido ${r.numero} enviado ao almoxarifado.`); setTimeout(() => setView("pedido", r.id), 30);
    } });
  const box = document.getElementById("osxReqRows"), add = () => { box.insertAdjacentHTML("beforeend", `<div class="osx-req-row"><input class="in" list="osxReqItens" placeholder="Código ou nome do item" aria-label="Item"><input class="in" type="number" min="0" step="any" inputmode="decimal" placeholder="Qtd" aria-label="Quantidade"><span class="muted osx-req-un"></span><button type="button" class="btn sm ghost" aria-label="Remover item">${ic("x")}</button></div>`); };
  box.addEventListener("click", e => { const b = e.target.closest("button"); if (b) b.closest(".osx-req-row").remove(); });
  box.addEventListener("input", e => { const r = e.target.closest(".osx-req-row"), it = map.get(r.querySelector("input[list]").value.trim().toLowerCase()); r.querySelector(".osx-req-un").textContent = it ? it.unidade || "" : ""; });
  document.getElementById("osxReqAdd").addEventListener("click", add); add();
  const sel = document.getElementById("osxReqDest"), outro = document.getElementById("osxReqOutro"), sync = () => { outro.hidden = !(sel.value === "outro" || sel.value === "galpao"); outro.querySelector("label").firstChild.textContent = sel.value === "galpao" ? "Setor ou finalidade (opcional)" : "Descreva o destino"; };
  sel.addEventListener("change", sync); sync();
};
function vPedidos() {
  const L = live(S.reqs || []).filter(r => lc(r.autor) === me()).sort((a, b) => String(b.criadoEm || b.createdAt).localeCompare(String(a.criadoEm || a.createdAt)));
  return `<div class="ph"><div><h1>Meus pedidos de material</h1><div class="sub">Peças, insumos e ferramentas pedidos ao almoxarifado, com o destino de cada um.</div></div><span class="sp"></span><button class="btn primary" data-a="osxReqNew">${ic("plus")}Novo pedido</button></div>${areaTabs("pedidos")}
   ${L.length ? L.map(reqLine).join("") : emptyBox("Nenhum pedido ainda.")}`;
}
function vAlmox() {
  if (!reqStaff()) return vPedidos();
  const tab = UI.reqTab || "abertos", F = { abertos: r => REQ_OPEN.includes(r.status), entregues: r => r.status === "entregue", todos: () => true }, all = live(S.reqs || []);
  const L = all.filter(F[tab] || F.todos).sort((a, b) => String(a.precisaEm || "9").localeCompare(String(b.precisaEm || "9")) || String(a.criadoEm || "").localeCompare(String(b.criadoEm || "")));
  return `<div class="ph"><div><h1>Pedidos ao almoxarifado</h1><div class="sub">Pedidos de material dos colaboradores. Cada entrega dá saída no estoque com o destino (O.S., galpão ou outro).</div></div></div>
   <div class="tabs">${[["abertos", "Em aberto"], ["entregues", "Entregues"], ["todos", "Todos"]].map(([k, l]) => `<button class="${tab === k ? "on" : ""}" data-a="osxReqTab" data-k="${k}">${l} <span class="muted">${all.filter(F[k]).length}</span></button>`).join("")}</div>
   ${L.length ? L.map(reqCard).join("") : emptyBox("Nenhum pedido nesta lista.")}`;
}
function reqCard(r) {
  const ag = reqAgent(), open = REQ_OPEN.includes(r.status), hoje = todayISO(), urg = open && r.precisaEm && r.precisaEm <= hoje;
  return `<section class="sec osx-req ${urg ? "osx-req-urg" : ""}"><h2><a href="#" data-a="osxReqOpen" data-id="${esc(r.id)}" style="color:var(--ink)">${esc(r.numero)}</a> ${reqPill(r.status)}<span class="sp"></span><span class="muted" style="font-size:12.5px;font-weight:400">${esc(r.autorNome || nameOf(r.autor))} · ${solHora(r.criadoEm || r.createdAt)}${r.precisaEm ? ` · <span class="${urg ? "osx-warn" : ""}">para ${fmt(r.precisaEm)}</span>` : ""}</span></h2>
   <div class="muted">Destino: <b style="color:var(--ink)">${esc(r.destino || "")}</b>${r.obs ? ` · ${esc(r.obs)}` : ""}</div>
   <div class="tbwrap" style="border:0"><table class="tb"><thead><tr><th>Item</th><th class="num">Pedido</th><th class="num">Entregue</th><th class="num">Falta</th>${W.level("estoque") >= 1 || W.isAdmin() ? `<th class="num">Disponível</th>` : ""}</tr></thead><tbody>
   ${(r.itens || []).map(l => `<tr><td>${esc(l.codigo || "")} ${esc(l.nome || "")}</td><td class="num">${fmtQ(l.qtd)} ${esc(l.unidade || "")}</td><td class="num">${fmtQ(l.qtdEntregue)}</td><td class="num">${reqFalta(l) > 0 ? fmtQ(reqFalta(l)) : "—"}</td>${W.level("estoque") >= 1 || W.isAdmin() ? `<td class="num ${stockOf(l.itemId).disp < reqFalta(l) ? "osx-warn" : ""}">${fmtQ(stockOf(l.itemId).disp)}</td>` : ""}</tr>`).join("")}</tbody></table></div>
   ${ag && open ? `<div class="row" style="gap:8px;flex-wrap:wrap">${r.status === "pendente" ? `<button class="btn sm" data-a="osxReqSep" data-id="${esc(r.id)}">Em separação</button>` : ""}<button class="btn sm primary" data-a="osxReqDeliver" data-id="${esc(r.id)}">Entregar</button><button class="btn sm ghost" data-a="osxReqRefuse" data-id="${esc(r.id)}">Recusar</button></div>` : ""}</section>`;
}
function vPedido() {
  const r = byId("reqs", UI.id); if (!r) return emptyBox("Pedido não encontrado ou sem acesso.", `<button class="btn" data-a="nav" data-v="${reqStaff() ? "almoxarifado" : "pedidos"}">Voltar</button>`);
  const dono = lc(r.autor) === me();
  return `<div class="row" style="margin-bottom:6px"><button class="btn sm ghost" data-a="nav" data-v="${dono && !reqStaff() ? "pedidos" : "almoxarifado"}">${ic("left")}${dono && !reqStaff() ? "Meus pedidos" : "Pedidos ao almoxarifado"}</button></div>${reqCard(r)}
   ${(r.entregas || []).length ? `<section class="sec"><h2>Entregas</h2><ul class="osx-sol-tl">${r.entregas.map(e => `<li class="osx-sol-m"><div class="osx-sol-mh"><b>${esc(e.porNome || nameOf(e.por))}</b><span class="muted">${solHora(e.em)} · recebido por ${esc(e.recebidoPor || "")}</span></div><div>${(e.itens || []).map(x => { const l = (r.itens || []).find(y => y.id === x.lineId) || {}; return `${fmtQ(x.qtd)} ${esc(l.unidade || "")} ${esc(l.nome || "")}`; }).join(" · ")}${e.obs ? ` · ${esc(e.obs)}` : ""}</div></li>`).join("")}</ul></section>` : ""}
   ${(r.historico || []).length ? `<section class="sec"><h2>Situações</h2><ul class="osx-sol-tl">${r.historico.map(h => `<li class="muted">${solHora(h.em)} · ${esc(h.porNome || nameOf(h.por))}: ${h.de ? esc(label(REQ_ST, h.de)) + " → " : ""}<b>${esc(label(REQ_ST, h.para))}</b>${h.motivo ? " · " + esc(h.motivo) : ""}</li>`).join("")}</ul></section>` : ""}
   ${r.motivoRecusa ? `<div class="banner">Recusado: ${esc(r.motivoRecusa)}</div>` : ""}
   ${dono && r.status === "pendente" ? `<button class="btn" data-a="osxReqCancel" data-id="${esc(r.id)}">Cancelar pedido</button>` : ""}`;
}
function reqSet(r, fn) { const cur = byId("reqs", r.id), n = clean(cur); fn(n); const e = W.clientCheck("reqs", clean(cur), n); if (e) { toast(e); return null; } Store.put("reqs", n); return n; }
A.osxReqOpen = (d, el, e) => { e?.preventDefault?.(); setView("pedido", d.id); };
A.osxReqTab = d => { UI.reqTab = d.k; render(); };
A.osxReqSep = d => { const r = byId("reqs", d.id); if (r && reqSet(r, n => { n.status = "separando"; })) { toast("Pedido em separação."); render(); } };
A.osxReqCancel = d => { const r = byId("reqs", d.id); if (r) confirmBox(`Cancelar o pedido ${esc(r.numero)}?`, () => { if (reqSet(r, n => { n.status = "cancelada"; })) toast("Pedido cancelado."); }, "Cancelar pedido"); };
A.osxReqRefuse = d => { const r = byId("reqs", d.id); if (!r) return; modal({ title: `Recusar ${esc(r.numero)}`, ok: "Recusar", body: fTa("motivo", "Motivo (o colaborador verá)", "", 2), onSubmit: f => { if (!f.motivo.trim()) { toast("Informe o motivo."); return false; } if (reqSet(r, n => { n.status = "recusada"; n.motivoRecusa = f.motivo.trim(); })) toast("Pedido recusado."); } }); };
A.osxReqDeliver = d => {
  const r = byId("reqs", d.id); if (!r || !reqAgent()) return;
  const L = (r.itens || []).filter(l => reqFalta(l) > 0);
  modal({ title: `Entregar ${esc(r.numero)}`, ok: "Registrar entrega e dar saída",
    body: `<div class="muted">Destino: <b>${esc(r.destino)}</b>. Cada quantidade entregue sai do estoque com este destino${r.atvId ? " e entra nos materiais da atividade do colaborador (retirado), para ele registrar o que aplicou e o que devolveu" : ""}.</div>
      <div class="tbwrap" style="border:0"><table class="tb"><thead><tr><th>Item</th><th class="num">Falta</th><th class="num">Disponível</th><th class="num">Entregar agora</th></tr></thead><tbody>${L.map(l => { const disp = stockOf(l.itemId).disp; return `<tr><td>${esc(l.codigo)} ${esc(l.nome)}</td><td class="num">${fmtQ(reqFalta(l))} ${esc(l.unidade || "")}</td><td class="num ${disp < reqFalta(l) ? "osx-warn" : ""}">${fmtQ(disp)}</td><td class="num"><input class="in" style="max-width:110px" type="number" min="0" step="any" name="q_${esc(l.id)}" value="${Math.max(0, Math.min(reqFalta(l), disp))}"></td></tr>`; }).join("")}</tbody></table></div>
      <div class="osx-g2">${fIn("recebidoPor", "Recebido por", r.autorNome || nameOf(r.autor))}${fIn("obs", "Observação", "")}</div>`,
    onSubmit: f => {
      const ent = L.map(l => ({ l, q: num(f["q_" + l.id]) })).filter(x => x.q > 0);
      if (!ent.length) { toast("Informe ao menos uma quantidade."); return false; }
      const over = ent.find(x => x.q > reqFalta(x.l) + 1e-9); if (over) { toast(`${over.l.nome}: mais do que falta entregar.`); return false; }
      const sim = {}; for (const x of ent) { sim[x.l.itemId] = (sim[x.l.itemId] || 0) + x.q; if (sim[x.l.itemId] > stockOf(x.l.itemId).disp + 1e-9) { toast(`Saldo disponível insuficiente de ${x.l.nome}: há ${fmtQ(stockOf(x.l.itemId).disp)}.`); return false; } }
      const moves = [];
      for (const x of ent) {
        const mv = postMove({ tipo: "saida", linhas: [{ itemId: x.l.itemId, qtd: x.q }], origem: { tipo: "requisicao", id: r.id, numero: r.osNumero || r.numero, req: r.numero, osId: r.osId || "", atvId: r.atvId || "", linha: r.atvId ? `${r.atvId}:rq-${x.l.id}` : "", destino: r.destino, solicitante: r.autor, recebidoPor: f.recebidoPor.trim() }, obs: `${r.numero} · ${r.destino} · recebido por ${f.recebidoPor.trim() || nameOf(r.autor)}` });
        if (!mv) { toast(`Saída de ${x.l.nome} não lançada${moves.length ? "; as anteriores deste lote já foram lançadas e ficam registradas na entrega" : ""}.`); break; }
        moves.push({ x, mv });
      }
      if (!moves.length) return false;
      reqSet(r, n => { const done = new Map(moves.map(m => [m.x.l.id, m.x.q])); n.itens = n.itens.map(l => done.has(l.id) ? { ...l, qtdEntregue: r2(num(l.qtdEntregue) + done.get(l.id)) } : l);
        n.entregas = [...(n.entregas || []), { itens: moves.map(m => ({ lineId: m.x.l.id, qtd: m.x.q })), moveIds: moves.map(m => m.mv.id), moveNums: moves.map(m => m.mv.numero), recebidoPor: f.recebidoPor.trim(), obs: f.obs.trim() }];
        n.status = n.itens.every(l => reqFalta(l) <= 1e-9) ? "entregue" : "parcial"; });
      const a = r.atvId && byId("osAtv", r.atvId); if (a) syncReqMats(a);
      toast(`Entrega registrada: ${moves.map(m => m.mv.numero).join(", ")}.`); setTimeout(render, 30);
    } });
};
// materiais entregues pelo almoxarifado entram na atividade como "retirado do estoque" (já lançado, sem duplicar)
function syncReqMats(a) {
  if (!a) return; const can = isEd() || (isOwner(a) && SIT_OWNER_EDIT.includes(a.situacao || "afazer")); if (!can) return;
  const R = live(S.reqs || []).filter(r => r.atvId === a.id), add = [];
  R.forEach(r => (r.itens || []).forEach(l => { if (!(num(l.qtdEntregue) > 0)) return; const mid = "rq-" + l.id, ex = (a.materiais || []).find(m => m.id === mid);
    if (!ex || num(ex.qtdSaida) + 1e-9 < num(l.qtdEntregue)) add.push({ r, l, mid, ex }); }));
  if (!add.length) return;
  W.quiet = true; try { putAtv(a.id, n => { n.materiais = n.materiais || []; add.forEach(({ r, l, mid }) => { const i = n.materiais.findIndex(m => m.id === mid), it = byId("items", l.itemId);
    if (i >= 0) n.materiais[i] = { ...n.materiais[i], qtdSaida: num(l.qtdEntregue) };
    else n.materiais.push({ id: mid, item: l.nome || it?.nome || l.codigo, itemId: l.itemId, unidade: l.unidade || it?.unidade || "", data: todayISO(), origem: "betelmix", natureza: (l.controle || it?.controle) === "retornavel" ? "retornavel" : "consumivel", qtdSaida: num(l.qtdEntregue), qtdConsumida: "", qtdDevolvida: "", destino: "", obs: `Recebido do almoxarifado (${r.numero})`, responsavel: lc(a.responsavel), lancadoPor: "almoxarifado", reqId: r.id, reqNumero: r.numero }); }); }); } finally { W.quiet = false; }
}
// espelho das regras do servidor para pedidos
const _osCheck2 = W.osCheck;
W.osCheck = (c, o, n) => {
  if (c !== "reqs") return _osCheck2(c, o, n);
  if (!n || (n.deletedAt && !(o && o.deletedAt))) return "Pedidos de material não são excluídos; use cancelar ou recusar.";
  if (!o) return lc(n.autor) === me() ? null : "O pedido deve ser feito em seu nome.";
  if (reqAgent()) return null;
  if (lc(o.autor) !== me()) return "Sem permissão para este pedido.";
  return o.status === "pendente" && n.status === "cancelada" ? null : "Você só pode cancelar o pedido enquanto ele está pendente.";
};
HASH.pedidos = "pedidos"; HASH.almoxarifado = "almoxarifado"; DETAIL.pedido = "pedido-";

/* ================= Painel executivo por permissão (1.5.1) ================= */
// quem não é administrador vê no painel só as áreas dos módulos liberados para ele
function limitDash(html) {
  const L = m => W.level(m) >= 1, t = document.createElement("template"); t.innerHTML = html; const R = t.content;
  const sub = R.querySelector(".dx-title .sub"); if (sub) sub.textContent = "Indicadores das áreas liberadas para você · " + (sub.textContent.split("·").pop() || "").trim();
  R.querySelectorAll(".banner").forEach(b => { if (b.querySelector('[data-a="newPartner"]') || (b.querySelector('[data-v="compras"]') && !L("compras"))) b.remove(); });
  R.querySelectorAll('.dx-kpi[data-v]').forEach(k => { if (!L(k.dataset.v)) k.remove(); });
  R.querySelectorAll("section.dx-sec").forEach(sec => { if (!sec.querySelector(".dx-kpi")) { sec.remove(); return; } sec.querySelectorAll('.dx-sech [data-a="nav"][data-v]').forEach(b => { if (!L(b.dataset.v)) b.remove(); }); });
  const dxa = R.querySelector("section.dxa"); if (dxa && !L("financeiro") && !L("tarefas")) dxa.remove();
  const td = R.querySelector("section.dash-taskdue"); if (td && !L("tarefas")) td.remove();
  R.querySelectorAll(".dx-stack > section.panel").forEach(p => { const crm = p.querySelector('[data-a="openOpp"]') || /atividades comerciais/i.test(p.querySelector("h2")?.textContent || ""), ent = /Entregas e projetos/i.test(p.querySelector("h2")?.textContent || "");
    if ((crm && !L("crm")) || (ent && !L("vendas") && !L("projetos"))) p.remove(); else p.querySelectorAll('[data-a="nav"][data-v]').forEach(b => { if (!L(b.dataset.v)) b.remove(); }); });
  R.querySelectorAll(".dx-stack").forEach(x => { if (!x.children.length) x.remove(); }); R.querySelectorAll(".dx-grid2").forEach(x => { if (!x.children.length) x.remove(); });
  const CH = { chSales: "vendas", chFunnel: "crm", chOSStatus: "os", chOFStatus: "fabricacao" };
  Object.entries(CH).forEach(([id, m]) => { if (!L(m)) R.getElementById(id)?.closest(".panel")?.remove(); });
  R.querySelectorAll("section.cgrid").forEach(g => { if (!g.children.length) g.remove(); });
  if (!R.querySelector("section.cgrid")) [...R.querySelectorAll(".dx-sech")].filter(h => /Gráficos/.test(h.textContent) && !h.closest("section")).forEach(h => h.remove());
  if (!R.querySelector(".dx-kpi, section.panel, section.cgrid")) R.append(document.createRange().createContextualFragment(`<div class="empty" style="margin-top:12px">Nenhum indicador liberado para o seu acesso. Use o menu ao lado para abrir as áreas em que você trabalha.</div>`));
  const d = document.createElement("div"); d.append(R); return d.innerHTML;
}

const APP_VER = "1.6.4";
/* ================= Fotos na O.S. e ditado por voz (1.5.2) ================= */
const OS_MOMENTO = [["antes", "Antes do serviço"], ["durante", "Durante o serviço"], ["depois", "Depois do serviço"], ["geral", "Geral"]];
const osFotos = o => { const atv = new Set(live(S.osAtv).filter(a => a.osId === o.id).map(a => "osatv:" + a.id));
  return live(S.docs).filter(d => !d.substituidoPor && (d.reference === "os:" + o.id || atv.has(d.reference)) && (/^image\//.test(d.mime || "") || /\.(jpe?g|png|webp|heic)$/i.test(d.fileName || ""))); };
function osPhotoBlock(o) {
  const L = osFotos(o), by = k => L.filter(d => (d.vinculo?.tipo || "geral") === k);
  const grp = OS_MOMENTO.map(([k, l]) => { const g = k === "geral" ? L.filter(d => !["antes", "durante", "depois"].includes(d.vinculo?.tipo)) : by(k); return g.length ? `<div class="osx-osph-g"><div class="muted">${l} · ${g.length}</div>${photoGrid(g, false)}</div>` : ""; }).join("");
  return `<div class="f s4 osx-osfotos"><span>Fotos antes e depois</span>${grp || `<div class="muted">Nenhuma foto ainda.</div>`}
    ${isEd() ? `<button type="button" class="btn sm primary" data-a="osxOsPhoto" data-id="${esc(o.id)}">📷 Adicionar fotos (câmera ou galeria)</button>` : ""}
    ${o.fotos ? `<details class="osx-oldlinks"><summary class="muted">Links de fotos registrados antes</summary><div style="white-space:pre-wrap;font-size:13px">${esc(o.fotos)}</div></details>` : ""}</div>`;
}
A.osxOsPhoto = d => {
  const o = byId("sos", d.id); if (!o || !isEd()) return; W._osxOsFiles = [];
  modal({ title: `Fotos da ${esc(o.numero || "O.S.")}`, ok: "Salvar fotos",
    body: `<label class="f">Momento<select class="in" name="momento">${opts(OS_MOMENTO, "antes")}</select></label>${pickerHTML("foto", true)}<div id="osxOsPrev" class="osx-photos" style="margin-top:8px"></div>
      <div class="muted">As fotos ficam salvas neste aparelho e são enviadas ao Google Drive em segundo plano.</div>`,
    onSubmit: f => {
      const files = W._osxOsFiles || []; if (!files.length) { toast("Tire ou escolha ao menos uma foto."); return false; }
      files.forEach((x, i) => { const v = document.querySelector(`#mform [name="leg_${i}"]`)?.value; x._legenda = (v || "").trim(); });
      W._osxOsFiles = []; const momento = f.momento;
      (async () => { let n = 0; for (const x of files) { try { const fc = await compressImage(x); const dd = await window.OneDriveSync.uploadDocument(fc, "O.S. — fotos", "os:" + o.id);
          const doc = { ...dd, legenda: x._legenda || label(OS_MOMENTO, momento), vinculo: { tipo: momento, id: "" }, noRelatorio: true, enviadoPor: me() };
          const msg = W.clientCheck("docs", null, doc); if (msg) { toast(msg); continue; } Store.put("docs", doc); n++; } catch (e) { toast(e.message || String(e)); } }
        if (n) toast(`${n} foto(s) salva(s). O envio ao Drive acontece em segundo plano.`); render(); })();
    } });
  const form = document.getElementById("mform"); if (!form) return;
  bindPicker(form, "foto", fs => { W._osxOsFiles = [...W._osxOsFiles, ...fs]; const box = document.getElementById("osxOsPrev");
    box.innerHTML = W._osxOsFiles.map((x, i) => `<figure class="osx-ph"><img src="${URL.createObjectURL(x)}" alt="prévia"><figcaption>${(x.size / 1048576).toFixed(1)} MB</figcaption><input class="in" name="leg_${i}" placeholder="Legenda (opcional)"></figure>`).join(""); });
};

// ditado: botão 🎤 nos campos de texto; a fala vira texto no próprio campo (reconhecimento de voz do navegador, precisa de internet)
const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
let micOn = null;
function micStop() { if (!micOn) return; const m = micOn; micOn = null; try { m.rec.stop(); } catch (_) {} m.btn.classList.remove("on"); m.btn.setAttribute("aria-pressed", "false"); m.ta.dispatchEvent(new Event("change", { bubbles: true })); }
function micStart(ta, btn) {
  micStop(); const rec = new SpeechRec(); rec.lang = "pt-BR"; rec.continuous = true; rec.interimResults = true;
  const base0 = ta.value; let fixo = base0 && !/\s$/.test(base0) ? base0 + " " : base0;
  const st = { rec, ta, btn }; micOn = st; btn.classList.add("on"); btn.setAttribute("aria-pressed", "true");
  rec.onresult = e => { let tmp = ""; for (let i = e.resultIndex; i < e.results.length; i++) { const t = e.results[i][0].transcript; if (e.results[i].isFinal) { const tt = t.trim(); fixo += (fixo && !/\s$/.test(fixo) ? " " : "") + (fixo.trim() === "" || /[.!?]\s*$/.test(fixo) ? tt.charAt(0).toUpperCase() + tt.slice(1) : tt); } else tmp += t; }
    ta.value = fixo + (tmp ? (fixo && !/\s$/.test(fixo) ? " " : "") + tmp : ""); ta.dispatchEvent(new Event("input", { bubbles: true })); };
  rec.onerror = e => { if (micOn !== st) return; const m = { "not-allowed": "Permita o uso do microfone para ditar.", "service-not-allowed": "Permita o uso do microfone para ditar.", network: "O ditado precisa de internet.", "audio-capture": "Microfone não encontrado." }[e.error]; if (m) { toast(m); micStop(); } };
  rec.onend = () => { if (micOn === st) { ta.value = fixo; try { rec.start(); } catch (_) { micStop(); } } };
  try { rec.start(); toast("Pode falar. Toque no 🎤 de novo para parar."); } catch (_) { micStop(); }
}
function micDecorate(root) {
  if (!SpeechRec) return;
  (root || document).querySelectorAll("textarea:not([data-mic]), input.in[type=text][data-dictar]:not([data-mic])").forEach(ta => {
    ta.dataset.mic = "1"; if (ta.disabled || ta.readOnly) return;
    const b = document.createElement("button"); b.type = "button"; b.className = "osx-mic"; b.textContent = "🎤"; b.title = "Ditar por voz"; b.setAttribute("aria-label", "Ditar por voz"); b.setAttribute("aria-pressed", "false");
    b.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); if (micOn && micOn.ta === ta) micStop(); else micStart(ta, b); });
    const w = document.createElement("span"); w.className = "osx-micwrap"; ta.parentNode.insertBefore(w, ta); w.appendChild(ta); w.appendChild(b);
  });
}
if (SpeechRec) { new MutationObserver(() => { if (micOn && !document.body.contains(micOn.ta)) micStop(); micDecorate(document); }).observe(document.body, { childList: true, subtree: true }); micDecorate(document); }

/* ================= Calculadora nos campos de número (1.6.3) ================= */
// cada campo numérico ganha um botão 🧮: abre uma calculadora; "Usar resultado" coloca o valor no campo.
// a conta é interpretada por um analisador próprio (sem eval): números com vírgula ou ponto, + − × ÷ % e parênteses.
function calcNum(t) { if (t.includes(",")) t = t.replace(/\./g, "").replace(",", "."); const v = Number(t); if (!isFinite(v)) throw 0; return v; }
function calcEval(expr) {
  const src = String(expr || "").replace(/\s+/g, "").replace(/[x×]/gi, "*").replace(/÷/g, "/").replace(/−/g, "-"); if (!src) return null;
  const tk = src.match(/\d[\d.,]*|[-+*/%()]/g) || []; if (tk.join("") !== src) throw 0; let i = 0;
  const prim = () => { const t = tk[i++]; if (t === "(") { const v = soma(); if (tk[i++] !== ")") throw 0; return v; } if (t === "-") return -prim(); if (t === "+") return prim(); if (t == null || !/^\d/.test(t)) throw 0; return calcNum(t); };
  const pct = () => { let v = prim(); while (tk[i] === "%") { i++; v = v / 100; } return v; };
  const mult = () => { let v = pct(); while (tk[i] === "*" || tk[i] === "/") { const o = tk[i++], w = pct(); if (o === "/" && w === 0) throw 0; v = o === "*" ? v * w : v / w; } return v; };
  const soma = () => { let v = mult(); while (tk[i] === "+" || tk[i] === "-") { const o = tk[i++]; // 100 + 10% = 110 (porcentagem sobre o valor anterior)
      const ini = i, w = mult(), ehPct = tk[i - 1] === "%" && !tk.slice(ini, i).some(t => "*/(".includes(t)); const d = ehPct ? v * w : w; v = o === "+" ? v + d : v - d; } return v; };
  const v = soma(); if (i !== tk.length || !isFinite(v)) throw 0; return Math.round(v * 1e8) / 1e8;
}
const calcFmt = v => String(v).replace(".", ",");
function calcDecimais(inp) { const st = inp.getAttribute("step"); if (st === "any") return 8; if (!st) return 0; const m = st.match(/\.(\d+)/); return m ? m[1].length : 0; }
function calcClose() { document.getElementById("osxCalc")?.remove(); }
function calcOpen(inp) {
  calcClose(); const box = document.createElement("div"); box.id = "osxCalc"; box.className = "osx-cx-bg";
  const ini = inp.value !== "" ? calcFmt(Number(inp.value)) : "";
  const keys = ["C", "⌫", "%", "÷", "7", "8", "9", "×", "4", "5", "6", "−", "1", "2", "3", "+", "(", "0", ",", ")", "="];
  box.innerHTML = `<div class="osx-cx" role="dialog" aria-label="Calculadora"><div class="osx-cx-h"><b>Calculadora</b><button type="button" class="btn sm ghost" data-k="x" aria-label="Fechar">✕</button></div>
    <input class="in osx-cx-in" type="text" inputmode="decimal" autocomplete="off" value="${esc(ini)}" placeholder="Ex.: 120 × 3 + 15" aria-label="Conta">
    <div class="osx-cx-res" aria-live="polite"></div>
    <div class="osx-cx-keys">${keys.map(k => k ? `<button type="button" data-k="${k}" class="${"÷×−+=%()".includes(k) ? "op" : k === "C" || k === "⌫" ? "fn" : ""}">${k}</button>` : "<span></span>").join("")}</div>
    <button type="button" class="btn primary osx-cx-use" data-k="usar">Usar resultado</button></div>`;
  document.body.appendChild(box);
  const ed = box.querySelector(".osx-cx-in"), res = box.querySelector(".osx-cx-res"), dec = calcDecimais(inp);
  const calc = () => { try { const v = calcEval(ed.value); if (v == null) { res.textContent = ""; return null; } const r = Math.round(v * 10 ** dec) / 10 ** dec; res.textContent = "= " + (dec <= 2 && dec > 0 ? r.toLocaleString("pt-BR", { minimumFractionDigits: dec, maximumFractionDigits: dec }) : calcFmt(r)) + (r !== v ? "  (arredondado)" : ""); res.classList.remove("err"); return r; } catch (_) { res.textContent = "conta incompleta"; res.classList.add("err"); return undefined; } };
  const usar = () => { const r = calc(); if (r == null) return; const min = inp.getAttribute("min"); if (min !== null && min !== "" && r < Number(min)) return toast(`O resultado não pode ser menor que ${calcFmt(Number(min))}.`);
    inp.value = String(r); inp.dispatchEvent(new Event("input", { bubbles: true })); inp.dispatchEvent(new Event("change", { bubbles: true })); calcClose(); inp.focus(); };
  box.addEventListener("click", e => { if (e.target === box) return calcClose(); const k = e.target.closest("[data-k]")?.dataset.k; if (!k) return; e.preventDefault();
    if (k === "x") return calcClose(); if (k === "usar") return usar();
    if (k === "C") ed.value = ""; else if (k === "⌫") ed.value = ed.value.slice(0, -1); else if (k === "=") { const r = calc(); if (r != null) ed.value = calcFmt(r); } else ed.value += k;
    calc(); if (matchMedia("(pointer:fine)").matches) ed.focus(); });
  ed.addEventListener("input", calc);
  ed.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); const r = calc(); if (r == null) return; if (ed.value === calcFmt(r)) usar(); else ed.value = calcFmt(r); calc(); } if (e.key === "Escape") { e.stopPropagation(); calcClose(); } });
  calc(); if (matchMedia("(pointer:fine)").matches) { ed.focus(); ed.select(); }
}
function calcDecorate(root) {
  (root || document).querySelectorAll('input[type=number]:not([data-calc])').forEach(inp => {
    inp.dataset.calc = "1"; if (inp.disabled || inp.readOnly || inp.type === "hidden" || inp.closest("#osxCalc")) return;
    const b = document.createElement("button"); b.type = "button"; b.className = "osx-calcbtn"; b.textContent = "🧮"; b.title = "Calculadora"; b.setAttribute("aria-label", "Abrir calculadora"); b.tabIndex = -1;
    b.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); calcOpen(inp); });
    const w = document.createElement("span"); w.className = "osx-calcwrap"; inp.parentNode.insertBefore(w, inp); w.appendChild(inp); w.appendChild(b);
  });
}
new MutationObserver(() => calcDecorate(document)).observe(document.body, { childList: true, subtree: true }); calcDecorate(document);
document.addEventListener("keydown", e => { if (e.key === "Escape" && document.getElementById("osxCalc")) { e.stopImmediatePropagation(); calcClose(); } }, true);

/* ================= Faltas dos colaboradores e contas fixas (1.6.0) ================= */
// ocorrências ficam no cadastro do colaborador (employees.ocorrencias); desconto = salário ÷ 30 por dia (meia falta = metade)
const OC_TIPO = [["falta", "Falta (dia inteiro)"], ["meia", "Meia falta (meio dia)"], ["atestado", "Falta justificada / atestado"], ["obs", "Observação"]];
const ocFator = o => o.tipo === "falta" ? 1 : o.tipo === "meia" ? 0.5 : 0;
const ocValor = (e, o) => o.descontar && !o.canceladaEm ? r2(num(e.salary) / 30 * ocFator(o)) : 0;
const ocDoMes = (e, ym) => (e.ocorrencias || []).filter(o => !o.canceladaEm && String(o.data || "").slice(0, 7) === ym);
function ocResumo(e, ym) { const L = ocDoMes(e, ym), dias = L.reduce((t, o) => t + (o.tipo === "falta" || o.tipo === "meia" ? ocFator(o) : 0), 0), desc = r2(L.reduce((t, o) => t + ocValor(e, o), 0)); return { L, dias, desc, nDesc: L.filter(o => ocValor(e, o) > 0).reduce((t, o) => t + ocFator(o), 0) }; }
const finEd = () => W.isAdmin() || W.level("financeiro") >= 2;
const fmtDias = d => `${String(d).replace(".", ",")} dia${d === 1 ? "" : "s"}`;
A.osxFaltas = d => {
  const e = S.employees.find(x => x.id === d.id); if (!e) return;
  const ym = todayISO().slice(0, 7), L = [...(e.ocorrencias || [])].sort((a, b) => String(b.data).localeCompare(String(a.data)) || String(b.em || "").localeCompare(String(a.em || "")));
  const meses = [...new Set(L.map(o => String(o.data).slice(0, 7)))];
  const linha = o => `<li class="osx-oc ${o.canceladaEm ? "cancel" : ""}"><div><b>${fmt(o.data)}</b> · ${esc(label(OC_TIPO, o.tipo))}${ocValor(e, o) ? ` · <span class="osx-warn">desconta ${brl(ocValor(e, o))}</span>` : o.tipo !== "obs" && !o.canceladaEm ? ` · <span class="muted">sem desconto</span>` : ""}${o.canceladaEm ? ` · <span class="muted">cancelada em ${fmt(o.canceladaEm.slice(0, 10))}</span>` : ""}</div>${o.obs ? `<div>${esc(o.obs)}</div>` : ""}<div class="muted" style="font-size:12px">Registrado por ${esc(o.porNome || o.por || "")}${finEd() && !o.canceladaEm ? ` · <a href="#" class="link-btn" data-a="osxFaltaCancel" data-id="${esc(e.id)}" data-k="${esc(o.id)}">cancelar</a>` : ""}</div></li>`;
  modal({ title: `Faltas e observações — ${esc(e.name)}`, ok: finEd() ? "Registrar" : "Fechar",
    body: `${finEd() ? `<div class="formgrid">${fIn("data", "Data", todayISO(), "date")}${fSel("tipo", "Tipo", OC_TIPO, "falta")}
        <label class="f s2 osx-oc-desc"><span><input type="checkbox" name="descontar" checked> Descontar na folha <span class="muted" id="osxOcVal"></span></span></label>
        <label class="f s2">Observação<textarea class="in" name="obs" rows="2" placeholder="Motivo, combinado, atestado…"></textarea></label></div>
        <div class="muted" style="font-size:12.5px">Desconto de cada falta = salário ÷ 30 (${brl(num(e.salary) / 30)} por dia; meia falta, metade). Entra automaticamente na próxima folha lançada para a competência do mês da falta.</div>` : ""}
      <h3 style="margin:14px 0 6px">Registros${(() => { const r = ocResumo(e, ym); return r.L.length ? ` <span class="muted" style="font-weight:400;font-size:13px">· este mês: ${fmtDias(r.dias)} de falta, desconto ${brl(r.desc)}</span>` : ""; })()}</h3>
      ${L.length ? meses.map(m => { const r = ocResumo(e, m); return `<div class="osx-oc-m"><div class="muted">${MESES[+m.slice(5, 7) - 1]} de ${m.slice(0, 4)}${r.desc ? ` · desconto ${brl(r.desc)}` : ""}</div><ul class="osx-oc-l">${L.filter(o => String(o.data).slice(0, 7) === m).map(linha).join("")}</ul></div>`; }).join("") : `<div class="muted">Nenhum registro.</div>`}`,
    onSubmit: f => {
      if (!finEd()) return;
      if (!f.data) { toast("Informe a data."); return false; }
      if (f.tipo === "obs" && !String(f.obs || "").trim()) { toast("Escreva a observação."); return false; }
      const o = { id: uid(), data: f.data, tipo: f.tipo, descontar: (f.tipo === "falta" || f.tipo === "meia") && !!f.descontar, obs: String(f.obs || "").trim(), por: me(), porNome: W.me?.name || me(), em: nowISO() };
      if ((e.ocorrencias || []).some(x => !x.canceladaEm && x.data === o.data && (x.tipo === "falta" || x.tipo === "meia") && (o.tipo === "falta" || o.tipo === "meia"))) { toast("Já existe falta registrada neste dia para este colaborador."); return false; }
      Store.put("employees", { ...clean(e), ocorrencias: [...(e.ocorrencias || []), o] });
      toast(o.descontar ? `Falta registrada: ${brl(ocValor(e, o))} será descontado na folha de ${MESES[+o.data.slice(5, 7) - 1].toLowerCase()}.` : "Registro salvo.");
      setTimeout(() => A.osxFaltas({ id: e.id }), 60);
    } });
  const form = document.getElementById("mform"); if (!form || !finEd()) return;
  const upd = () => { const t = form.elements.tipo.value, cb = form.elements.descontar, ok = t === "falta" || t === "meia"; cb.disabled = !ok; if (!ok) cb.checked = false; else if (t !== form._lastT) cb.checked = true; form._lastT = t;
    document.getElementById("osxOcVal").textContent = ok ? `(${brl(num(e.salary) / 30 * (t === "meia" ? 0.5 : 1))})` : ""; };
  form._lastT = "falta"; form.elements.tipo.addEventListener("change", upd); upd();
};
A.osxFaltaCancel = (d, el, ev) => { ev?.preventDefault?.(); const e = S.employees.find(x => x.id === d.id); if (!e || !finEd()) return;
  confirmBox("Cancelar este registro? Ele continua no histórico, marcado como cancelado, e deixa de descontar na folha.", () => {
    Store.put("employees", { ...clean(e), ocorrencias: (e.ocorrencias || []).map(o => o.id === d.k ? { ...o, canceladaEm: nowISO(), canceladaPor: me() } : o) }); toast("Registro cancelado."); setTimeout(() => A.osxFaltas({ id: e.id }), 60); }, "Cancelar registro"); };
// folha: o valor de cada colaborador já vem com o desconto das faltas da competência
if (typeof payrollModal === "function") { const _pm = payrollModal; payrollModal = function (ids = []) {
  _pm(ids); const form = document.getElementById("mform"); if (!form || (ids || []).length) return;
  const hint = document.createElement("div"); hint.className = "osx-pr-hint muted"; form.querySelector(".pr-wrap")?.after(hint);
  const apply = () => { const ym = form.elements.competence?.value || todayISO().slice(0, 7), out = [];
    form.querySelectorAll(".pr-row").forEach(tr => { const nm = tr.querySelector(".pr-name").value.trim().toLowerCase(), e = S.employees.find(x => String(x.name || "").trim().toLowerCase() === nm); if (!e || tr.dataset.osxTouched) return;
      const r = ocResumo(e, ym); tr.querySelector(".pr-amt").value = r2(Math.max(0, num(e.salary) - r.desc)) || ""; if (r.desc) out.push({ e, r }); });
    hint.innerHTML = out.length ? `Descontos de faltas de ${MESES[+ym.slice(5, 7) - 1].toLowerCase()}/${ym.slice(0, 4)} já aplicados: ${out.map(({ e, r }) => `<b>${esc(e.name)}</b> −${brl(r.desc)} (${fmtDias(r.nDesc)})`).join("; ")}.` : "";
    form._osxFaltas = out; if (typeof prTotal === "function") prTotal(); };
  form.addEventListener("input", ev => { const tr = ev.target.closest?.(".pr-row"); if (tr && ev.target.classList.contains("pr-amt")) tr.dataset.osxTouched = "1"; });
  form.elements.competence?.addEventListener("change", apply); apply();
  form.addEventListener("submit", () => { const out = form._osxFaltas || []; if (!out.length) return; const n = form.elements.notes; const t = "Faltas descontadas: " + out.map(({ e, r }) => `${e.name} ${fmtDias(r.nDesc)} (${brl(r.desc)})`).join("; ") + ".";
    if (n && !n.value.includes("Faltas descontadas:")) n.value = (n.value ? n.value + "\n" : "") + t; }, true);
}; }

// contas fixas: lançamento marcado como fixo se repete todo mês; valor igual (repete o valor) ou variável (fica pendente de informar o valor)
if (typeof financeModal === "function") { const _fm = financeModal; financeModal = function (t = {}) {
  _fm(t); const form = document.getElementById("mform"); if (!form || t.kind === "folha") return;
  const notes = form.querySelector('textarea[name="notes"]')?.closest("label"); if (!notes) return;
  notes.insertAdjacentHTML("beforebegin", `<div class="f s2 osx-fixa"><label class="osx-chk"><input type="checkbox" name="osxFixa" ${t.fixa ? "checked" : ""}><span><b>Conta fixa</b>: repetir todo mês, no mesmo dia</span></label>
    <div class="osx-fixa-op" ${t.fixa ? "" : "hidden"}><label class="osx-fixa-ate">Repetir até (mês/ano)<input class="in" type="month" name="osxFixaAte" value="${esc(t.fixaAte || "")}"><small class="muted">Deixe em branco para repetir sem data final.</small></label>
    <label class="osx-chk"><input type="radio" name="osxValorTipo" value="fixo" ${t.valorTipo !== "variavel" ? "checked" : ""}><span>Valor igual todo mês</span></label><label class="osx-chk"><input type="radio" name="osxValorTipo" value="variavel" ${t.valorTipo === "variavel" ? "checked" : ""}><span>Valor varia (o lançamento do mês fica pendente para você informar o valor)</span></label>
    ${t.fixaSerie ? `<div class="muted" style="font-size:12px">Para encerrar a repetição, desmarque "Conta fixa" no lançamento mais recente.</div>` : ""}</div>${t.valorConfirmar ? `<div class="banner" style="margin:6px 0 0">Valor deste mês a confirmar: informe o valor real e salve.</div>` : ""}</div>`);
  const cb = form.elements.osxFixa, op = form.querySelector(".osx-fixa-op"); cb.addEventListener("change", () => { op.hidden = !cb.checked; });
  form.addEventListener("submit", ev => { const ate = form.elements.osxFixaAte.value || "", due = (form.elements.dueDate?.value || "").slice(0, 7);
    if (cb.checked && ate && due && ate < due) { ev.preventDefault(); ev.stopImmediatePropagation(); toast("\"Repetir até\" não pode ser antes do mês do vencimento."); form.elements.osxFixaAte.focus(); return; }
    if (cb.checked && !due) { ev.preventDefault(); ev.stopImmediatePropagation(); toast("Conta fixa precisa de vencimento: é o dia em que ela se repete."); form.elements.dueDate?.focus(); return; }
    t.fixa = cb.checked; t.fixaAte = t.fixa ? ate : ""; t.valorTipo = form.querySelector('input[name="osxValorTipo"]:checked')?.value || "fixo";
    if (t.fixa && !t.fixaSerie) t.fixaSerie = "fs" + uid(); if (t.valorConfirmar) t.valorConfirmar = false;
    const sid = t.fixaSerie, base = due;
    if (sid) setTimeout(() => { // a data final e o "fixa" valem para os lançamentos seguintes da mesma série; depois gera o próximo mês na hora
      live(S.finance).filter(x => x.fixaSerie === sid && x.id !== t.id && (x.dueDate || "").slice(0, 7) > base && ((x.fixaAte || "") !== (t.fixaAte || "") || !!x.fixa !== !!t.fixa || (x.valorTipo || "fixo") !== t.valorTipo))
        .forEach(x => Store.put("finance", { ...x, fixa: t.fixa, fixaAte: t.fixaAte, valorTipo: t.valorTipo, updatedAt: nowISO() }));
      W._fixaFeito = null; fixaGerar(); }, 300);
  }, true);
}; }
function fixaGerar() {
  if (!W.ready || !W.me || !finEd() || !Array.isArray(S.finance)) return; const hoje = todayISO(), alvo = addMonths(hoje.slice(0, 7), 1);
  if (W._fixaFeito === hoje) return; W._fixaFeito = hoje;
  const series = {}; live(S.finance).filter(x => x.fixaSerie).forEach(x => (series[x.fixaSerie] = series[x.fixaSerie] || []).push(x));
  let n = 0;
  Object.entries(series).forEach(([sid, L]) => {
    const ult = L.filter(x => x.dueDate).sort((a, b) => a.dueDate.localeCompare(b.dueDate)).pop(); if (!ult || !ult.fixa) return;
    const lim = ult.fixaAte && ult.fixaAte < alvo ? ult.fixaAte : alvo;
    const dia = +(L.find(x => !x.fixaGerada) || ult).dueDate.slice(8, 10);
    for (let ym = addMonths(ult.dueDate.slice(0, 7), 1), i = 0; ym <= lim && i < 24; ym = addMonths(ym, 1), i++) {
      const id = `fx-${sid}-${ym}`; if ((S.finance || []).some(x => x.id === id)) continue;
      const fim = new Date(+ym.slice(0, 4), +ym.slice(5, 7), 0).getDate(), due = `${ym}-${String(Math.min(dia, fim)).padStart(2, "0")}`;
      const novo = { id, type: ult.type, description: ult.description, counterparty: ult.counterparty || "", category: ult.category, costCenter: ult.costCenter || "", amount: num(ult.amount), dueDate: due, paidAmount: 0, paidDate: "", method: ult.method || "", document: "", reference: ult.reference || "", notes: "", kind: ult.kind || "lancamento", competence: ym, status: "pendente",
        fixa: true, fixaSerie: sid, fixaAte: ult.fixaAte || "", valorTipo: ult.valorTipo || "fixo", fixaGerada: true, valorConfirmar: ult.valorTipo === "variavel", createdAt: nowISO() };
      if (W.clientCheck("finance", null, novo)) return; Store.put("finance", novo); n++;
    }
  });
  if (n) toast(`${n} conta(s) fixa(s) lançada(s) automaticamente.`);
}
function addMonths(ym, k) { const d = new Date(+ym.slice(0, 4), +ym.slice(5, 7) - 1 + k, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; }
// marcas visuais: conta fixa / valor a confirmar no financeiro; faltas na lista de colaboradores
function finDecorate() {
  if (UI.view !== "financeiro") return; const main = document.querySelector("main"); if (!main) return;
  main.querySelectorAll("tr.fin-row:not([data-osxfx])").forEach(tr => { tr.dataset.osxfx = "1"; const ids = [...tr.querySelectorAll("[data-id]")].map(b => b.dataset.id); const x = ids.map(id => byId("finance", id)).find(Boolean); if (!x || !x.fixa) return;
    const td = tr.children[1]; if (td) td.insertAdjacentHTML("beforeend", ` <span class="chip osx-fx">🔁 fixa${x.valorTipo === "variavel" ? " · varia" : ""}${x.fixaAte ? " · até " + x.fixaAte.slice(5) + "/" + x.fixaAte.slice(0, 4) : ""}</span>${x.valorConfirmar && finStatus(x) !== "pago" ? ` <span class="chip osx-fx-conf">valor a confirmar</span>` : ""}`); });
  const ym = todayISO().slice(0, 7);
  main.querySelectorAll('[data-a="editEmployee"]:not([data-osxoc])').forEach(b => { b.dataset.osxoc = "1"; const e = S.employees.find(x => x.id === b.dataset.id); if (!e) return; const r = ocResumo(e, ym);
    b.insertAdjacentHTML("beforebegin", `<button class="btn sm ${r.L.length ? "" : "ghost"}" data-a="osxFaltas" data-id="${esc(e.id)}" title="Faltas e observações">Faltas${r.dias ? ` <span class="cnt">${String(r.dias).replace(".", ",")}</span>` : ""}</button> `); });
}

// custos da O.S. passam a incluir despesas e horas registradas na execução
if (typeof osCosts === "function") { const _oc = osCosts; osCosts = function (o) { const c = _oc(o), L = atvsOf(o.id), dep = L.reduce((t, a) => t + despTotal(a), 0), h = L.reduce((t, a) => t + execMin(a), 0) / 60, mo = h * num(S.settings.custoHora); return { ...c, dep: r2(c.dep + dep), mo: r2(c.mo + mo), horas: r2(c.horas + h), total: r2(c.total + dep + mo) }; }; }

const _render = render;
render = function () {
  _render();
  try {
    const nav = document.querySelector("#side nav.nav:not(.side-foot)") || document.querySelector("#side .nav");
    // os botões acrescentados pelo módulo são refeitos a cada desenho, para os contadores ficarem em dia
    if (nav) nav.querySelectorAll('[data-v="atividades"],[data-v="calendario"],[data-v="caixa"],[data-v="solicitacoes"],[data-v="categorias"],[data-v="cobranca"],[data-v="pedidos"],[data-v="almoxarifado"]').forEach(el => el.remove());
    if (nav) { const pb = nav.querySelector('[data-v="painel"] span'); if (pb && isColab()) pb.textContent = "Início"; }
    setTimeout(() => { try { fixaGerar(); finDecorate(); } catch (e) { console.error(e); } }, 0);
    if (!document.getElementById("osxVer")) document.querySelector("#side")?.insertAdjacentHTML("beforeend", `<div id="osxVer" class="osx-ver">Versão do app: ${APP_VER}</div>`);
    if (nav && !nav.querySelector('[data-v="atividades"]')) {
      const open = live(S.osAtv).filter(a => (isMgr() || isOwner(a)) && a.situacao !== "finalizada" && (isMgr() ? true : SIT_OWNER_EDIT.includes(a.situacao || "afazer"))).length;
      const nS = solUnreadMine().length, nC = solStaff() ? solNovasEquipe().length : 0;
      const extra = `<button class="${UI.view === "calendario" ? "on" : ""}" data-a="nav" data-v="calendario">${ic("doc")}<span>Meu calendário</span></button>` + (solStaff() ? `<button class="${["caixa", "solic"].includes(UI.view) ? "on" : ""}" data-a="nav" data-v="caixa">${ic("doc")}<span>Caixa de solicitações</span>${nC ? `<span class="cnt">${nC}</span>` : ""}</button>` : `<button class="${["solicitacoes", "solic"].includes(UI.view) ? "on" : ""}" data-a="nav" data-v="solicitacoes">${ic("doc")}<span>Minhas solicitações</span>${nS ? `<span class="cnt">${nS}</span>` : ""}</button>`);
      const b = `<button class="${["atividades", "atv"].includes(UI.view) ? "on" : ""}" data-a="nav" data-v="atividades">${ic("tick")}<span>${isMgr() ? "Quadro de atividades" : "Minhas atividades"}</span>${open ? `<span class="cnt">${open}</span>` : ""}</button>`;
      const nR = reqStaff() ? live(S.reqs || []).filter(r => r.status === "pendente").length : 0;
      const ped = reqStaff() ? `<button class="${["almoxarifado", "pedido"].includes(UI.view) ? "on" : ""}" data-a="nav" data-v="almoxarifado">${ic("box")}<span>Pedidos de material</span>${nR ? `<span class="cnt">${nR}</span>` : ""}</button>` : `<button class="${["pedidos", "pedido"].includes(UI.view) ? "on" : ""}" data-a="nav" data-v="pedidos">${ic("box")}<span>Meus pedidos de material</span></button>`;
      const first = nav.querySelector('[data-v="painel"]');
      if (first) first.insertAdjacentHTML("afterend", b + extra + ped); else nav.insertAdjacentHTML("afterbegin", b + extra + ped);
    }
    if (nav && !nav.querySelector('[data-v="categorias"]') && (W.level("catalogo") >= 1 || W.level("estoque") >= 1)) {
      const anchor = nav.querySelector('[data-v="estoque"]') || nav.querySelector('[data-v="catalogo"]'), n = unclassified().length;
      const b = `<button class="${UI.view === "categorias" ? "on" : ""}" data-a="nav" data-v="categorias">${ic("box")}<span>Categorias de itens</span>${n && W.level("catalogo") >= 2 ? `<span class="cnt">${n}</span>` : ""}</button>`;
      if (anchor) anchor.insertAdjacentHTML("afterend", b);
    }
    if (nav && !nav.querySelector('[data-v="cobranca"]') && W.level("financeiro") >= 1) {
      const anchor = nav.querySelector('[data-v="financeiro"]'), n = cobGrupos().filter(g => g.hoje).length;
      const b = `<button class="${UI.view === "cobranca" ? "on" : ""}" data-a="nav" data-v="cobranca">${ic("doc")}<span>Cobrança</span>${n ? `<span class="cnt">${n}</span>` : ""}</button>`;
      if (anchor) anchor.insertAdjacentHTML("afterend", b);
    }
    if (!W._osxLanding && W.ready && W.me) { W._osxLanding = true; refreshAssignees(); refreshStaged().then(() => { if (W._osxStaged?.size) render(); });
      const deep = /^#(atv-|atividades)/.test(location.hash || "");
      if (deep && UI.view !== "atv" && /^#atv-/.test(location.hash)) { setView("atv", decodeURIComponent(location.hash.slice(5))); return; }
      }
  } catch (e) { console.error(e); }
  setTimeout(loadThumbs, 30);
};
window.addEventListener("resize", () => { if (UI.view === "atividades" && UI.oqSel) { clearTimeout(W._osxRz); W._osxRz = setTimeout(() => { if (!wide()) { const id = UI.oqSel; UI.oqSel = null; setView("atv", id); } else render(); }, 250); } });
if (W.ready) render();
})();
