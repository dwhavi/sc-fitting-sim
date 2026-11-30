// 미션도감 — missions.json(scunpacked 게임 파일 추출 데이터)만 표시. 없는 값은 '데이터 없음', 추정 안 함.
(function () {
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const fmt0 = n => n == null ? '없음' : Math.round(n).toLocaleString('en-US');
  const dbgName = s => esc(String(s || '').replace(/^(PU_|FTL_)/, '').replace(/_/g, ' '));
  const titleOf = m => m.t ? esc(m.t) : `<span class="ms-dim">${dbgName(m.dbg)} (제목 데이터 없음 · 내부 이름)</span>`;

  let DATA = null, built = false;
  let cat = 'all', q = '', onlyBp = false, giver = 'all';

  const CAT_ORDER = ['용병', '현상금 사냥', '배달', '커리어', '운송', '운송 (로컬)', '운송 (행성 내)', '운송 (항성계 내)', '운송 (항성계간)', '조사', '우선 임무', '샐비지', '함선 채광', '지상 차량 채광', '수동 채광', '채광', '급유', '정비', '수집', '수색', '레이싱', '서비스 비컨', '약속', '위켈로 (탈것)', '위켈로 (기타 아이템)', '바탈리아', 'RSI 디스커버리 이벤트', 'PvP', '연구', 'ECN 경보', '기타'];

  function cats() {
    const seen = {};
    DATA.items.forEach(m => { seen[m.c] = (seen[m.c] || 0) + 1; });
    return CAT_ORDER.filter(c => seen[c]).map(c => [c, seen[c]]);
  }
  function givers() {
    const seen = {};
    DATA.items.forEach(m => (m.g || []).forEach(g => { seen[g] = (seen[g] || 0) + 1; }));
    return Object.entries(seen).sort((a, b) => b[1] - a[1]);
  }
  function filtered() {
    return DATA.items.filter(m =>
      (cat === 'all' || m.c === cat) &&
      (giver === 'all' || (m.g || []).includes(giver)) &&
      (!onlyBp || (m.bp || []).length > 0) &&
      (!q || (m.t + ' ' + (m.g || []).join(' ') + ' ' + (m.pre || []).join(' ') + ' ' + (m.bp || []).map(b => b.n).join(' ') + ' ' + (m.loc || []).join(' ')).toLowerCase().includes(q)));
  }

  function rewardText(m) {
    if (m.rw) {
      const [a, b] = m.rw;
      const t = a === b ? fmt0(a) : fmt0(a) + ' ~ ' + fmt0(b);
      return t + ' aUEC' + (m.rwm ? ' (일부 변형 동적 보상)' : '');
    }
    if (m.rwc) return '동적 계산 (데이터에 고정값 없음)';
    return '데이터 없음';
  }
  function reqText(m) {
    if (!m.req) return '데이터 없음';
    let t = (m.req.f ? m.req.f + ' ' : '') + (m.req.n ? m.req.n : '') + (m.req.r != null ? ' (평판 ' + fmt0(m.req.r) + ' 이상)' : (m.req.n ? ' 이상' : ''));
    t = t.trim();
    if (m.reqmax) t += ' ~ ' + m.reqmax.n + (m.reqmax.r ? ' (' + fmt0(m.reqmax.r) + ' 미만)' : '') + '까지';
    return t;
  }
  function repText(m) {
    if (!m.rep || !m.rep.length) return null;
    return m.rep.map(r => {
      const a = (r.a || []).map(x => '+' + fmt0(x)).join('/');
      return esc(r.f) + (r.s ? ' · ' + esc(r.s) : '') + (a ? ': <b>' + a + '</b>' : '') + (r.t ? ' <span class="ms-dim">(' + esc(r.t.join(', ')) + ')</span>' : '');
    }).join('<br>');
  }

  function card(m, i) {
    const bp = (m.bp || []).length;
    return `<button class="cx-card" data-mi="${i}">
      <div class="cx-top"><span class="cx-cat">${esc(m.c)}</span><span class="cx-sub">${m.n > 1 ? '변형 ' + m.n + '개' : ''}</span></div>
      <div class="cx-name">${titleOf(m)}</div>
      <div class="cx-sub">${esc((m.g || []).join(', ') || '발주처 데이터 없음')}</div>
      <div class="pf-stats">
        <div><span>보상</span><b>${esc(rewardText(m))}</b></div>
        <div><span>수행 가능 평판</span><b>${esc(reqText(m))}</b></div>
      </div>
      ${bp ? `<div class="ms-bp">📐 청사진 ${bp}종</div>` : ''}
      ${(m.fl || []).includes('불법') ? '<div class="ms-ill">⚠ 불법</div>' : ''}
    </button>`;
  }

  function render() {
    const list = filtered();
    const groups = {};
    list.forEach(m => { (groups[m.c] = groups[m.c] || []).push(m); });
    let h = '';
    for (const [c] of cats()) {
      const ms = groups[c];
      if (!ms) continue;
      h += `<div class="cx-group-h">${esc(c)} <span>${ms.length}개 미션 · 변형 ${ms.reduce((s, m) => s + m.n, 0)}개</span></div>`;
      h += ms.map(m => card(m, DATA.items.indexOf(m))).join('');
    }
    $('msGrid').innerHTML = h || '<div class="cx-empty">조건에 맞는 미션이 없습니다.</div>';
    $('msGrid').querySelectorAll('[data-mi]').forEach(b => b.onclick = () => openModal(DATA.items[+b.dataset.mi]));
  }

  function renderTabs() {
    const cs = cats();
    const total = cs.reduce((s, [, n]) => s + n, 0);
    $('msTabs').innerHTML = `<button class="chip${cat === 'all' ? ' on' : ''}" data-cat="all">전체 <span class="pf-n">${total}</span></button>` +
      cs.map(([c, n]) => `<button class="chip${cat === c ? ' on' : ''}" data-cat="${esc(c)}">${esc(c)} <span class="pf-n">${n}</span></button>`).join('');
    $('msTabs').querySelectorAll('[data-cat]').forEach(b => b.onclick = () => { cat = b.dataset.cat; renderTabs(); render(); });
    const gs = givers();
    $('msGiver').innerHTML = `<option value="all">발주처 전체</option>` + gs.map(([g, n]) => `<option value="${esc(g)}"${g === giver ? ' selected' : ''}>${esc(g)} (${n})</option>`).join('');
  }

  function closeModal() { const o = $('msModal'); if (o) o.remove(); document.body.classList.remove('cx-modal-open'); }
  function openModal(m) {
    closeModal();
    const rows = [];
    const row = (k, v) => { if (v) rows.push(`<tr><td>${k}</td><td>${v}</td></tr>`); };
    row('분류', esc(m.c) + (m.n > 1 ? ` · 같은 미션 변형 ${m.n}개(지역·조건별 계약 묶음)` : ''));
    if (m.tv && m.tv.length > 1) row('제목 변형', m.tv.map(x => esc(x)).join('<br>') + '<br><span class="ms-dim">같은 미션이 수락 때마다 이 중 하나의 제목으로 표시됨</span>');
    row('발주처', esc((m.g || []).join(', ') || '데이터 없음'));
    row('보상', esc(rewardText(m)));
    row('평판 획득', repText(m) || '데이터 없음');
    if (m.replost && m.replost.length) row('평판 손실(실패 등)', m.replost.map(r => esc(r.f) + ': <b>' + r.a.map(x => fmt0(x)).join('/') + '</b>').join('<br>'));
    row('수행 가능 평판', esc(reqText(m)));
    if (m.pre && m.pre.length) row('선행 미션', m.pre.map(x => esc(x)).join('<br>'));
    if (m.pret && m.pret.length) row('선행 조건(태그)', '<span class="ms-dim">' + m.pret.map(x => esc(x)).join(', ') + ' — 게임 데이터상 태그 조건, 정확한 대상 미션명은 데이터에 없음</span>');
    if (m.bp && m.bp.length) row('청사진 보상', m.bp.map(b => esc(b.n) + (b.ch ? ' <span class="ms-dim">(획득 확률 ' + b.ch.map(c => Math.round(c * 100) + '%').join('/') + ')</span>' : '')).join('<br>'));
    if (m.loc && m.loc.length) row('수락 가능 지역', esc(m.loc.join(', ')));
    if (m.fl && m.fl.length) row('특이사항', esc(m.fl.join(' · ')));
    if (m.tm) row('소요 시간(데이터 기준)', m.tm[0] === m.tm[1] ? m.tm[0] + '분' : m.tm[0] + ' ~ ' + m.tm[1] + '분');
    const d = document.createElement('div');
    d.id = 'msModal'; d.className = 'cx-modal-back';
    d.innerHTML = `<div class="cx-modal panel" role="dialog" aria-modal="true"><h3>${titleOf(m)}<button class="modal-x cx-close" id="msClose" aria-label="닫기">✕</button></h3>
      <div class="cx-d-sub"><b>${esc(m.c)}</b> · ${esc((m.g || []).join(', ') || '발주처 데이터 없음')}</div>
      <table class="cx-d-table">${rows.join('')}</table>
      <div class="cx-sub ms-note">출처: ${esc(DATA.meta.source)} · 게임 버전 ${esc(DATA.meta.gameVersion)}. 게임 파일 추출 값이라 실제 패치·서버 상태에 따라 다를 수 있습니다. 값이 없는 항목은 '데이터 없음'이며 추정값이 아닙니다.</div></div>`;
    document.body.appendChild(d); document.body.classList.add('cx-modal-open');
    $('msClose').onclick = closeModal; // 사이트 전체 규칙: 모달은 × 버튼으로만 닫힘
  }

  async function build() {
    try {
      const r = await fetch('missions.json?v=1', { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      DATA = await r.json();
    } catch (e) {
      $('msGrid').innerHTML = '<div class="cx-empty">미션 데이터를 불러오지 못했습니다.</div>';
      return;
    }
    renderTabs();
    $('msSearch').oninput = () => { q = $('msSearch').value.trim().toLowerCase(); render(); };
    $('msGiver').onchange = () => { giver = $('msGiver').value; render(); };
    $('msBp').onchange = () => { onlyBp = $('msBp').checked; render(); };
    $('msMeta').textContent = `미션 ${DATA.meta.missionGroups}개 (계약 ${DATA.meta.contractsReleased.toLocaleString('en-US')}개 묶음) · 출처: scunpacked-data · 게임 버전 ${DATA.meta.gameVersion}`;
    render();
  }

  window.missionShow = function () {
    if (built) return;
    built = true;
    build();
  };
})();
