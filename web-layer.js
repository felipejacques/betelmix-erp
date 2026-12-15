/* BetelMIX MyFlow ERP — camada web
 * Login com conta Google, dados guardados no aparelho (IndexedDB), fila de alterações offline,
 * sincronização com o servidor Google Apps Script, permissões na interface, anexos no Google Drive
 * e Controle de Usuários. O servidor confere as permissões de novo em toda chamada.
 */
(() => {
"use strict";
const CFG = window.BETELMIX_WEB_CONFIG || {};
const API = String(CFG.apiUrl || "").trim();
const MAX_UPLOAD_MB = Number(CFG.maxUploadMb || 20);
const DEVICE_ONLY_SETTINGS = ["theme", "taskSort"];
const MASS_DELETE_LIMIT = 25;
// coleções da execução de O.S. (atividades e assinaturas) que só existem na versão web
for (const c of ["osAtv", "osAss", "itemCats", "solic", "solicMsg", "reqs"]) { if (!COLLS.includes(c)) COLLS.push(c); if (!S[c]) S[c] = []; }

/* ---------- espelho das regras do servidor (Code.gs) ---------- */
const MODULE_COLLS = { financeiro:["finance"], relatorios:[], crm:["opps"], parceiros:["partners"], orcamentos:["quotes"], vendas:["sales"], projetos:["projects"], tarefas:["tasks","taskRules","boards"], catalogo:["items","itemCats"], os:["sos","osAtv","osAss"], ativos:["assets"], documentos:["docs"], fabricacao:["mos"], compras:["prs","pos"], estoque:["moves"], ajustes:["settings"], solicitacoes:[] };
const MODULE_LABELS = { financeiro:"Financeiro", relatorios:"Relatórios", crm:"CRM", parceiros:"Clientes e fornecedores", orcamentos:"Orçamentos", vendas:"Vendas e contratos", projetos:"Projetos", tarefas:"Tarefas", catalogo:"Produtos e serviços", os:"Ordens de serviço", ativos:"Ativos e manutenção", documentos:"Documentos", fabricacao:"Ordens de fabricação", compras:"Compras", estoque:"Estoque", ajustes:"Configurações", solicitacoes:"Caixa de solicitações" };
const ACTION_LABELS = { excluir:"Excluir, mover para a lixeira e restaurar", baixa:"Dar baixa financeira (pagar e receber)", folha:"Ver e lançar folha de pagamento e salários", exportar:"Exportar PDF, CSV e backup" };
const SHARED_WRITE = ["alertStates"];
const SETTINGS_OPEN_KEYS = { counters:"any", costCenters:"financeiro" };
const VIEW_MODULE = { financeiro:"financeiro", relatorios:"relatorios", crm:"crm", clientes:"parceiros", fornecedores:"parceiros", catalogo:"catalogo", orcamentos:"orcamentos", orcamento:"orcamentos", vendas:"vendas", venda:"vendas", projetos:"projetos", projeto:"projetos", tarefas:"tarefas", os:"os", "os-det":"os", ativos:"ativos", documentos:"documentos", fabricacao:"fabricacao", of:"fabricacao", compras:"compras", sc:"compras", pc:"compras", estoque:"estoque", ajustes:"ajustes" };

const W = { session:null, me:null, base:{}, outbox:{}, meta:{ rev:0, lastSync:"", visible:null }, conflicts:[], baseSettings:{}, status:"idle", errMsg:"", ready:false, quiet:false, users:null, audit:[], usersErr:"", inflight:null, uploadsPending:0 };
window.BetelMIXWeb = W;

/* ---------- utilidades ---------- */
const now = () => new Date().toISOString();
const opid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2)) ;
function hash(str) { let h1 = 0xdeadbeef, h2 = 0x41c6ce57; for (let i = 0; i < str.length; i++) { const ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); } h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909); h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909); return (h2 >>> 0).toString(36) + (h1 >>> 0).toString(36) + ":" + str.length; }
const isAdmin = () => W.me?.role === "admin";
const level = m => isAdmin() ? 2 : (W.me?.modules?.[m] === "editar" ? 2 : W.me?.modules?.[m] === "ver" ? 1 : 0);
const can = a => isAdmin() || !!W.me?.actions?.[a];
const pending = () => Object.keys(W.outbox).length;
const collModule = c => { for (const m in MODULE_COLLS) if (MODULE_COLLS[m].includes(c)) return m; return c === "employees" ? "financeiro" : null; };
const docKind = r => String(r?.reference || "").split(":")[0];
const docModule = r => ({ finance:"financeiro", payroll:"financeiro", task:"tarefas", os:"os", osatv:"os", po:"compras", pr:"compras", sale:"vendas", quote:"orcamentos", project:"projetos", asset:"ativos", of:"fabricacao", mo:"fabricacao", opp:"crm", partner:"parceiros", item:"catalogo" })[docKind(r)] || "documentos";
const syncedSettings = o => { const r = { ...(o || {}) }; DEVICE_ONLY_SETTINGS.forEach(k => delete r[k]); delete r.id; delete r.updatedAt; return r; };
const sameIgnoringStamp = (a, b) => { if (!a || !b) return a === b; const x = { ...a }, y = { ...b }; delete x.updatedAt; delete y.updatedAt; return JSON.stringify(x) === JSON.stringify(y); };
function err(code, msg) { const e = new Error(msg); e.code = code; return e; }
let lastDeny = 0;
function denyToast(msg) { if (W.quiet) return; if (Date.now() - lastDeny < 2500) return; lastDeny = Date.now(); toast(msg); }

/* espelho de checkWrite_ do servidor: evita a alteração local já na interface */
function clientCheck(c, oldRec, newRec) {
  if (!W.me) return "Entre com a sua conta para alterar dados.";
  if (W.osCheck) { const r = W.osCheck(c, oldRec, newRec); if (r !== undefined) return r; }   // regras das O.S. (web-os.js)
  if (isAdmin()) return null;
  if (c === "settings") {
    if (level("ajustes") >= 2) return null;
    const a = syncedSettings(oldRec), b = syncedSettings(newRec), anyEdit = Object.keys(MODULE_COLLS).some(m => level(m) >= 2);
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (JSON.stringify(a[k]) === JSON.stringify(b[k])) continue;
      const rule = SETTINGS_OPEN_KEYS[k];
      if (rule === "any" && anyEdit) continue;
      if (rule && rule !== "any" && level(rule) >= 2) continue;
      return "Sem permissão para alterar as configurações.";
    }
    return null;
  }
  if (SHARED_WRITE.includes(c)) return null;
  const m = c === "docs" ? docModule(newRec || oldRec) : collModule(c);
  if (!m || level(m) < 2) return `Sem permissão para alterar ${MODULE_LABELS[m] || "este módulo"}. Seu acesso é somente leitura.`;
  const folha = c === "employees" || (c === "finance" && (newRec?.kind === "folha" || oldRec?.kind === "folha")) || (c === "docs" && docKind(newRec || oldRec) === "payroll");
  if (folha && !can("folha")) return "Sem permissão para a folha de pagamento.";
  const wasDel = !oldRec || !!oldRec.deletedAt, isDel = !newRec || !!newRec.deletedAt;
  if (oldRec && (isDel !== wasDel || !newRec) && !can("excluir")) return "Sem permissão para excluir ou restaurar registros.";
  if (c === "finance") { const o = oldRec || {}, n = newRec || {}; if ((Number(o.paidAmount || 0) !== Number(n.paidAmount || 0) || String(o.paidDate || "") !== String(n.paidDate || "") || ((o.status === "pago") !== (n.status === "pago"))) && !can("baixa")) return "Sem permissão para dar baixa financeira."; }
  return null;
}

/* ---------- IndexedDB ---------- */
const IDB = {
  db: null,
  open() { return new Promise((res, rej) => { const r = indexedDB.open("betelmix-erp-web", 1); r.onupgradeneeded = () => r.result.createObjectStore("kv"); r.onsuccess = () => { this.db = r.result; res(); }; r.onerror = () => rej(r.error); }); },
  tx(mode, fn) { return new Promise((res, rej) => { const t = this.db.transaction("kv", mode), s = t.objectStore("kv"); let out; const q = fn(s); if (q) q.onsuccess = () => { out = q.result; }; t.oncomplete = () => res(out); t.onerror = t.onabort = () => rej(t.error || new Error("Falha ao gravar no aparelho.")); }); },
  get(k) { return this.tx("readonly", s => s.get(k)); },
  set(k, v) { return this.tx("readwrite", s => s.put(v, k)); },
  del(k) { return this.tx("readwrite", s => s.delete(k)); },
  async keys(prefix) { const all = await this.tx("readonly", s => s.getAllKeys()); return (all || []).filter(k => String(k).startsWith(prefix)); },
  clear() { return this.tx("readwrite", s => s.clear()); }
};

let persistTimer = null;
function persistSoon(ms = 150) { clearTimeout(persistTimer); persistTimer = setTimeout(persistNow, ms); }
async function persistNow() {
  clearTimeout(persistTimer);
  if (!W.ready || !IDB.db) return;
  const data = {}; COLLS.forEach(c => data[c] = S[c]); data.settings = S.settings;
  try { await IDB.set("state", { v: 1, data, base: W.base, outbox: W.outbox, meta: W.meta, conflicts: W.conflicts, baseSettings: W.baseSettings }); }
  catch (e) { toast("Não foi possível guardar os dados neste aparelho: " + (e.message || e)); }
}

/* ---------- API ---------- */
async function api(action, payload = {}, timeout = 60000) {
  if (!API) throw err("CONFIG", "O endereço do servidor (apiUrl) não foi configurado no arquivo config.js.");
  const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), timeout);
  let res;
  try { res = await fetch(API, { method: "POST", body: JSON.stringify({ action, token: W.session?.token, ...payload }), headers: { "Content-Type": "text/plain;charset=utf-8" }, redirect: "follow", signal: ctl.signal, cache: "no-store" }); }
  catch (e) { throw err("NETWORK", ctl.signal.aborted ? "O servidor demorou demais para responder." : "Sem conexão com o servidor."); }
  finally { clearTimeout(tm); }
  if (!res.ok) throw err("NETWORK", `O servidor respondeu com erro ${res.status}.`);
  let j; try { j = await res.json(); } catch (_) { throw err("SERVER", "Resposta inválida do servidor. Confira se a implantação do Apps Script está com acesso \"Qualquer pessoa\"."); }
  if (!j.ok) throw err(j.code || "SERVER", j.msg || "Erro no servidor.");
  return j;
}

/* ---------- detecção de alterações locais ---------- */
function currentMap() {
  const cur = new Map();
  for (const c of COLLS) for (const r of S[c]) if (r && r.id) cur.set(c + "|" + r.id, [c, r]);
  const st = syncedSettings(S.settings);
  if (Object.keys(st).length || W.base["settings|main"]) cur.set("settings|main", ["settings", st]);
  return cur;
}
function enqueue(k, c, id, json, h) {
  const ob = W.outbox[k], b = W.base[k];
  W.outbox[k] = { c, id, json, h, opId: opid(), baseRev: ob ? ob.baseRev : (b ? b.rev : 0), prevOps: ob ? [...(ob.prevOps || []), ob.opId].slice(-30) : [], at: now() };
}
function detect() {
  if (!W.ready) return 0;
  const cur = currentMap(); let n = 0; const tombs = [];
  for (const [k, [c, r]] of cur) {
    const json = JSON.stringify(r), h = hash(json), ob = W.outbox[k], b = W.base[k];
    const known = ob ? ob.h : (b && !b.del ? b.h : null);
    if (h === known) continue;
    enqueue(k, c, k.slice(c.length + 1), json, h); n++;
  }
  const gone = new Set();
  for (const k in W.base) if (!W.base[k].del && !cur.has(k)) gone.add(k);
  for (const k in W.outbox) if (W.outbox[k].json !== null && !cur.has(k)) gone.add(k);
  for (const k of gone) if (!k.startsWith("settings|")) tombs.push(k);
  if (tombs.length > MASS_DELETE_LIMIT) {
    // proteção contra perda em massa: não envia; recarrega do servidor
    toast(`Foram detectadas ${tombs.length} exclusões definitivas de uma vez. Por segurança, nada foi apagado no servidor e os dados serão recarregados.`);
    W.meta.rev = 0; tombs.forEach(k => { if (W.outbox[k]) delete W.outbox[k]; });
    Sync.schedule(0);
  } else for (const k of tombs) {
    const ob = W.outbox[k], b = W.base[k];
    if (ob && !b) { delete W.outbox[k]; continue; } // criado e removido antes de enviar
    const c = k.split("|")[0]; enqueue(k, c, k.slice(c.length + 1), null, "del"); n++;
  }
  if (n) { persistSoon(); updatePill(); }
  return n;
}

/* ---------- aplicar registros do servidor ---------- */
function applyServer(c, id, rec, rev, del) {
  const k = c + "|" + id;
  if (c === "settings") {
    if (del || !rec) return;
    const dev = {}; DEVICE_ONLY_SETTINGS.forEach(x => { if (S.settings[x] !== undefined) dev[x] = S.settings[x]; });
    const st = syncedSettings(rec);
    S.settings = { ...st, ...dev }; W.baseSettings = st;
    W.base[k] = { rev, h: hash(JSON.stringify(st)) };
    return;
  }
  if (!S[c]) return;
  const i = S[c].findIndex(x => x.id === id);
  if (del || !rec) { if (i >= 0) S[c].splice(i, 1); W.base[k] = { rev, del: true }; return; }
  if (i >= 0) S[c][i] = rec; else S[c].push(rec);
  W.base[k] = { rev, h: hash(JSON.stringify(rec)) };
}

/* ---------- sincronização ---------- */
async function pushAll() {
  for (let round = 0; round < 20; round++) {
    const keys = Object.keys(W.outbox).slice(0, 200); if (!keys.length) return;
    const sent = keys.map(k => ({ k, ...W.outbox[k] }));
    W.inflight = new Set(keys);
    const r = await api("push", { changes: sent.map(x => ({ c: x.c, id: x.id, opId: x.opId, baseRev: x.baseRev, prevOps: x.prevOps, rec: x.json === null ? null : JSON.parse(x.json) })) }, 120000).finally(() => { W.inflight = null; });
    let conflicts = 0, denied = [];
    r.results.forEach((res, i) => {
      const s = sent[i], cur = W.outbox[s.k], changedMeanwhile = cur && cur.opId !== s.opId;
      if (!res) return;
      if (res.st === "ok") {
        W.base[s.k] = s.json === null ? { rev: res.rev, del: true } : { rev: res.rev, h: s.h };
        if (s.c === "settings" && s.json) W.baseSettings = JSON.parse(s.json);
        if (changedMeanwhile) cur.baseRev = res.rev; else delete W.outbox[s.k];
        return;
      }
      const mine = s.json === null ? null : JSON.parse(s.json);
      if (res.st === "conflict") {
        const server = res.del ? null : res.rec;
        if (s.c === "settings" && server) {             // configurações: junta campo a campo
          const base = W.baseSettings || {}, merged = { ...syncedSettings(server) };
          for (const k of Object.keys(mine || {})) if (JSON.stringify(mine[k]) !== JSON.stringify(base[k])) merged[k] = mine[k];
          if (mine?.counters || server.counters) { merged.counters = { ...(server.counters || {}) }; for (const [k, v] of Object.entries(mine?.counters || {})) merged.counters[k] = typeof v === "number" && typeof merged.counters[k] === "number" ? Math.max(v, merged.counters[k]) : (merged.counters[k] ?? v); }
          applyServer("settings", "main", server, res.rev, false);
          delete W.outbox[s.k];
          const dev = {}; DEVICE_ONLY_SETTINGS.forEach(x => { if (S.settings[x] !== undefined) dev[x] = S.settings[x]; });
          S.settings = { ...merged, ...dev };
          return;
        }
        // regra única: a versão do servidor prevalece; a sua (a mais recente deste aparelho) fica em Conflitos
        const latest = changedMeanwhile ? (cur.json === null ? null : JSON.parse(cur.json)) : mine;
        applyServer(s.c, s.id, server, res.rev, !server);
        delete W.outbox[s.k];
        if (!sameIgnoringStamp(latest, server)) { W.conflicts.unshift({ k: s.k, c: s.c, id: s.id, at: now(), mine: latest, server, rev: res.rev }); W.conflicts = W.conflicts.slice(0, 200); conflicts++; }
        return;
      }
      if (res.st === "denied") {
        denied.push(res.msg);
        if (res.rec) applyServer(s.c, s.id, res.rec, res.rev, false);
        else if (res.del || !res.rev) { const i2 = (S[s.c] || []).findIndex(x => x.id === s.id); if (i2 >= 0) S[s.c].splice(i2, 1); if (res.rev) W.base[s.k] = { rev: res.rev, del: true }; }
        delete W.outbox[s.k];
      }
    });
    if (conflicts) toast(`${conflicts} registro(s) foram alterados por outra pessoa ao mesmo tempo. A versão do servidor foi mantida e a sua ficou guardada em Conflitos.`, { label: "Ver", fn: openSyncPanel });
    W.deniedCount = (W.deniedCount || 0) + denied.length + conflicts;
    if (denied.length) toast(`${denied.length} alteração(ões) recusada(s) pelo servidor: ${denied[0]}`);
    persistSoon(); scheduleRender(true);
  }
}

async function pull() {
  const wasEmpty = !W.meta.rev;
  const r = await api("pull", { since: W.meta.rev || 0, permVer: W.me?.permVer || 0 }, 180000);
  if (r.me) setMe(r.me);
  if (r.full) {
    const got = new Set(r.records.map(x => x.c + "|" + x.id));
    const vis = new Set(r.visible || COLLS);
    for (const c of COLLS) {
      if (!vis.has(c)) { S[c] = []; continue; }
      S[c] = S[c].filter(x => got.has(c + "|" + x.id) || W.outbox[c + "|" + x.id]);
    }
    for (const k of Object.keys(W.base)) if (!got.has(k)) delete W.base[k];
    W.meta.visible = r.visible;
  }
  for (const x of r.records) { if (W.outbox[x.c + "|" + x.id]) continue; applyServer(x.c, x.id, x.rec, x.rev, !!x.del); }
  W.meta.rev = r.rev;
  if (wasEmpty && r.rev > 0) runLocalAutomations();
  persistSoon(); scheduleRender(true);
  return r;
}

function runLocalAutomations() {
  W.quiet = true;
  try { if (isAdmin()) ensureProductDefaults(); runTaskAutomations(); } catch (e) { console.warn(e); }
  finally { W.quiet = false; }
}

async function uploads() {
  const keys = await IDB.keys("up:"); W.uploadsPending = keys.length;
  for (const k of keys) {
    const it = await IDB.get(k); if (!it) continue;
    const doc = byId("docs", it.docId);
    if (!doc) { await IDB.del(k); continue; }
    if (W.outbox["docs|" + doc.id] && !W.base["docs|" + doc.id]) continue;   // o registro ainda não chegou ao servidor
    W.upState = W.upState || {}; W.upState[doc.id] = "enviando";
    try {
      const data = await blobToB64(it.blob);
      const r = await api("uploadFile", { docId: doc.id, name: it.name, mime: it.mime, data, ref: doc.reference || "", cat: doc.category || "" }, 300000);
      await IDB.set("fc:" + doc.id, { blob: it.blob, name: it.name, mime: it.mime });
      await IDB.del(k);
      const cur = byId("docs", doc.id); if (cur) { W.quiet = true; try { Store.put("docs", { ...cur, driveFileId: r.fileId, pendingUpload: false, storage: "drive", sizeBytes: r.size || cur.sizeBytes }); } finally { W.quiet = false; } }
      delete W.upState[doc.id];
    } catch (e) {
      if (e.code === "FORBIDDEN" || e.code === "VALIDATION") { await IDB.del(k); W.upState[doc.id] = "recusado"; toast(`Anexo ${it.name} não enviado: ${e.message}`); }
      else { W.upState[doc.id] = "falhou"; throw e; }
    }
  }
  W.uploadsPending = (await IDB.keys("up:")).length;
}

const Sync = {
  timer: null, busy: false, again: false,
  schedule(ms = 1500) { clearTimeout(this.timer); this.timer = setTimeout(() => this.run(), ms); },
  async run() {
    if (!W.ready || !W.session) return;
    if (this.busy) { this.again = true; return; }
    if (W.status === "auth" || W.status === "blocked") return;
    if (!navigator.onLine) { setStatus("offline"); return; }
    this.busy = true; const before = pending() + W.uploadsPending, d0 = W.deniedCount || 0; setStatus("syncing");
    try {
      detect(); await pushAll(); await pull(); await uploads(); detect(); await pushAll();
      W.meta.lastSync = now(); setStatus("ok");
      if (before > 0 && !pending() && (W.deniedCount || 0) === d0) toast("Sincronização concluída: suas alterações foram enviadas.");
    } catch (e) { handleErr(e); }
    finally { this.busy = false; persistSoon(); updatePill(); if (this.again) { this.again = false; this.schedule(400); } }
  }
};

function handleErr(e) {
  const code = e?.code || "";
  if (code === "NETWORK") { setStatus("offline", e.message); return; }   // sem internet ou servidor fora do ar: mesmo tratamento
  if (code === "SESSION") { setStatus("auth", e.message); toast(e.message, { label: "Entrar", fn: () => showLogin("expired") }); return; }
  if (code === "INACTIVE" || code === "NOT_REGISTERED") { blockAndWipe(e.message); return; }
  setStatus("error", e.message || String(e));
  console.error(e);
}

function setStatus(s, msg = "") { const was = W.status; W.status = s; W.errMsg = msg; updatePill(); if (s === "offline" && was !== "offline" && W.ready) toast("Você está offline. As alterações ficam guardadas neste aparelho e serão enviadas quando a internet voltar."); }

function setMe(me) {
  const changed = JSON.stringify(me) !== JSON.stringify(W.me);
  W.me = me; if (W.session) { W.session.me = me; IDB.set("session", W.session); }
  if (changed) scheduleRender(true);
}

/* ---------- interface: status de sincronização ---------- */
function pillText() {
  const p = pending() + W.uploadsPending, c = W.conflicts.length;
  const pend = p ? ` · ${p} pendente${p === 1 ? "" : "s"}` : "";
  const map = {
    offline: `Offline${pend}`,
    syncing: `Sincronizando…${pend}`,
    ok: p ? `${p} alteraç${p === 1 ? "ão" : "ões"} a enviar` : `Sincronizado${W.meta.lastSync ? " às " + new Date(W.meta.lastSync).toTimeString().slice(0, 5) : ""}`,
    error: `Falha ao sincronizar${pend}`,
    auth: `Sessão expirada · entrar${pend}`,
    blocked: "Acesso bloqueado",
    idle: p ? `${p} pendente${p === 1 ? "" : "s"}` : "Conectando…"
  };
  return (map[W.status] || "") + (c ? ` · ${c} conflito${c === 1 ? "" : "s"}` : "");
}
function updatePill() {
  const el = document.getElementById("webSync"); if (!el) return;
  el.className = `web-sync ${W.status}${pending() + W.uploadsPending ? " pend" : ""}${W.conflicts.length ? " conf" : ""}`;
  const p = pending() + W.uploadsPending, c = W.conflicts.length;
  const short = ({ offline: "Offline", syncing: "Sincronizando", ok: p ? `${p} a enviar` : "Sincronizado", error: "Falha", auth: "Entrar", blocked: "Bloqueado", idle: "Conectando" }[W.status] || "") + ((W.status === "offline" || W.status === "syncing") && p ? ` · ${p}` : "") + (c ? ` · ${c}!` : "");
  el.innerHTML = `<i></i><span class="ws-long">${esc(pillText())}</span><span class="ws-short">${esc(short)}</span>`;
  el.title = W.errMsg || "Abrir detalhes da sincronização";
}

function openSyncPanel() {
  const p = pending(), byColl = {};
  Object.values(W.outbox).forEach(o => byColl[o.c] = (byColl[o.c] || 0) + 1);
  const names = { partners:"Clientes e fornecedores", opps:"CRM", items:"Produtos", quotes:"Orçamentos", sales:"Vendas", projects:"Projetos", tasks:"Tarefas", taskRules:"Regras de tarefas", boards:"Quadros", alertStates:"Alertas", moves:"Estoque", assets:"Ativos", sos:"Ordens de serviço", mos:"Ordens de fabricação", prs:"Solicitações de compra", pos:"Pedidos de compra", docs:"Documentos", finance:"Financeiro", employees:"Colaboradores", settings:"Configurações" };
  const st = { offline:"Sem internet neste momento.", syncing:"Sincronizando agora.", ok:"Conectado ao servidor.", error:"A última sincronização falhou.", auth:"A sessão expirou: entre novamente para enviar as alterações.", blocked:"Acesso bloqueado.", idle:"Aguardando a primeira sincronização." }[W.status] || "";
  const title = r => r ? esc(r.titulo || r.description || r.nome || r.name || r.razao || r.fantasia || r.numero || r.codigo || r.fileName || r.id || "") : "(excluído)";
  modal({ title: "Sincronização", ok: "Sincronizar agora", body: `<div class="web-panel">
    <p><b>${esc(st)}</b>${W.errMsg ? `<br><span class="muted">${esc(W.errMsg)}</span>` : ""}</p>
    <div class="li"><span>Última sincronização</span><b>${W.meta.lastSync ? fmtDT(W.meta.lastSync) : "ainda não sincronizou"}</b></div>
    <div class="li"><span>Alterações aguardando envio</span><b>${p}</b></div>
    ${p ? `<div class="muted" style="font-size:12.5px;margin:4px 0 8px">${Object.entries(byColl).map(([c, n]) => `${esc(names[c] || c)}: ${n}`).join(" · ")}</div>` : ""}
    <div class="li"><span>Anexos aguardando envio</span><b>${W.uploadsPending}</b></div>
    <div class="li"><span>Conectado como</span><b>${esc(W.me?.name || "")} ${esc(W.me?.email || "")} · ${isAdmin() ? "Administrador" : "Usuário"}</b></div>
    ${W.conflicts.length ? `<h3 style="margin:16px 0 6px">Conflitos (${W.conflicts.length})</h3><div class="muted" style="font-size:12.5px;margin-bottom:6px">Outra pessoa alterou o mesmo registro antes de você. O app manteve a versão do servidor; a sua está guardada aqui.</div>
    <div class="web-conf">${W.conflicts.map((x, i) => `<div class="web-conf-row"><div><b>${esc(names[x.c] || x.c)}</b> · ${title(x.mine)}<div class="muted" style="font-size:12px">${fmtDT(x.at)} · servidor: ${x.server ? title(x.server) : "excluído"}</div></div><span class="sp"></span><button type="button" class="btn sm" data-a="webConfMine" data-v="${i}">Usar a minha</button><button type="button" class="btn sm ghost" data-a="webConfDrop" data-v="${i}">Manter a do servidor</button></div>`).join("")}</div>` : ""}
    <div class="row" style="margin-top:14px;gap:8px;flex-wrap:wrap">${W.status === "auth" ? `<button type="button" class="btn" data-a="webRelogin">Entrar novamente</button>` : ""}<button type="button" class="btn ghost" data-a="webLogout">Sair deste aparelho</button></div>
  </div>`, onSubmit: () => { Sync.schedule(0); } });
}

/* ---------- login ---------- */
function loadGis() {
  return new Promise((res, rej) => {
    if (window.google?.accounts?.id) return res();
    const s = document.createElement("script"); s.src = "https://accounts.google.com/gsi/client"; s.async = true;
    s.onload = () => res(); s.onerror = () => rej(new Error("Não foi possível carregar o login do Google. Verifique a internet."));
    document.head.appendChild(s);
  });
}
function loginMsg(t, kind = "") { const m = document.getElementById("wlMsg"); if (m) { m.className = "wl-msg " + kind; m.textContent = t || ""; } }
async function showLogin(mode = "first", text = "") {
  let el = document.getElementById("webLogin");
  if (!el) { el = document.createElement("div"); el.id = "webLogin"; document.body.appendChild(el); }
  const dev = CFG.devLogin === true && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  el.className = "wl";
  el.innerHTML = `<div class="wl-box" role="dialog" aria-modal="true" aria-labelledby="wlTitle">
    <img src="${BETELMIX_LOGO}" alt="BetelMIX" class="wl-logo"><h1 id="wlTitle">MyFlow ERP</h1>
    <p class="muted">${mode === "expired" ? "Sua sessão expirou. Entre novamente com a mesma conta Google para voltar a sincronizar." : mode === "blocked" ? "" : "Entre com a conta Google que a empresa cadastrou para você."}</p>
    <div id="wlBtn" class="wl-btn"></div>
    ${dev ? `<form id="wlDev" class="wl-dev"><input class="in" name="email" placeholder="e-mail de teste (somente localhost)" autocomplete="off"><button class="btn">Entrar (teste)</button></form>` : ""}
    <div id="wlMsg" class="wl-msg" role="alert"></div>
    ${mode === "expired" ? `<button type="button" class="btn ghost" id="wlOffline">Continuar sem sincronizar</button>` : ""}
    <p class="wl-foot">Não usamos senha própria: o login é feito pelo Google.</p></div>`;
  el.hidden = false;
  if (text) loginMsg(text, "bad");
  document.getElementById("wlOffline")?.addEventListener("click", () => { el.hidden = true; });
  document.getElementById("wlDev")?.addEventListener("submit", e => { e.preventDefault(); const v = new FormData(e.target).get("email"); onCredential({ credential: "test:" + String(v || "").trim() }); });
  if (!navigator.onLine) { loginMsg("Sem internet. O primeiro acesso (e o login depois que a sessão expira) precisa de conexão.", "bad"); window.addEventListener("online", () => showLogin(mode), { once: true }); return; }
  if (!CFG.googleClientId || /COLE_AQUI/.test(CFG.googleClientId)) { if (!dev) loginMsg("Configuração pendente: preencha googleClientId e apiUrl no arquivo config.js.", "bad"); return; }
  try {
    await loadGis();
    google.accounts.id.initialize({ client_id: CFG.googleClientId, callback: onCredential, auto_select: mode === "expired", cancel_on_tap_outside: false, itp_support: true, use_fedcm_for_prompt: true });
    google.accounts.id.renderButton(document.getElementById("wlBtn"), { theme: "outline", size: "large", text: "signin_with", shape: "pill", locale: "pt-BR", width: 280 });
  } catch (e) { loginMsg(e.message, "bad"); }
}
async function onCredential(resp) {
  loginMsg("Conferindo o seu acesso…");
  try {
    const r = await api("login", { idToken: resp.credential });
    const prev = W.session?.me?.email || await IDB.get("lastEmail");
    if (prev && prev !== r.me.email) {
      if (pending()) { loginMsg(`Há ${pending()} alteração(ões) de ${prev} ainda não enviadas neste aparelho. Entre com essa conta para enviá-las antes de trocar de usuário.`, "bad"); return; }
      await wipeLocal();
    }
    W.session = { token: r.token, me: r.me }; W.me = r.me;
    await IDB.set("session", W.session); await IDB.set("lastEmail", r.me.email);
    document.getElementById("webLogin").hidden = true;
    W.status = "idle";
    if (!W.ready) startApp(); else { render(); Sync.schedule(0); }
  } catch (e) { loginMsg(e.message, "bad"); }
}
async function wipeLocal() {
  COLLS.forEach(c => S[c] = []); S.settings = { theme: S.settings.theme };
  W.base = {}; W.outbox = {}; W.meta = { rev: 0, lastSync: "", visible: null }; W.conflicts = []; W.baseSettings = {};
  try { await IDB.clear(); } catch (_) { }
}
async function blockAndWipe(msg) {
  W.status = "blocked"; W.session = null; W.ready = false;
  await wipeLocal(); render(); showLogin("blocked", msg);
}
async function logout() {
  const p = pending() + W.uploadsPending;
  const go = async () => { W.ready = false; await wipeLocal(); W.session = null; try { google?.accounts?.id?.disableAutoSelect?.(); } catch (_) { } location.reload(); };
  if (p) confirmBox(`<b>${p} alteração(ões) ainda não foram enviadas</b> e serão perdidas se você sair agora. Sincronize antes, se possível. Sair mesmo assim?`, go, "Sair e descartar");
  else confirmBox("Sair deste aparelho? Os dados guardados aqui serão apagados; tudo continua salvo no servidor.", go, "Sair");
}

/* ---------- anexos ---------- */
function blobToB64(blob) { return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1] || ""); r.onerror = () => rej(r.error); r.readAsDataURL(blob); }); }
function b64ToBlob(b64, mime) { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Blob([u], { type: mime || "application/octet-stream" }); }
async function queueUpload(docId, file) {
  if (file.size > MAX_UPLOAD_MB * 1048576) throw new Error(`${file.name}: o limite na versão web é ${MAX_UPLOAD_MB} MB por arquivo.`);
  await IDB.set("up:" + docId, { docId, blob: file, name: file.name, mime: file.type || "application/octet-stream" });
  W.uploadsPending = (await IDB.keys("up:")).length; updatePill(); Sync.schedule(1200);
}
window.OneDriveSync = {
  get connected() { return !!W.session; },
  schedule() { Sync.schedule(); }, autoConnect() { }, refresh() { Sync.schedule(0); },
  connect() { toast("Na versão web os dados ficam no Google. Não é preciso conectar o OneDrive."); }, disconnect() { },
  documentUrl(d) { return d?.webUrl || ""; },
  async uploadDocument(file, category, reference) {
    if (!file) throw new Error("Selecione um arquivo para enviar.");
    const id = uid(); await queueUpload(id, file);
    return { id, fileName: file.name, category, reference: String(reference || "").trim(), sizeBytes: file.size, uploadedAt: nowISO(), storage: "drive", pendingUpload: true, mime: file.type || "" };
  }
};
async function openDoc(id) {
  const doc = byId("docs", id); if (!doc) return;
  const w = window.open("", "_blank");
  let it = await IDB.get("fc:" + id) || await IDB.get("up:" + id);
  if (!it) {
    if (!doc.driveFileId) { w?.close(); toast(doc.webUrl ? "Este anexo está no OneDrive antigo e ainda não foi enviado ao Google Drive." : "Este anexo ainda não foi enviado ao servidor."); return; }
    if (!navigator.onLine) { w?.close(); toast("Sem internet: este anexo ainda não foi baixado neste aparelho."); return; }
    toast("Baixando anexo…");
    try { const r = await api("getFile", { docId: id, fileId: doc.driveFileId }, 300000); it = { blob: b64ToBlob(r.data, r.mime), name: r.name, mime: r.mime }; await IDB.set("fc:" + id, it); }
    catch (e) { w?.close(); toast(e.message); return; }
  }
  const url = URL.createObjectURL(it.blob);
  if (w) w.location.href = url; else { const a = document.createElement("a"); a.href = url; a.download = it.name || "anexo"; a.click(); }
  setTimeout(() => URL.revokeObjectURL(url), 120000);
}

/* ---------- integração com o app ---------- */
Store.loadLocal = function () { };
Store.saveLocal = function () { if (!W.ready) return; detect(); persistSoon(); Sync.schedule(); };
const _put = Store.put.bind(Store), _del = Store.del.bind(Store);
Store.put = function (c, obj) {
  const old = c === "settings" ? S.settings : (obj && obj.id ? byId(c, obj.id) : null);
  const msg = clientCheck(c, old ? clean(old) : null, obj);
  if (msg) { denyToast(msg); return Promise.resolve(); }
  return _put(c, obj);
};
Store.del = function (c, id) {
  const old = byId(c, id), msg = clientCheck(c, old, null);
  if (msg) { denyToast(msg); return Promise.resolve(); }
  return _del(c, id);
};

const _render = render, _viewHTML = viewHTML, _docLinkHTML = docLinkHTML;
HASH.usuarios = "usuarios";
viewHTML = function () {
  if (UI.view === "usuarios") return isAdmin() ? vUsers() : noAccess();
  const m = VIEW_MODULE[UI.view];
  if (m && level(m) < 1) return noAccess(m);
  return _viewHTML();
};
function noAccess(m) { return `<div class="ph"><div><h1>Sem acesso</h1><div class="sub">${m ? `Seu usuário não tem acesso ao módulo ${esc(MODULE_LABELS[m])}.` : "Esta tela é restrita aos administradores."}</div></div></div>${emptyBox("Peça ao administrador para liberar o acesso em Controle de Usuários.")}`; }
docLinkHTML = function (d, cls = "fin-proof") {
  if (d && (d.driveFileId || d.pendingUpload)) { const n = esc(d.fileName || "Documento"); return `<button type="button" class="${cls} link-btn" data-a="webOpenDoc" data-id="${esc(d.id)}" title="Abrir ${n}">📎 ${n}${d.pendingUpload ? ' <small class="muted">(aguardando envio)</small>' : ""}</button>`; }
  return _docLinkHTML(d, cls);
};
render = function () { _render(); try { afterRender(); } catch (e) { console.error(e); } };

function afterRender() {
  if (!W.ready) return;
  const side = document.getElementById("side");
  if (side) {
    side.querySelectorAll('button[data-a="nav"]').forEach(b => { const m = VIEW_MODULE[b.dataset.v]; if (m && level(m) < 1) b.remove(); });
    side.querySelectorAll(".navgrp").forEach(g => { let n = g.nextElementSibling; if (!n || n.classList.contains("navgrp")) g.remove(); });
    const foot = side.querySelector(".side-foot");
    foot?.querySelector(".sync")?.remove();   // status antigo (OneDrive/navegador): a versão web usa o indicador do topo
    foot?.querySelectorAll(":scope > .muted").forEach(el => { const co = S.settings.empresa || {}; el.textContent = co.fantasia || co.razao || "Empresa não configurada"; });
    if (foot && isAdmin() && !foot.querySelector('[data-v="usuarios"]')) foot.insertAdjacentHTML("afterbegin", `<button class="${UI.view === "usuarios" ? "on" : ""}" data-a="nav" data-v="usuarios">${ic("users")}<span>Controle de Usuários</span></button>`);
    if (foot && !side.querySelector(".web-user")) foot.insertAdjacentHTML("beforeend", `<div class="web-user"><div><b>${esc(W.me?.name || W.me?.email || "")}</b><span>${esc(W.me?.email || "")} · ${isAdmin() ? "Administrador" : "Usuário"}</span></div><button class="icon-btn" data-a="webLogout" title="Sair deste aparelho" aria-label="Sair deste aparelho">${ic("x")}</button></div>`);
  }
  const nq = document.querySelector('.top [data-a="newQuote"]'); if (nq) nq.hidden = level("orcamentos") < 2;
  const m = VIEW_MODULE[UI.view];
  document.body.classList.toggle("web-ro", !!m && level(m) === 1);
  if (UI.view === "ajustes") {
    const b = document.querySelector('#content [data-a="connectOneDrive"]'), sec = b?.closest("section,.sec,.panel");
    if (sec) sec.outerHTML = cloudCard();
  }
  if (UI.view === "painel" && isAdmin() && W.meta.rev === 0 && W.status === "ok") {
    document.getElementById("content")?.insertAdjacentHTML("afterbegin", `<div class="banner web-setup"><b>O servidor ainda não tem dados.</b><span>Importe o arquivo dados.json do app do Windows para trazer tudo o que já existe, ou comece do zero.</span><span class="sp"></span><button class="btn primary sm" data-a="webImport">Importar dados do app Windows</button><button class="btn sm" data-a="webStartEmpty">Começar sem dados</button></div>`);
  }
  mobileTables();
  updatePill();
}

/* No celular, as tabelas da tela principal viram cartões (CSS em web.css, classe .mcards).
   Aqui cada célula recebe o nome da coluna (data-label), e células vazias ("—") são marcadas para sumir no cartão. */
let mtObs = null, mtTimer = 0;
function watchMobileTables() {
  const c = document.getElementById("content");
  if (!c || mtObs) return;
  mtObs = new MutationObserver(() => { clearTimeout(mtTimer); mtTimer = setTimeout(() => mobileTables(), 60); });
  mtObs.observe(c, { childList: true, subtree: true });
}
function mobileTables(root) {
  watchMobileTables();
  (root || document.getElementById("content") || document).querySelectorAll(".tbwrap > table.tb").forEach(t => {
    if (t.classList.contains("wu-mtable")) return;          // matriz de permissões continua como tabela
    const heads = [...t.querySelectorAll("thead th")].map(th => th.textContent.replace(/[↑↓▲▼]/g, "").replace(/\s+/g, " ").trim());
    if (!heads.length) return;
    t.classList.add("mcards");
    t.querySelectorAll("tbody tr").forEach(tr => {
      [...tr.children].forEach((td, i) => {
        const h = heads[i] || "";
        if (h) td.setAttribute("data-label", h); else td.classList.add("m-full");
        if (/^(ações|acoes)$/i.test(h) || td.querySelector(":scope > .btn, :scope > .icon-btn")) td.classList.add("m-act");
        const txt = td.textContent.trim();
        td.classList.toggle("m-empty", txt === "—" || txt === "-" || (txt === "" && !td.querySelector("button,input,select,img,svg")));
      });
    });
  });
}

function cloudCard() {
  return `<section class="sec web-cloud"><h2>Dados na nuvem (Google)</h2>
  <div class="muted" style="font-size:12.5px;margin-bottom:10px">Na versão web, os dados ficam na planilha do Google da empresa e os anexos no Google Drive. Este aparelho guarda uma cópia para funcionar sem internet.</div>
  <div class="li"><span>Situação</span><b>${esc(pillText())}</b></div>
  <div class="li"><span>Última sincronização</span><b>${W.meta.lastSync ? fmtDT(W.meta.lastSync) : "—"}</b></div>
  <div class="li"><span>Conectado como</span><b>${esc(W.me?.email || "")} · ${isAdmin() ? "Administrador" : "Usuário"}</b></div>
  <div class="row" style="margin-top:10px;gap:8px;flex-wrap:wrap"><button class="btn primary" data-a="webSyncNow">Sincronizar agora</button><button class="btn" data-a="webSyncPanel">Ver pendências e conflitos</button>${isAdmin() ? `<button class="btn" data-a="webImport">Importar dados do app Windows</button><button class="btn" data-a="webImportFiles">Enviar anexos antigos para o Drive</button>` : ""}<button class="btn ghost" data-a="webLogout">Sair deste aparelho</button></div></section>`;
}

/* ---------- importação (migração do app Windows) ---------- */
function importModal() {
  if (!isAdmin()) return toast("Somente administradores podem importar dados.");
  modal({ title: "Importar dados do app Windows", ok: "Importar", body: `<div class="muted" style="font-size:13px;margin-bottom:10px">Escolha o arquivo <b>dados.json</b> (pasta do OneDrive configurada no app do Windows) ou um backup exportado em Configurações. Os registros são copiados para a planilha. <b>Nada é apagado.</b> Por padrão, registros que já existem no servidor com o mesmo código são mantidos.</div>
    <label class="f">Arquivo<input class="in" type="file" name="file" accept=".json,application/json" required></label>
    <label class="f" style="flex-direction:row;align-items:center;gap:8px"><input type="checkbox" name="overwrite"> Substituir registros que já existem no servidor pela versão do arquivo</label>
    <div id="webImpLog" class="muted" style="font-size:12.5px;margin-top:8px"></div>`,
    onSubmit: (f, form) => { runImport(form.querySelector('input[name="file"]').files[0], !!f.overwrite); return false; } });
}
async function runImport(file, overwrite) {
  const log = t => { const el = document.getElementById("webImpLog"); if (el) el.innerHTML = t; };
  if (!file) return toast("Escolha o arquivo dados.json.");
  if (!navigator.onLine) return toast("A importação precisa de internet.");
  let d; try { d = JSON.parse(await file.text()); } catch (_) { return log("Não foi possível ler o arquivo: ele não é um JSON válido."); }
  if (!d || typeof d !== "object" || !COLLS.some(c => Array.isArray(d[c]))) return log("O arquivo não parece ser do MYFLOW ERP (dados.json ou backup).");
  const btn = document.querySelector("#mform button[type=submit]"); if (btn) btn.disabled = true;
  const tot = { inserted: 0, replaced: 0, skipped: 0 }, lines = [];
  try {
    for (const c of [...COLLS, "settings"]) {
      const recs = c === "settings" ? (d.settings && Object.keys(d.settings).length ? [syncedSettings(d.settings)] : []) : (d[c] || []).filter(x => x && x.id);
      for (let i = 0; i < recs.length; i += 300) {
        log(`Enviando ${esc(c)}… ${Math.min(i + 300, recs.length)} de ${recs.length}<br>${lines.join("<br>")}`);
        const r = await api("importRecords", { coll: c, records: recs.slice(i, i + 300), overwrite }, 300000);
        tot.inserted += r.inserted; tot.replaced += r.replaced || 0; tot.skipped += r.skipped;
      }
      if (recs.length) lines.push(`${esc(c)}: ${recs.length} registro(s) lidos`);
    }
    log(`<b>Importação concluída.</b> Novos: ${tot.inserted} · substituídos: ${tot.replaced} · já existiam (mantidos): ${tot.skipped}.<br>Agora recarregando os dados do servidor…`);
    W.meta.rev = 0; await Sync.run();
    toast(`Importação concluída: ${tot.inserted} novos, ${tot.replaced} substituídos, ${tot.skipped} mantidos.`);
    closeModal();
    const old = live(S.docs).filter(x => !x.driveFileId && (x.onedrivePath || x.localPath)).length;
    if (old) toast(`${old} anexo(s) ainda estão só no OneDrive. Use "Enviar anexos antigos para o Drive" em Configurações.`);
  } catch (e) { log(`<span style="color:var(--danger)">Falhou: ${esc(e.message)}</span><br>Nada do que já foi enviado se perde: rode de novo que os registros repetidos são ignorados.`); }
  finally { if (btn) btn.disabled = false; }
}
function importFilesModal() {
  if (!isAdmin()) return;
  const old = live(S.docs).filter(x => !x.driveFileId && !x.pendingUpload && (x.onedrivePath || x.localPath));
  if (!old.length) return toast("Não há anexos antigos para enviar.");
  modal({ title: "Enviar anexos antigos para o Google Drive", ok: "Enviar", body: `<div class="muted" style="font-size:13px;margin-bottom:10px">${old.length} anexo(s) ainda estão só no OneDrive. Escolha a pasta <b>Documentos</b> do ERP no OneDrive deste computador (por exemplo, OneDrive\\BetelMIX\\Documentos). O app procura cada arquivo pelo nome e coloca na fila de envio.</div><label class="f">Pasta<input class="in" type="file" name="dir" webkitdirectory multiple></label>`,
    onSubmit: (f, form) => {
      const files = [...(form.querySelector('input[name="dir"]').files || [])], byName = new Map(files.map(x => [x.name, x]));
      let ok = 0, miss = 0;
      (async () => {
        for (const d of old) { const name = String(d.onedrivePath || d.localPath || "").split(/[\\/]/).pop(), file = byName.get(name); if (!file) { miss++; continue; } try { await queueUpload(d.id, file); W.quiet = true; try { Store.put("docs", { ...d, pendingUpload: true }); } finally { W.quiet = false; } ok++; } catch (e) { miss++; } }
        toast(`${ok} anexo(s) na fila de envio${miss ? `; ${miss} não encontrado(s) na pasta` : ""}.`);
      })();
    } });
}

/* ---------- Controle de Usuários ---------- */
async function loadUsers() {
  W.usersErr = ""; W.usersLoading = true; scheduleRender(true);
  try { const r = await api("listUsers"); W.users = r.users; W.audit = r.audit; }
  catch (e) { W.usersErr = e.message; if (e.code === "SESSION" || e.code === "INACTIVE") handleErr(e); }
  finally { W.usersLoading = false; scheduleRender(true); }
}
function permSummary(u) {
  if (u.role === "admin") return "Acesso total";
  const mods = Object.entries(u.modules || {}).map(([m, v]) => `${MODULE_LABELS[m] || m}${v === "ver" ? " (ver)" : ""}`);
  const acts = Object.keys(u.actions || {}).map(a => ({ excluir: "excluir", baixa: "baixa financeira", folha: "folha", exportar: "exportar" })[a] || a);
  return (mods.length ? mods.join(", ") : "Nenhum módulo") + (acts.length ? ` · Ações: ${acts.join(", ")}` : "");
}
function auditText(x) {
  const d = x.details; if (!d || typeof d !== "object") return esc(String(d || ""));
  if (Array.isArray(d)) return esc(d.map(y => `${y.c || ""} ${y.msg || ""}`).join("; "));
  const fmtV = v => Array.isArray(v) ? v.join(", ") || "nenhuma" : v && typeof v === "object" ? Object.entries(v).map(([k, y]) => `${MODULE_LABELS[k] || k}: ${y}`).join(", ") || "nenhum" : String(v);
  return esc(Object.entries(d).map(([k, v]) => Array.isArray(v) && v.length === 2 && (typeof v[0] !== "string" || k !== "acoes") && k !== "acoes" ? `${k}: ${fmtV(v[0])} → ${fmtV(v[1])}` : k === "acoes" && Array.isArray(v) && Array.isArray(v[0]) ? `ações: ${fmtV(v[0])} → ${fmtV(v[1])}` : `${k}: ${fmtV(v)}`).join(" · "));
}
function vUsers() {
  if (W.users === null && !W.usersLoading && !W.usersErr && navigator.onLine) setTimeout(loadUsers, 0);
  const q = (W.userQ || "").toLowerCase(), f = W.userF || "all";
  const list = (W.users || []).filter(u => (f === "all" || (f === "ativos" ? u.active : !u.active)) && (!q || `${u.name} ${u.email}`.toLowerCase().includes(q)));
  return `<div class="ph"><div><h1>Controle de Usuários</h1><div class="sub">Quem acessa o ERP, com qual perfil, em quais módulos e com quais ações.</div></div><span class="sp"></span><button class="btn" data-a="wuReload">Atualizar</button><button class="btn primary" data-a="wuNew">${ic("plus")}Novo usuário</button></div>
  ${!navigator.onLine ? `<div class="banner">O Controle de Usuários precisa de internet: as permissões valem no servidor.</div>` : ""}
  ${W.usersErr ? `<div class="banner" role="alert" style="background:color-mix(in srgb,var(--danger) 14%,transparent)">${esc(W.usersErr)}</div>` : ""}
  <div class="row fin-filters"><input class="in" id="wuQ" placeholder="Buscar por nome ou e-mail" value="${esc(W.userQ || "")}" data-c="wuFilter" data-k="userQ"><select class="in" data-c="wuFilter" data-k="userF">${opts([["all", "Todos"], ["ativos", "Ativos"], ["inativos", "Desativados"]], f)}</select><span class="sp"></span><span class="muted">${list.length} usuário(s)</span></div>
  ${W.usersLoading && W.users === null ? `<div class="banner" role="status">Carregando usuários…</div>` : list.length ? `<div class="tbwrap"><table class="tb wu-table"><thead><tr><th>Usuário</th><th>Perfil</th><th>Situação</th><th>Acesso</th><th>Último login</th><th></th></tr></thead><tbody>${list.map(u => `<tr class="${u.active ? "" : "wu-off"}"><td><b>${esc(u.name || "—")}</b><div class="muted">${esc(u.email)}</div></td><td><span class="wu-role ${u.role}">${u.role === "admin" ? "Administrador" : "Usuário"}</span></td><td>${u.active ? '<span class="wu-on">Ativo</span>' : '<span class="wu-offb">Desativado</span>'}</td><td class="wu-perm">${esc(permSummary(u))}</td><td>${u.lastLogin ? fmtDT(u.lastLogin) : "—"}</td><td class="wu-act"><button class="btn sm" data-a="wuEdit" data-v="${esc(u.email)}">Editar</button><button class="btn sm ${u.active ? "ghost" : ""}" data-a="wuToggle" data-v="${esc(u.email)}">${u.active ? "Desativar" : "Ativar"}</button>${u.email !== W.me?.email ? `<button class="btn sm ghost wu-del" data-a="wuDelete" data-v="${esc(u.email)}">Excluir</button>` : ""}</td></tr>`).join("")}</tbody></table></div>` : emptyBox(W.users ? "Nenhum usuário encontrado." : "Os usuários aparecem aqui quando houver conexão.")}
  <section class="sec" style="margin-top:18px"><h2>Histórico de alterações e acessos</h2><div class="muted" style="font-size:12.5px;margin-bottom:8px">Registrado pelo servidor: quem fez, quando e o que mudou.</div>${W.audit.length ? `<div class="tbwrap"><table class="tb"><thead><tr><th>Data e hora</th><th>Quem</th><th>Ação</th><th>Alvo</th><th>Detalhes</th></tr></thead><tbody>${W.audit.slice(0, 200).map(x => `<tr><td>${fmtDT(x.at)}</td><td>${esc(x.who)}</td><td>${esc(x.action)}</td><td>${esc(x.target)}</td><td class="wu-det">${auditText(x)}</td></tr>`).join("")}</tbody></table></div>` : emptyBox("Sem registros ainda.")}</section>`;
}
function userModal(u) {
  const isNew = !u; u = u || { email: "", name: "", role: "user", active: true, modules: {}, actions: {} };
  const radio = (m, v, l) => `<label class="wu-r"><input type="radio" name="m_${m}" value="${v}" ${((u.modules || {})[m] || "") === v ? "checked" : ""}><span>${l}</span></label>`;
  modal({ title: isNew ? "Novo usuário" : "Editar usuário", ok: isNew ? "Cadastrar" : "Salvar", body: `<div class="formgrid">
    <label class="f">Nome<input class="in" name="name" value="${esc(u.name || "")}" ${isNew ? "autofocus" : ""}></label>
    <label class="f">E-mail da conta Google<input class="in" name="email" type="email" value="${esc(u.email)}" required autocomplete="off">${isNew ? "" : `<small class="muted wu-mailnote" hidden>Ao salvar, o e-mail é trocado: atividades, solicitações e pedidos da pessoa passam para o novo e-mail, e ela precisa entrar de novo com a nova conta Google.</small>`}</label>
    <label class="f">Perfil<select class="in" name="role" data-c="wuRole"><option value="user" ${u.role !== "admin" ? "selected" : ""}>Usuário (acesso conforme as permissões abaixo)</option><option value="admin" ${u.role === "admin" ? "selected" : ""}>Administrador (acesso total e Controle de Usuários)</option></select></label>
    <label class="f" style="flex-direction:row;align-items:center;gap:8px;margin-top:22px"><input type="checkbox" name="active" ${u.active ? "checked" : ""}> Usuário ativo</label></div>
    <div class="wu-perms ${u.role === "admin" ? "is-admin" : ""}" id="wuPerms">
     <div class="wu-adminnote">Administradores têm acesso total. As permissões abaixo valem para o perfil Usuário.</div>
     <div class="wu-h"><b>Módulos e telas</b><span class="sp"></span><button type="button" class="btn sm ghost" data-a="wuPreset" data-v="">Nenhum</button><button type="button" class="btn sm ghost" data-a="wuPreset" data-v="ver">Ver tudo</button><button type="button" class="btn sm ghost" data-a="wuPreset" data-v="editar">Editar tudo</button></div>
     <div class="tbwrap"><table class="tb wu-mtable"><thead><tr><th>Módulo</th><th>Sem acesso</th><th>Ver</th><th>Ver e editar</th></tr></thead><tbody>${Object.keys(MODULE_LABELS).map(m => `<tr><td>${esc(MODULE_LABELS[m])}</td><td>${radio(m, "", "Sem acesso")}</td><td>${radio(m, "ver", "Ver")}</td><td>${radio(m, "editar", "Editar")}</td></tr>`).join("")}</tbody></table></div>
     <div class="wu-h" style="margin-top:12px"><b>Ações</b></div>
     <div class="wu-acts">${Object.entries(ACTION_LABELS).map(([a, l]) => `<label><input type="checkbox" name="a_${a}" ${(u.actions || {})[a] ? "checked" : ""}> ${esc(l)}</label>`).join("")}</div>
     <div class="muted" style="font-size:12px;margin-top:8px">Todos os usuários podem consultar os nomes de clientes, fornecedores, produtos e projetos, porque outras telas dependem deles. Alterar exige o módulo correspondente com "Ver e editar".</div>
    </div>`,
    onSubmit: (f, form) => {
      const user = { email: (f.email || u.email).trim().toLowerCase(), name: (f.name || "").trim(), role: f.role, active: !!form.querySelector('input[name="active"]').checked, modules: {}, actions: {} };
      Object.keys(MODULE_LABELS).forEach(m => { const v = form.querySelector(`input[name="m_${m}"]:checked`)?.value; if (v) user.modules[m] = v; });
      Object.keys(ACTION_LABELS).forEach(a => { if (form.querySelector(`input[name="a_${a}"]`)?.checked) user.actions[a] = true; });
      if (!user.email) { toast("Informe o e-mail."); return false; }
      if (!isNew && user.email !== u.email) { changeEmailThenSave(u.email, user); return false; }
      saveUser(user, isNew ? "create" : "update");
      return false;
    } });
  if (!isNew) { const inp = document.querySelector('#mform input[name="email"]'), n = document.querySelector("#mform .wu-mailnote"); inp?.addEventListener("input", () => { if (n) n.hidden = inp.value.trim().toLowerCase() === u.email; }); }
}
async function changeEmailThenSave(oldEmail, user) {
  if (!navigator.onLine) return toast("Sem internet: o Controle de Usuários precisa de conexão.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user.email)) return toast("Informe um e-mail válido (conta Google).");
  const btn = document.querySelector("#mform button[type=submit]"); if (btn) btn.disabled = true;
  try {
    const r = await api("changeUserEmail", { oldEmail, newEmail: user.email });
    toast(`E-mail trocado para ${r.user.email}${r.registros ? ` (${r.registros} registro(s) atualizados)` : ""}.`);
    if (btn) btn.disabled = false;
    await saveUser({ ...user, email: r.user.email }, "update");
  } catch (e) { toast(e.message); if (e.code === "SESSION") handleErr(e); if (btn) btn.disabled = false; }
}
async function saveUser(user, mode, closeAfter = true) {
  if (!navigator.onLine) return toast("Sem internet: o Controle de Usuários precisa de conexão.");
  const btn = document.querySelector("#mform button[type=submit]"); if (btn) btn.disabled = true;
  try {
    const r = await api("saveUser", { user, mode });
    toast(r.changed === false ? "Nada mudou." : mode === "create" ? "Usuário cadastrado." : "Usuário atualizado.");
    if (closeAfter && document.getElementById("mform")) closeModal();
    if (r.user.email === W.me?.email) setMe(r.user);
    await loadUsers();
  } catch (e) { toast(e.message); if (e.code === "SESSION") handleErr(e); }
  finally { if (btn) btn.disabled = false; }
}

/* ---------- ações e eventos ---------- */
Object.assign(A, {
  webSyncPanel: () => openSyncPanel(),
  webSyncNow: () => { if (!navigator.onLine) return toast("Sem internet agora. As alterações serão enviadas quando a conexão voltar."); Sync.schedule(0); toast("Sincronizando…"); },
  webLogout: () => logout(),
  webRelogin: () => { closeModal(); showLogin("expired"); },
  webOpenDoc: d => openDoc(d.id),
  webImport: () => importModal(),
  webImportFiles: () => importFilesModal(),
  webStartEmpty: () => confirmBox("Começar com o servidor vazio? Você ainda pode importar os dados do app do Windows depois.", () => { runLocalAutomations(); W.meta.rev = W.meta.rev || 0; Store.saveLocal(); toast("Pronto. Cadastre a empresa em Configurações."); }, "Começar"),
  webConfMine: d => { const x = W.conflicts[+d.v]; if (!x) return; const msg = clientCheck(x.c, x.server, x.mine); if (msg) return toast(msg); if (x.c === "settings") return; const i = S[x.c].findIndex(r => r.id === x.id); if (x.mine) { if (i >= 0) S[x.c][i] = x.mine; else S[x.c].push(x.mine); } else if (i >= 0) S[x.c].splice(i, 1); W.conflicts.splice(+d.v, 1); detect(); if (W.outbox[x.k]) W.outbox[x.k].baseRev = x.rev; persistSoon(); closeModal(); render(); Sync.schedule(0); toast("Sua versão será enviada ao servidor."); },
  webConfDrop: d => { W.conflicts.splice(+d.v, 1); persistSoon(); closeModal(); openSyncPanel(); updatePill(); },
  wuReload: () => loadUsers(),
  wuNew: () => userModal(null),
  wuEdit: d => { const u = (W.users || []).find(x => x.email === d.v); if (u) userModal(u); },
  wuToggle: d => { const u = (W.users || []).find(x => x.email === d.v); if (!u) return; const on = !u.active; confirmBox(on ? `Ativar o acesso de <b>${esc(u.name || u.email)}</b>?` : `Desativar o acesso de <b>${esc(u.name || u.email)}</b>? As sessões abertas dele são encerradas no servidor imediatamente.`, () => saveUser({ ...u, active: on }, "update", false), on ? "Ativar" : "Desativar"); },
  wuDelete: d => { const u = (W.users || []).find(x => x.email === d.v); if (!u) return;
    confirmBox(`Excluir o usuário <b>${esc(u.name || u.email)}</b> (${esc(u.email)})?<br><br>Ele some do Controle de Usuários e perde o acesso na hora. O que ele registrou (O.S., atividades, lançamentos, histórico) continua no sistema. A exclusão fica registrada no histórico e não pode ser desfeita; para voltar, cadastre de novo. Se a ideia é só bloquear por um tempo, use <b>Desativar</b>.`, async () => {
      if (!navigator.onLine) return toast("Sem internet: o Controle de Usuários precisa de conexão.");
      try { await api("deleteUser", { email: u.email }); toast("Usuário excluído."); await loadUsers(); } catch (e) { toast(e.message); if (e.code === "SESSION") handleErr(e); } }, "Excluir"); },
  wuPreset: d => { document.querySelectorAll('#wuPerms input[type=radio]').forEach(r => { r.checked = r.value === d.v; }); },
  wipeAll: () => toast("Na versão web, \"Apagar todos os dados\" foi desativado para proteger os registros da empresa."),
  connectOneDrive: () => window.OneDriveSync.connect(), refreshOneDrive: () => Sync.schedule(0), disconnectOneDrive: () => toast("Na versão web os dados ficam no Google.")
});
Object.assign(C, {
  wuFilter: el => { W[el.dataset.k] = el.value; render(); },
  wuRole: el => { document.getElementById("wuPerms")?.classList.toggle("is-admin", el.value === "admin"); },
  importData: el => { const f = el.files && el.files[0]; el.value = ""; if (!f) return; if (!isAdmin()) return toast("Somente administradores podem importar dados."); importModal(); }
});
// exportações dependem da ação "exportar"
for (const k of Object.keys(A)) if (/pdf|export|csv|backup/i.test(k) && !/^web/.test(k)) { const fn = A[k]; A[k] = (...args) => can("exportar") ? fn(...args) : toast("Seu usuário não tem permissão para exportar."); }
document.addEventListener("input", e => { if (e.target?.id === "wuQ") { W.userQ = e.target.value; clearTimeout(W._qt); W._qt = setTimeout(() => { render(); const i = document.getElementById("wuQ"); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 250); } });
window.addEventListener("online", () => { if (W.status === "offline") W.status = "idle"; updatePill(); Sync.schedule(300); });
window.addEventListener("offline", () => setStatus("offline"));
document.addEventListener("visibilitychange", () => { if (document.hidden) { detect(); persistNow(); } else Sync.schedule(500); });
window.addEventListener("pagehide", () => { detect(); persistNow(); });

/* ---------- service worker (funcionamento offline) ---------- */
function registerSW() {
  if (!("serviceWorker" in navigator) || !/^https:|^http:\/\/(localhost|127\.0\.0\.1)/.test(location.href)) return;
  navigator.serviceWorker.register("./sw.js").then(reg => {
    const aviso = () => { if (document.getElementById("webUpd")) return; document.body.insertAdjacentHTML("beforeend", `<div id="webUpd" class="web-upd" role="alert"><span>Nova versão do app disponível.</span><button type="button" class="btn sm primary" id="webUpdBtn">Atualizar agora</button></div>`);
      document.getElementById("webUpdBtn").addEventListener("click", () => { detect(); persistNow().then(() => location.reload()); }); };
    const watch = nw => nw?.addEventListener("statechange", () => { if (nw.state === "installed" && navigator.serviceWorker.controller) aviso(); });
    if (reg.waiting && navigator.serviceWorker.controller) aviso();
    reg.addEventListener("updatefound", () => watch(reg.installing));
    // o app instalado procura atualização ao abrir/voltar para a tela e a cada 30 minutos
    let last = Date.now(); const check = () => { if (Date.now() - last < 60000) return; last = Date.now(); reg.update().catch(() => {}); };
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") check(); });
    setInterval(() => { last = 0; check(); }, 30 * 60000);
  }).catch(e => console.warn("service worker:", e));
}

/* ---------- inicialização ---------- */
function startApp() {
  W.ready = true; Store.mode = "local";
  document.getElementById("webLogin")?.setAttribute("hidden", "");
  if (!document.getElementById("webSync")) document.getElementById("bellBtn")?.insertAdjacentHTML("beforebegin", `<button class="web-sync idle" id="webSync" data-a="webSyncPanel" type="button"></button>`);
  applyTheme(); fromHash();
  if (W.meta.rev > 0) runLocalAutomations();
  render(); updatePill();
  Sync.schedule(0);
  setInterval(() => { if (!document.hidden) Sync.schedule(0); }, 60000);
}
async function boot() {
  try { await IDB.open(); } catch (e) { document.getElementById("content").innerHTML = `<div class="banner" role="alert">Este navegador bloqueou o armazenamento local (navegação privada?). O ERP precisa dele para funcionar offline.</div>`; return; }
  try {
    const st = await IDB.get("state");
    if (st && st.data) { COLLS.forEach(c => S[c] = st.data[c] || []); S.settings = st.data.settings || {}; W.base = st.base || {}; W.outbox = st.outbox || {}; W.meta = { rev: 0, lastSync: "", visible: null, ...(st.meta || {}) }; W.conflicts = st.conflicts || []; W.baseSettings = st.baseSettings || {}; }
    W.session = await IDB.get("session"); W.uploadsPending = (await IDB.keys("up:")).length;
  } catch (e) { console.error(e); }
  registerSW();
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => { });
  if (!W.session) { applyTheme(); showLogin("first"); return; }
  W.me = W.session.me;
  startApp();
}
// usado por web-os.js (execução de O.S.)
Object.assign(W, { api, queueUpload, openDoc, detect, persistSoon, IDB, b64ToBlob, blobToB64, level, can, isAdmin, sync: Sync, clientCheck });
boot();
})();
