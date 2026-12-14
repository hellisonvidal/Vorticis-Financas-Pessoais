'use strict';
/* Lançamentos: lista com filtros, seleção em lote e formulário.
 * A mesma tela é montada três vezes: "Receitas" e "Despesas" (cada uma só com o seu tipo, categorias
 * e indicadores próprios) e "Todos os lançamentos" (inclui transferências). */
const TxScreens = (() => {
  const { $, $$, icon, esc } = { ...UI, esc: U.esc };
  const KIND = {
    receita: { title: 'Receitas', one: 'receita', novo: 'Nova receita', done: 'Recebido', pend: 'A receber', late: 'Atrasadas', cls: 'pos', ic: 'up' },
    despesa: { title: 'Despesas', one: 'despesa', novo: 'Nova despesa', done: 'Pago', pend: 'A pagar', late: 'Atrasadas', cls: 'neg', ic: 'down' },
  };
  const NEW_TITLE = { receita: 'Nova receita', despesa: 'Nova despesa', transferencia: 'Nova transferência' };

  function signed(t, accId) {
    if (t.type === 'transferencia') return accId ? F.effect(t, accId) : 0;
    return (t.type === 'receita' ? 1 : -1) * F.val(t);
  }
  function row(t, { accId = null, check = true, sel = null, kind = null } = {}) {
    const isT = t.type === 'transferencia';
    const v = signed(t, accId);
    const cat = isT ? 'Transferência' : F.catName(t.category_id);
    const color = isT ? '#2563eb' : F.catColor(t.category_id);
    const where = isT ? `${F.accName(t.account_id)} → ${F.accName(t.to_account_id)}` : F.accName(t.account_id);
    const pend = t.status === 'pendente';
    // nas telas de Receitas/Despesas o valor aparece sem sinal (a tela já diz o que é)
    const shown = kind && !accId ? U.money(F.val(t)) : isT && !accId ? U.money(t.amount) : U.money(v);
    const mcls = kind ? (t.estorno ? 'muted' : KIND[kind].cls) : isT && !accId ? '' : UI.moneyClass(v);
    const tagsX = (t.estorno ? ' <span class="badge info">estorno</span>' : '')
      + (!F.counted(t) && F.isCardCredit(t) ? ' <span class="badge" title="Crédito no cartão: não entra como receita (Configurações)">não é receita</span>' : '')
      + (F.isParcelado(t) ? ' <span class="badge">parcelado</span>' : '')
      + (t.partial_of ? ' <span class="badge info">parcial</span>' : '')
      + (pend && t.partial_paid_total > 0 ? ` <span class="badge info" title="Já baixado: ${U.money(t.partial_paid_total)}">restante</span>` : '');
    const pendLabel = t.date < U.today() ? 'atrasado' : t.type === 'receita' ? 'a receber' : t.type === 'despesa' ? 'a pagar' : 'pendente';
    return `<li class="tx ${pend ? 'pend' : ''}" data-id="${t.id}">
      ${check ? `<input type="checkbox" data-sel="${t.id}" ${sel && sel.has(t.id) ? 'checked' : ''} aria-label="Selecionar">` : ''}
      <span class="ic" style="background:${esc(color)}">${isT ? icon('transfer') : UI.initials(cat)}</span>
      <span class="info"><b>${esc(t.description)}${tagsX}</b><small>${esc(cat)} • ${esc(where)}${t.tags && t.tags.length ? ' • #' + t.tags.map(esc).join(' #') : ''}</small></span>
      <span class="val"><span class="money ${mcls}">${shown}</span>
      ${pend ? `<small><button class="badge warn" data-toggle="${t.id}" title="Marcar como ${t.type === 'receita' ? 'recebido' : 'pago'}">${pendLabel}</button>${!isT ? ` <button class="badge" data-partial="${t.id}" title="Registrar baixa parcial">parcial</button>` : ''}</small>` : ''}</span>
    </li>`;
  }
  function groupedList(list, opts = {}) {
    if (!list.length) return `<p class="empty">${opts.emptyText || 'Nenhum lançamento encontrado.'}</p>`;
    let h = '<ul class="txlist">'; let day = null; let dayTotal = 0; let buf = '';
    const val = (t) => (opts.kind && !opts.accId ? F.val(t) : signed(t, opts.accId));
    const flush = () => { if (day) h += `<li class="txday"><span>${U.fmtDate(day)} • ${['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'][U.parseISO(day).getDay()]}</span><span class="money">${opts.accId || !opts.noTotals ? U.money(dayTotal) : ''}</span></li>` + buf; buf = ''; dayTotal = 0; };
    list.forEach((t) => { if (t.date !== day) { flush(); day = t.date; } buf += row(t, opts); dayTotal += val(t); });
    flush();
    return h + '</ul>';
  }

  function bindList(root, accId, sel) {
    root.addEventListener('click', async (e) => {
      const pt = e.target.closest('[data-partial]');
      if (pt) { e.stopPropagation(); partialModal(Store.get('transactions', pt.dataset.partial)); return; }
      const tg = e.target.closest('[data-toggle]');
      if (tg) { e.stopPropagation(); const t = Store.get('transactions', tg.dataset.toggle); const upd = await Store.upsert('transactions', { ...t, status: 'efetivada' }); if (t.debt_id) await Debts.onTxStatusChange(t, upd); UI.toast(t.type === 'receita' ? 'Marcado como recebido' : t.type === 'despesa' ? 'Marcado como pago' : 'Marcado como efetivado', 'ok'); return; }
      if (e.target.matches('[data-sel]')) { e.stopPropagation(); return; }
      const li = e.target.closest('.tx[data-id]');
      if (li) form(Store.get('transactions', li.dataset.id), {}, accId);
    });
    root.addEventListener('change', (e) => {
      if (sel && e.target.matches('[data-sel]')) { e.target.checked ? sel.add(e.target.dataset.sel) : sel.delete(e.target.dataset.sel); App.render(); }
    });
  }

  /** Monta uma tela de lista. kind = 'receita' | 'despesa' | null (todos).
   *  embedded = lista dentro do Painel (usa o mês do Painel e não repete os indicadores) */
  function screen(kind, { embedded = false } = {}) {
  const K = kind ? KIND[kind] : null;
  const f = { mode: 'month', month: null, from: '', to: '', account: '', category: '', type: kind || '', status: '', q: '', parc: false };
  const sel = new Set();
  let limit = 300;

  function setFilter(o) { Object.assign(f, { account: '', category: '', type: kind || '', status: '', q: '', parc: false }, o); if (kind) f.type = kind; sel.clear(); limit = 300; }


  function range() {
    if (f.mode === 'all') return ['0000-01-01', '9999-12-31'];
    if (f.mode === 'range') return [f.from || '0000-01-01', f.to || '9999-12-31'];
    const ym = f.month || App.state.month; return [U.monthStart(ym), U.monthEnd(ym)];
  }
  function filtered() {
    const [from, to] = range(); const q = U.norm(f.q);
    const qMoney = U.parseMoney(f.q);
    return F.txs().filter((t) => {
      if (t.date < from || t.date > to) return false;
      if (kind && t.type !== kind) return false;
      if (kind && !F.counted(t, { includeAdjust: true })) return false; // ex.: crédito no cartão, se não for receita
      if (f.parc && !F.isParcelado(t)) return false;
      if (f.account && t.account_id !== f.account && t.to_account_id !== f.account) return false;
      if (f.category && (f.category === '__none' ? t.category_id || t.type === 'transferencia' : t.category_id !== f.category)) return false;
      if (f.type && t.type !== f.type) return false;
      if (f.status === 'atrasada') { if (t.status !== 'pendente' || t.date >= U.today()) return false; }
      else if (f.status && (t.status || 'efetivada') !== f.status) return false;
      if (q) {
        const hay = U.norm([t.description, t.notes, (t.tags || []).join(' '), F.catName(t.category_id), F.accName(t.account_id)].join(' '));
        if (!hay.includes(q) && !(qMoney !== null && Math.abs(qMoney) === t.amount)) return false;
      }
      return true;
    }).sort((a, b) => b.date.localeCompare(a.date) || (b.created_at || '').localeCompare(a.created_at || ''));
  }
  const sum = (l) => l.reduce((a, t) => a + F.val(t), 0);
  const cnt = (t) => F.counted(t, { includeAdjust: true });

  /** Indicadores da tela de Receitas/Despesas */
  function kindKpis(list) {
    const total = sum(list), done = sum(list.filter((t) => t.status !== 'pendente'));
    const pendL = list.filter((t) => t.status === 'pendente'), lateL = pendL.filter((t) => t.date < U.today());
    let cmp = '';
    if (f.mode === 'month' && !f.q && !f.category && !f.account && !f.status) {
      const prev = U.addMonthYM(f.month, -1), [a, b] = [U.monthStart(prev), U.monthEnd(prev)];
      const pt = sum(F.txs().filter((t) => t.type === kind && t.date >= a && t.date <= b && cnt(t)));
      if (pt) { const d = Math.round((total - pt) / pt * 100); cmp = d === 0 ? 'igual a ' + U.fmtMonth(prev).toLowerCase() : `${d > 0 ? '+' : ''}${d}% vs ${U.fmtMonth(prev).toLowerCase()}`; }
    }
    return `<div class="kpis">
      <div class="kpi has-ic t-${K.cls}"><div class="kic">${icon(K.ic)}</div><span>Total de ${K.title.toLowerCase()}</span><b class="money ${K.cls}">${U.money(total)}</b><small>${list.length} ${list.length === 1 ? K.one : K.title.toLowerCase()}${cmp ? ' • ' + cmp : ''}</small></div>
      <div class="kpi has-ic t-pos"><div class="kic">${icon('check')}</div><span>${K.done}</span><b class="money">${U.money(done)}</b><small>${total ? Math.round(done / total * 100) + '% do total' : '—'}</small></div>
      <a class="kpi has-ic t-warn" href="#" data-quick="pendente" style="color:inherit;text-decoration:none"><div class="kic">${icon('calendar')}</div><span>${K.pend}</span><b class="money">${U.money(sum(pendL))}</b><small>${pendL.length ? pendL.length + ' pendente(s) • ver' : 'nada pendente'}</small></a>
      <a class="kpi has-ic t-neg" href="#" data-quick="atrasada" style="color:inherit;text-decoration:none"><div class="kic">${icon('alert')}</div><span>${K.late}</span><b class="money ${lateL.length ? 'neg' : ''}">${U.money(sum(lateL))}</b><small>${lateL.length ? lateL.length + ' vencida(s) • ver' : 'nenhuma em atraso'}</small></a>
    </div>`;
  }
  /** Quadro "por categoria" (clicar filtra a lista) */
  function byCategory(list) {
    if (!list.length) return '';
    const m = new Map(); list.forEach((t) => { const k = t.category_id || '__none'; m.set(k, (m.get(k) || 0) + F.val(t)); });
    const tot = sum(list); const rows = [...m.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    const top = rows.slice(0, 8);
    return `<div class="card catsum"><div class="row between"><h3 style="margin:0">${K.title} por categoria</h3>${f.category ? '<button class="btn sm ghost" data-cat="">Mostrar todas</button>' : ''}</div>
      <div class="catrows">${top.map(([id, v]) => { const p = tot ? v / tot * 100 : 0; const name = id === '__none' ? 'Sem categoria' : F.catName(id); const color = id === '__none' ? '#94a3b8' : F.catColor(id);
        return `<button class="catrow ${f.category === id ? 'on' : ''}" data-cat="${esc(id)}" title="Filtrar por ${esc(name)}"><span class="dot" style="background:${esc(color)}"></span><span class="nm">${esc(name)}</span><span class="bar"><i style="width:${p.toFixed(1)}%;background:${esc(color)}"></i></span><span class="pc">${p.toFixed(0)}%</span><b class="money">${U.money(v)}</b></button>`; }).join('')}
      ${rows.length > top.length ? `<p class="small muted" style="margin:6px 0 0">+ ${rows.length - top.length} outra(s) categoria(s)</p>` : ''}</div></div>`;
  }

  function cardNote() {
    if (F.cardCreditIsIncome()) return '';
    const [a0, b0] = range(); const n = F.txs().filter((t) => F.isCardCredit(t) && t.date >= a0 && t.date <= b0).length;
    return n ? `<p class="small muted" style="margin:-6px 0 12px">${n} crédito(s) em cartão de crédito no período não contam como receita. <a href="#/config">Mudar em Configurações</a></p>` : '';
  }
  function render() {
    if (!f.month || embedded) f.month = App.state.month;
    const list = filtered();
    const shown = list.slice(0, limit);
    const types = Object.entries(F.TX_TYPES).map(([k, v]) => UI.opt(k, v, f.type)).join('');
    const statusOpts = kind
      ? UI.opt('', 'Todas', f.status) + UI.opt('efetivada', kind === 'receita' ? 'Recebidas' : 'Pagas', f.status) + UI.opt('pendente', kind === 'receita' ? 'A receber' : 'A pagar', f.status) + UI.opt('atrasada', 'Atrasadas', f.status)
      : UI.opt('', 'Todos os status', f.status) + UI.opt('efetivada', 'Efetivados', f.status) + UI.opt('pendente', 'Pendentes', f.status) + UI.opt('atrasada', 'Atrasados', f.status);
    let kpis;
    if (kind) kpis = kindKpis(list);
    else {
      const rec = sum(list.filter((t) => t.type === 'receita' && cnt(t))), desp = sum(list.filter((t) => t.type === 'despesa' && cnt(t)));
      kpis = `<div class="kpis">
      <div class="kpi"><span>Lançamentos</span><b>${list.length}</b></div>
      <a class="kpi" href="#/receitas" style="color:inherit;text-decoration:none"><span>Receitas</span><b class="money pos">${U.money(rec)}</b><small>ver só receitas</small></a>
      <a class="kpi" href="#/despesas" style="color:inherit;text-decoration:none"><span>Despesas</span><b class="money neg">${U.money(desp)}</b><small>ver só despesas</small></a>
      <div class="kpi"><span>Resultado</span><b class="money ${UI.moneyClass(rec - desp)}">${U.money(rec - desp)}</b></div>
    </div>`;
    }
    return `
    <div class="filters">
      <div class="seg" data-mode>${[['month', embedded ? 'Mês do painel' : 'Mês'], ['range', 'Período'], ['all', 'Tudo']].map(([k, v]) => `<button data-v="${k}" class="${f.mode === k ? 'on' : ''}">${v}</button>`).join('')}</div>
      ${f.mode === 'month' && !embedded ? monthNav(f.month) : ''}
      ${f.mode === 'range' ? `<input type="date" class="input" data-f="from" value="${esc(f.from)}" aria-label="De"><input type="date" class="input" data-f="to" value="${esc(f.to)}" aria-label="Até">` : ''}
      ${kind ? `<span class="spacer"></span><button class="btn ${kind === 'receita' ? 'btn-pos' : 'btn-neg'}" data-new>${icon('plus')}${K.novo}</button>` : ''}
    </div>
    <div class="filters">
      <input class="input search" data-f="q" placeholder="Buscar descrição, categoria, valor…" value="${esc(f.q)}">
      <select class="input" data-f="account">${UI.accountOptions(f.account, { all: true, archived: true })}</select>
      <select class="input" data-f="category">${UI.opt('', 'Todas as categorias', f.category)}${UI.opt('__none', 'Sem categoria', f.category)}${F.categories(kind || undefined).map((c) => UI.opt(c.id, c.name, f.category)).join('')}</select>
      ${kind ? '' : `<select class="input" data-f="type">${UI.opt('', 'Todos os tipos', f.type)}${types}</select>`}
      <select class="input" data-f="status">${statusOpts}</select>
      ${kind === 'receita' ? '' : `<label class="check small chipcheck"><input type="checkbox" data-parc ${f.parc ? 'checked' : ''}> Parcelamentos</label>`}
    </div>
    ${kind === 'receita' ? cardNote() : ''}
    ${embedded ? `<p class="small muted" style="margin:-4px 0 10px">${list.length} lançamento(s) • receitas <b class="money pos">${U.money(sum(list.filter((t) => t.type === 'receita' && cnt(t))))}</b> • despesas <b class="money neg">${U.money(sum(list.filter((t) => t.type === 'despesa' && cnt(t))))}</b></p>` : kpis}
    ${kind ? byCategory(list) : ''}
    ${sel.size ? `<div class="selbar row"><b>${sel.size} selecionado(s)</b><span class="spacer"></span>
      <button class="btn sm" data-bulk="done">${icon('check')}${kind === 'receita' ? 'Recebido' : kind === 'despesa' ? 'Pago' : 'Efetivar'}</button><button class="btn sm" data-bulk="pend">Pendente</button>
      <button class="btn sm" data-bulk="cat">Categoria…</button><button class="btn sm" data-bulk="acc">Conta…</button><button class="btn sm danger" data-bulk="del">${icon('trash')}Excluir</button><button class="btn sm ghost" data-bulk="clear">Limpar</button></div>` : ''}
    <div class="card">
      <div class="row between" style="margin-bottom:4px">
        <label class="check small"><input type="checkbox" data-selall ${shown.length && shown.every((t) => sel.has(t.id)) ? 'checked' : ''}> Selecionar todos</label>
        <div class="row"><button class="btn sm" data-exp="pdf">${icon('pdf')}PDF</button><button class="btn sm" data-exp="xlsx">${icon('sheet')}Excel</button><button class="btn sm" data-exp="csv">CSV</button></div>
      </div>
      ${groupedList(shown, { accId: f.account || null, sel, kind, emptyText: kind ? `Nenhuma ${K.one} encontrada neste período.` : '' })}
      ${list.length > limit ? `<div class="center" style="margin-top:10px"><button class="btn" data-more>Mostrar mais (${list.length - limit} restantes)</button></div>` : ''}
    </div>`;
  }

  function bind(root) {
    bindMonthNav(root, () => f.month, (v) => { f.month = v; App.state.month = v; });
    $$('[data-mode] button', root).forEach((b) => (b.onclick = () => { f.mode = b.dataset.v; if (f.mode === 'range' && !f.from) { f.from = U.monthStart(f.month); f.to = U.monthEnd(f.month); } App.render(); }));
    $$('[data-f]', root).forEach((el) => {
      const ev = el.dataset.f === 'q' ? 'input' : 'change';
      el.addEventListener(ev, U.debounce(() => { f[el.dataset.f] = el.value; limit = 300; App.render(); const q = $('[data-f=q]'); if (el.dataset.f === 'q' && q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }, el.dataset.f === 'q' ? 300 : 0));
    });
    const pc = $('[data-parc]', root); if (pc) pc.onchange = () => { f.parc = pc.checked; limit = 300; App.render(); };
    $$('[data-cat]', root).forEach((b) => (b.onclick = () => { f.category = f.category === b.dataset.cat ? '' : b.dataset.cat; limit = 300; App.render(); }));
    $$('[data-quick]', root).forEach((b) => (b.onclick = (e) => { e.preventDefault(); f.status = f.status === b.dataset.quick ? '' : b.dataset.quick; limit = 300; App.render(); }));
    bindList(root, f.account || null, sel);
    const more = $('[data-more]', root); if (more) more.onclick = () => { limit += 500; App.render(); };
    $$('[data-new]', root).forEach((b) => (b.onclick = () => form(null, { ...(kind ? { type: kind } : {}), ...(f.account ? { account_id: f.account } : {}) })));
    const sa = $('[data-selall]', root);
    if (sa) sa.onchange = () => { const shown = filtered().slice(0, limit); if (sa.checked) shown.forEach((t) => sel.add(t.id)); else sel.clear(); App.render(); };
    $$('[data-bulk]', root).forEach((b) => (b.onclick = () => bulk(b.dataset.bulk)));
    $$('[data-exp]', root).forEach((b) => (b.onclick = () => exportList(b.dataset.exp)));
  }

  async function bulk(op) {
    const ids = [...sel].filter((id) => Store.get('transactions', id));
    if (op === 'clear') { sel.clear(); return App.render(); }
    if (op === 'del') {
      if (!(await UI.confirm(`Excluir ${ids.length} lançamento(s)? Esta ação não pode ser desfeita.`, { ok: 'Excluir', danger: true }))) return;
      const debtIds = [...new Set(ids.map((id) => (Store.get('transactions', id) || {}).debt_id).filter(Boolean))];
      await Store.removeMany('transactions', ids);
      for (const dId of debtIds) await Debts.reconcileAfterTxRemove(dId);
      sel.clear(); UI.toast('Lançamentos excluídos', 'ok'); return;
    }
    if (op === 'done' || op === 'pend') {
      const befores = ids.map((id) => Store.get('transactions', id));
      const afters = befores.map((t) => ({ ...t, status: op === 'done' ? 'efetivada' : 'pendente' }));
      await Store.upsertMany('transactions', afters);
      for (let i = 0; i < befores.length; i++) if (befores[i].debt_id) await Debts.onTxStatusChange(befores[i], afters[i]);
      sel.clear(); UI.toast('Status atualizado', 'ok'); return;
    }
    if (op === 'cat') {
      UI.modal({
        title: 'Alterar categoria', body: `<label class="field"><span>Nova categoria (aplicada a receitas/despesas selecionadas)</span><select class="input" id="bc">${UI.categoryOptions(kind || null, '', { none: true })}</select></label>`,
        actions: [{ label: 'Cancelar' }, { label: 'Aplicar', cls: 'primary', onClick: async (b) => {
          const c = $('#bc', b).value; const cat = c ? Store.get('categories', c) : null;
          const upd = ids.map((id) => Store.get('transactions', id)).filter((t) => t.type !== 'transferencia' && (!cat || cat.type === 'ambos' || cat.type === t.type)).map((t) => ({ ...t, category_id: c || null }));
          await Store.upsertMany('transactions', upd); sel.clear();
          UI.toast(`${upd.length} lançamento(s) atualizados` + (upd.length < ids.length ? ' (os de tipo incompatível foram ignorados)' : ''), 'ok', 4500);
        } }],
      });
    }
    if (op === 'acc') {
      UI.modal({
        title: 'Mover para outra conta', body: `<label class="field"><span>Conta</span><select class="input" id="ba">${UI.accountOptions('')}</select></label><p class="small muted">Transferências não são alteradas.</p>`,
        actions: [{ label: 'Cancelar' }, { label: 'Mover', cls: 'primary', onClick: async (b) => {
          const a = $('#ba', b).value;
          const upd = ids.map((id) => Store.get('transactions', id)).filter((t) => t.type !== 'transferencia').map((t) => ({ ...t, account_id: a }));
          await Store.upsertMany('transactions', upd); sel.clear(); UI.toast(`${upd.length} lançamento(s) movidos`, 'ok');
        } }],
      });
    }
  }

  function exportList(fmt) {
    const list = filtered().slice().reverse();
    const [from, to] = range();
    const R = Reports.build('lancamentos', { from: '0000-01-01', to: '9999-12-31' });
    // substitui as linhas pela lista filtrada da tela
    const tbl = R.sections.find((s) => s.kind === 'table');
    const accId = f.account || null;
    tbl.rows = list.map((t) => [t.date, t.description, F.TX_TYPES[t.type], t.type === 'transferencia' ? `${F.accName(t.account_id)} → ${F.accName(t.to_account_id)}` : F.catName(t.category_id), t.type === 'transferencia' ? '' : F.accName(t.account_id), t.type === 'transferencia' ? (accId ? F.effect(t, accId) : t.amount) : signed(t), t.status === 'pendente' ? 'Pendente' : 'Efetivada']);
    const rec = sum(list.filter((t) => t.type === 'receita' && cnt(t))), desp = sum(list.filter((t) => t.type === 'despesa' && cnt(t)));
    if (kind) {
      const tot = kind === 'receita' ? rec : desp, pend = sum(list.filter((t) => t.status === 'pendente'));
      R.title = K.title;
      R.sections[0].items = [{ label: K.title, text: String(list.length) }, { label: 'Total', value: tot, cls: K.cls }, { label: K.done, value: tot - pend }, { label: K.pend, value: pend }];
    } else R.sections[0].items = [{ label: 'Lançamentos', text: String(list.length) }, { label: 'Receitas', value: rec, cls: 'pos' }, { label: 'Despesas', value: desp, cls: 'neg' }, { label: 'Resultado', value: rec - desp, cls: rec - desp >= 0 ? 'pos' : 'neg' }];
    R.subtitle = [f.mode === 'all' ? 'Todo o período' : `${U.fmtDate(from)} a ${U.fmtDate(to)}`, f.account ? 'Conta: ' + F.accName(f.account) : '', f.category ? 'Categoria: ' + (f.category === '__none' ? 'Sem categoria' : F.catName(f.category)) : '', f.q ? 'Busca: ' + f.q : '', f.parc ? 'Parcelamentos' : ''].filter(Boolean).join(' • ');
    const name = (kind ? K.title.toLowerCase() : 'lancamentos') + '-' + U.fileStamp();
    const p = fmt === 'pdf' ? Reports.toPDF(R, name) : fmt === 'xlsx' ? Reports.toXLSX(R, name) : Reports.toCSV(R, name);
    Promise.resolve(p).then((r) => UI.toast(typeof r === 'string' ? 'Salvo em ' + r : 'Arquivo gerado', 'ok')).catch((e) => UI.toast(e.message, 'error'));
  }

  return { title: kind ? K.title : 'Lançamentos', render, bind, setFilter, form, row, groupedList, bindList, signed };
  }
  // ---------------- formulário ----------------
  function form(tx = null, preset = {}, ctxAccount = null) {
    const accs = F.accounts();
    if (!accs.length) { UI.toast('Cadastre uma conta primeiro.'); return Views.contas.form(); }
    const isNew = !tx;
    const lastAcc = Store.getMeta('last_account');
    const t = tx ? { ...tx } : { type: 'despesa', date: App.state.month === U.monthOf(U.today()) ? U.today() : U.monthStart(App.state.month), status: 'efetivada', account_id: ctxAccount || (Store.get('accounts', lastAcc) && !Store.get('accounts', lastAcc).archived ? lastAcc : accs[0].id), ...preset };
    if (!t.amount) t.amount = 0;
    let catTouched = !isNew && !!t.category_id;
    const learn = F.buildLearner();
    const descs = [...new Set(F.txs().map((x) => x.description))].slice(-400);
    const body = `
      <div class="seg" id="tt" style="margin-bottom:12px">${Object.entries(F.TX_TYPES).map(([k, v]) => `<button type="button" data-v="${k}" class="${t.type === k ? 'on' : ''}">${v}</button>`).join('')}</div>
      <div class="form">
        <label class="field"><span>Valor (R$)</span><input class="input big" id="tv" inputmode="decimal" placeholder="0,00" value="${t.amount ? U.num(t.amount) : ''}" autocomplete="off"></label>
        <label class="field"><span>Data</span><input class="input" type="date" id="td" value="${t.date}" required></label>
        <label class="field full"><span>Descrição</span><input class="input" id="tds" list="tdl" value="${U.esc(t.description || '')}" placeholder="Ex.: Supermercado, Salário, Aluguel…" autocomplete="off"><datalist id="tdl">${descs.map((d) => `<option value="${U.esc(d)}">`).join('')}</datalist></label>
        <div class="field"><span id="tal">${t.type === 'transferencia' ? 'Conta de origem' : 'Conta'}</span><select class="input" id="ta">${!isNew && !t.account_id ? UI.opt('', '— Sem conta —', '') : ''}${UI.accountOptions(t.account_id || '', { archived: !!(tx && t.account_id && Store.get('accounts', t.account_id) && Store.get('accounts', t.account_id).archived) })}</select>
          <label class="check small" id="tew" style="margin-top:6px" title="Use quando um valor for devolvido: compra cancelada, cobrança indevida, estorno no cartão"><input type="checkbox" id="te" ${t.estorno ? 'checked' : ''}> <span id="tel">Estorno (valor devolvido nesta conta)</span></label></div>
        <label class="field" id="tcw"><span>Categoria</span><select class="input" id="tc"></select></label>
        <label class="field" id="ttw"><span>Conta de destino</span><select class="input" id="tto">${UI.accountOptions(t.to_account_id || '', {})}</select></label>
        <div class="field"><span>Situação</span><label class="check" style="min-height:40px"><input type="checkbox" id="ts" ${t.status !== 'pendente' ? 'checked' : ''}> <span id="tsl"></span></label></div>
        ${isNew ? `<label class="field"><span>Repetir</span><select class="input" id="tr">${[['none', 'Não repetir'], ['parcelas', 'Parcelado (divide o valor)'], ['mensal', 'Todo mês (valor fixo)'], ['semanal', 'Toda semana'], ['quinzenal', 'A cada 15 dias'], ['anual', 'Todo ano']].map(([k, v]) => UI.opt(k, v, 'none')).join('')}</select></label>
        <label class="field" id="trcw" hidden><span id="trcl">Quantidade</span><input class="input" type="number" id="trc" min="2" max="360" value="2"></label>` : (t.group_id ? `<p class="full small muted">Este lançamento faz parte de uma série (${t.installment}/${t.installments}). As alterações valem só para ele.</p>` : '')}
        <label class="field full"><span>Observações</span><textarea class="input" id="tn" rows="2">${U.esc(t.notes || '')}</textarea></label>
        <label class="field full"><span>Etiquetas (separadas por vírgula)</span><input class="input" id="tg" value="${U.esc((t.tags || []).join(', '))}" placeholder="ex.: viagem, trabalho"></label>
      </div>
      <p class="err" id="terr"></p>`;
    const actions = [];
    if (!isNew) actions.push({ label: icon('trash') + 'Excluir', cls: 'danger', left: true, onClick: async () => !!(await removeTx(t)) });
    if (!isNew && t.status === 'pendente' && t.type !== 'transferencia') actions.push({ label: 'Baixa parcial', onClick: () => { setTimeout(() => partialModal(t), 0); } });
    if (!isNew) actions.push({ label: 'Duplicar', onClick: () => { const c = { ...t }; delete c.id; delete c.group_id; delete c.installment; delete c.installments; delete c.fitid; delete c.debt_id; delete c.debt_installment; delete c.partial_of; delete c.partial_paid_total; delete c.partial_original_amount; setTimeout(() => form(null, { ...c, date: U.today() }), 0); } });
    actions.push({ label: 'Cancelar' });
    if (isNew) actions.push({ label: 'Salvar e novo', onClick: async (b) => { if (!(await save(b))) return false; setTimeout(() => form(null, { type: t.type, account_id: $('#ta', b).value, date: $('#td', b).value }), 0); } });
    actions.push({ label: 'Salvar', cls: 'primary', onClick: (b) => save(b) });

    UI.modal({ title: isNew ? (NEW_TITLE[t.type] || 'Novo lançamento') : 'Editar ' + (F.TX_TYPES[t.type] || 'lançamento').toLowerCase(), body, actions, onOpen: (b) => {
      const setType = (tp) => {
        t.type = tp;
        $$('#tt button', b).forEach((x) => x.classList.toggle('on', x.dataset.v === tp));
        $('#tcw', b).hidden = tp === 'transferencia'; $('#ttw', b).hidden = tp !== 'transferencia'; $('#tew', b).hidden = tp === 'transferencia';
        $('#tel', b).textContent = tp === 'receita' ? 'Estorno de receita (valor recebido que foi devolvido)' : 'Estorno (valor devolvido para esta conta)';
        $('#tal', b).textContent = tp === 'transferencia' ? 'Conta de origem' : 'Conta';
        const cur = $('#tc', b).value || t.category_id;
        $('#tc', b).innerHTML = UI.categoryOptions(tp, cur);
        if (!F.categories(tp).some((c) => c.id === cur)) $('#tc', b).value = '';
        updStatus();
        if (tp === 'transferencia') { const o = $('#tto', b); if (!o.value || o.value === $('#ta', b).value) { const other = F.accounts().find((a) => a.id !== $('#ta', b).value); if (other) o.value = other.id; } }
      };
      const updStatus = () => { $('#tsl', b).textContent = $('#ts', b).checked ? ($('#te', b).checked && t.type !== 'transferencia' ? 'Estornado (efetivado)' : t.type === 'receita' ? 'Recebido (efetivado)' : t.type === 'despesa' ? 'Pago (efetivado)' : 'Realizada (efetivada)') : 'Pendente (a pagar/receber)'; };
      $$('#tt button', b).forEach((x) => (x.onclick = () => setType(x.dataset.v)));
      $('#ts', b).onchange = updStatus; $('#te', b).onchange = updStatus;
      $('#tc', b).onchange = () => (catTouched = true);
      $('#tds', b).addEventListener('input', U.debounce(() => {
        if (catTouched || t.type === 'transferencia') return;
        const c = learn($('#tds', b).value, t.type); if (c) $('#tc', b).value = c;
      }, 250));
      $('#tds', b).addEventListener('change', () => { // descrição repetida: sugere o último valor usado se vazio
        if ($('#tv', b).value) return;
        const last = F.txs().filter((x) => x.description === $('#tds', b).value && x.type === t.type).sort((a, c) => c.date.localeCompare(a.date))[0];
        if (last) { $('#tv', b).value = U.num(last.amount); if (!catTouched && last.category_id) $('#tc', b).value = last.category_id; }
      });
      $('#td', b).onchange = () => { if (isNew) $('#ts', b).checked = $('#td', b).value <= U.today(); updStatus(); };
      const tr = $('#tr', b);
      if (tr) tr.onchange = () => { $('#trcw', b).hidden = tr.value === 'none'; $('#trcl', b).textContent = tr.value === 'parcelas' ? 'Número de parcelas' : 'Quantas vezes'; if (tr.value === 'parcelas' || tr.value === 'mensal') $('#trc', b).value = tr.value === 'parcelas' ? 2 : 12; };
      $('#tv', b).addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#tds', b).focus(); });
      setType(t.type);
    } });

    async function save(b) {
      const err = (m) => { $('#terr', b).textContent = m; return false; };
      const amount = U.parseMoney($('#tv', b).value);
      if (amount === null || amount === 0) { $('#tv', b).classList.add('invalid'); return err('Informe um valor válido.'); }
      const date = $('#td', b).value; if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return err('Informe a data.');
      const desc = $('#tds', b).value.trim(); if (!desc) return err('Informe uma descrição.');
      const rec = {
        ...t, type: t.type, amount: Math.abs(amount), date, description: desc, account_id: $('#ta', b).value || null,
        category_id: t.type === 'transferencia' ? null : ($('#tc', b).value || null), to_account_id: t.type === 'transferencia' ? $('#tto', b).value : null,
        estorno: t.type !== 'transferencia' && $('#te', b).checked,
        status: $('#ts', b).checked ? 'efetivada' : 'pendente', notes: $('#tn', b).value.trim(), tags: $('#tg', b).value.split(',').map((x) => x.trim()).filter(Boolean),
      };
      // valor negativo digitado em receita/despesa: inverte o tipo
      if (amount < 0 && rec.type !== 'transferencia' && isNew) { rec.type = rec.type === 'receita' ? 'despesa' : 'receita'; rec.category_id = null; }
      if (rec.type === 'transferencia' && (!rec.account_id || !rec.to_account_id || rec.to_account_id === rec.account_id)) return err('Escolha contas de origem e destino diferentes.');
      try {
        if (isNew) {
          const rp = $('#tr', b) ? $('#tr', b).value : 'none'; const n = rp === 'none' ? 1 : parseInt($('#trc', b).value, 10);
          if (rp !== 'none' && !(n >= 2 && n <= 360)) return err('Quantidade deve estar entre 2 e 360.');
          const r = await F.createTransaction(rec, { repeat: rp, count: n });
          UI.toast(r.length > 1 ? `${r.length} lançamentos criados` : 'Lançamento salvo', 'ok');
        } else {
          const saved = await Store.upsert('transactions', rec);
          if (rec.debt_id && tx.status !== saved.status) await Debts.onTxStatusChange(tx, saved);
          UI.toast('Lançamento atualizado', 'ok');
        }
        if (rec.account_id) await Store.setMeta('last_account', rec.account_id);
        return true;
      } catch (e) { return err(e.message); }
    }
  }

  async function removeTx(t) {
    if (t.group_id) {
      const group = F.txs().filter((x) => x.group_id === t.group_id);
      const v = await UI.choose('Este lançamento faz parte de uma série. O que deseja excluir?', [
        { v: 'one', label: 'Somente este' }, { v: 'next', label: 'Este e os próximos' }, { v: 'all', label: `Todos (${group.length})`, cls: 'danger' }], 'Excluir lançamento');
      if (!v) return false;
      const ids = v === 'one' ? [t.id] : v === 'next' ? group.filter((x) => x.date >= t.date).map((x) => x.id) : group.map((x) => x.id);
      await Store.removeMany('transactions', ids);
      if (t.debt_id) await Debts.reconcileAfterTxRemove(t.debt_id);
      UI.toast(`${ids.length} lançamento(s) excluído(s)`, 'ok'); return true;
    }
    if (!(await UI.confirm('Excluir este lançamento?', { ok: 'Excluir', danger: true }))) return false;
    await Store.remove('transactions', t.id);
    if (t.debt_id) await Debts.reconcileAfterTxRemove(t.debt_id);
    UI.toast('Lançamento excluído', 'ok'); return true;
  }

  function partialModal(tx) {
    if (!tx || tx.status !== 'pendente' || (tx.type !== 'receita' && tx.type !== 'despesa')) return;
    const t = Store.get('transactions', tx.id) || tx;
    const isRec = t.type === 'receita';
    const verbo = isRec ? 'receber' : 'pagar';
    const body = `
      <p style="margin:0 0 10px"><b>${U.esc(t.description)}</b><br>
      <span class="small muted">Valor em aberto: <b class="money ${isRec ? 'pos' : 'neg'}">${U.money(t.amount)}</b>${t.partial_paid_total > 0 ? ` • já baixado: ${U.money(t.partial_paid_total)}` : ''}</span></p>
      <div class="form">
        <label class="field"><span>Valor a ${verbo} (R$)</span><input class="input big" id="pv" inputmode="decimal" placeholder="0,00" autocomplete="off"></label>
        <label class="field"><span>Data da baixa</span><input class="input" type="date" id="pd" value="${U.today()}" required></label>
        <label class="field full"><span>Conta</span><select class="input" id="pa">${!t.account_id ? UI.opt('', '— Sem conta —', '') : ''}${UI.accountOptions(t.account_id || '', { archived: !!(t.account_id && Store.get('accounts', t.account_id) && Store.get('accounts', t.account_id).archived) })}</select></label>
        <label class="field full"><span>Observação (opcional)</span><input class="input" id="pn" placeholder="Ex.: primeira parte, pagamento em dinheiro…"></label>
      </div>
      <p class="small muted" id="pprev" style="margin:8px 0 0">Informe um valor menor que ${U.money(t.amount)} para manter o restante em aberto.</p>
      <p class="err" id="perr"></p>`;
    UI.modal({
      title: `Baixa parcial — ${isRec ? 'Receita' : 'Despesa'}`,
      body,
      actions: [
        { label: 'Cancelar' },
        {
          label: isRec ? 'Registrar recebimento' : 'Registrar pagamento',
          cls: 'primary',
          onClick: async (b) => {
            const err = (m) => { $('#perr', b).textContent = m; return false; };
            const val = U.parseMoney($('#pv', b).value);
            if (val === null || val <= 0) return err('Informe um valor maior que zero.');
            if (val > t.amount) return err(`O valor não pode ultrapassar ${U.money(t.amount)}.`);
            const date = $('#pd', b).value;
            if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return err('Informe a data da baixa.');
            try {
              const res = await F.partialSettle(t.id, { amount: val, date, account_id: $('#pa', b).value || null, notes: $('#pn', b).value });
              if (res.mode === 'full') UI.toast(isRec ? 'Receita recebida integralmente' : 'Despesa paga integralmente', 'ok');
              else UI.toast(`Baixa parcial de ${U.money(val)} registrada • restam ${U.money(res.remainder.amount)}`, 'ok', 4500);
              return true;
            } catch (e) {
              return err(e.message);
            }
          },
        },
      ],
      onOpen: (b) => {
        const pv = $('#pv', b), prev = $('#pprev', b);
        pv.addEventListener('input', () => {
          const val = U.parseMoney(pv.value);
          if (val === null || val <= 0) prev.textContent = `Informe um valor menor que ${U.money(t.amount)} para manter o restante em aberto.`;
          else if (val > t.amount) prev.innerHTML = `<span class="neg">Valor acima do saldo em aberto (${U.money(t.amount)}).</span>`;
          else if (val === t.amount) prev.innerHTML = '<b>Será quitado integralmente</b> (não ficará saldo em aberto).';
          else prev.innerHTML = `Restará em aberto: <b class="money">${U.money(t.amount - val)}</b>`;
        });
        setTimeout(() => pv.focus(), 30);
      },
    });
  }

  return { screen, form, row, groupedList, bindList, signed, removeTx, partialModal, NEW_TITLE };
})();

// "Todos os lançamentos" agora fica dentro do Painel; Views.lancamentos mantém o formulário e as listas
// usados por outras telas (não é mais uma rota: #/lancamentos abre o Painel).
const PainelTx = TxScreens.screen(null, { embedded: true });
Views.lancamentos = { route: false, form: TxScreens.form, row: TxScreens.row, groupedList: TxScreens.groupedList, bindList: TxScreens.bindList, signed: TxScreens.signed, partialModal: TxScreens.partialModal,
  setFilter: (o) => PainelTx.setFilter(o), list: PainelTx };
Views.receitas = TxScreens.screen('receita');
Views.despesas = TxScreens.screen('despesa');
