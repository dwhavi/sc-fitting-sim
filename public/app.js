// SC Fitting Sim MVP — db.json + FleetYards live hardpoints
let DB = null, FY = [];
let SHIP_STATUS = null; // public/ship_status.json — 인게임 구현 감사 결과 (2026-11-21)
let curShip = '';
let build = {}; // slotId -> component class
// PWR state: Erkul-style — per-group pip blocks + weapon pool + ON/OFF
// 비행 모드 기준(2026-11-14): QD는 게임 데이터상 전력 세그먼트 집계에 없음(컬럼 제외),
// 추진(FlightController)·생명유지·유틸은 함선 고정 세그먼트값(stockMax) 컬럼,
// 복수 파워플랜트는 게임 결합식(Σ round(X/n)+(n-1)Σsize), 실드는 함선 풀(spool) 상한.
// 검증: 144척 부품 합계와 외부 덤프를 별도 대조, 인게임 실측과 구분.
// Erkul model (NQEKEKTP Ln/U + Qr, main IF pips):
//  계통핍(segOff/grpOff) = 전력 on/off. 무기 풀(poolSel) = 무기 출력, 별도 분리.
//  Ln(): poolRatio=min(1,selected/consumption) — 에너지 무기에만 적용.
//  탄도는 풀 영향 없음. poolSize = 함선 PowerPools.WeaponGun.Size (-1=무제한).
//  blocks from item resource flows Power units; weapon = poolSize cap;
//  coolers individually selectable; click = block on/off, icon = whole group power.
//  PowerDraw(⚡) is display-only; pips are the allocation unit.
// coolerOff: 쿨러 슬롯별 개별 ON/OFF (Erkul 은 쿨러마다 독립 컬럼/pool 을 준다)
// 파워는 항상 100% 사용한다. 조절은 계통 핍 블럭(segOff/grpOff/coolerSegs/coolerOff)만으로.
// 칸 클릭 = 그 칸까지 직접 배분 / 아이콘 클릭 = 계통 전체 ON·OFF. 미사일은 전력 계통 없음.
// 인게임 캐패시터 삼각형은 '전력이 부족할 때만' 작동하는데, 여기서는 핍을 직접 빼는 방식이
// 그 역할을 대신하므로 스로틀·삼각형 UI 는 두지 않는다.
// 무기 풀: Erkul U()/Ln() — selected=min(poolSize, poolSel), poolRatio=min(1,selected/소모).
let pwr = { segOff: {}, grpOff: {}, coolerSegs: {}, coolerOff: {}, poolSel: null };
const PWR_GROUPS = [
  { id: 'weapon', icon: '🔫', label: '무기', kinds: ['weapon', 'turret', 'turretbase', 'mount'] },
  { id: 'engine', icon: '🚀', label: '추진', kinds: ['engine'] },
  { id: 'shield', icon: '🛡️', label: '실드', kinds: ['shield'] },
  { id: 'qdrive', icon: '🌀', label: '퀀텀', kinds: ['qd'] },
  { id: 'radar', icon: '📡', label: '레이더', kinds: ['radar'] },
  { id: 'lifeSupport', icon: '💨', label: '생명유지', kinds: ['life'] },
  { id: 'coolers', icon: '❄️', label: '쿨러', kinds: ['cooler'] },
  { id: 'utility', icon: '⚙️', label: '유틸', kinds: [] },
];
function kindToGroup(kind) {
  for (const g of PWR_GROUPS) if (g.kinds.includes(kind)) return g.id;
  return 'utility';
}
// 미사일은 전력을 소비하지 않는다 — 인게임 PWR 패널에도 미사일 계통이 없다.
// db.json 의 랙 power=20 은 PowerDraw 추정치(실제 SPowerSegmentResourceUnit 없음)라
// 그대로 쓰면 무기 계통에 랙당 20핍이 잡혀 핍 배분이 망가진다 → 계통 자체에서 제외.
const NO_POWER_KINDS = new Set(['missile']);
// 핍 출처: data/power_units.json → db.json(pw/pwGen), scunpacked items/*.json 원본.
// blocks = ceil(pw), min 1 if fitted — selectable per block, icon toggles group.
// pw 미보유 부품만 PowerDraw 추정치로 폴백(estCount 로 집계).

const $ = id => document.getElementById(id);
const fmt = n => n == null ? '—' : (Math.round(n * 10) / 10).toLocaleString('en-US');

// 병합된 무기 별칭 클래스 -> 대표 클래스 (2026-11-28 무기 중복 정리, weapon_variants.py)
let WALIAS = {};
function buildWeaponAliases() {
  WALIAS = {};
  for (const w of (DB.weapons || [])) for (const a of (w.ac || [])) {
    WALIAS[a] = w.class;
    WALIAS[String(a).toLowerCase()] = w.class;
  }
}
// 별칭(구 스킨/장착 변형 클래스)까지 풀어서 무기를 찾는다 — 구 저장 빌드·순정 매칭 유지용
function weaponByClass(cls) {
  if (!cls) return null;
  const pool = DB.weapons || [];
  const hit = pool.find(w => w.class === cls);
  if (hit) return hit;
  if (!Object.keys(WALIAS).length) buildWeaponAliases(); // init() 미경유 컨텍스트 대비 지연 생성
  return pool.find(w => w.class === WALIAS[cls])
      || pool.find(w => w.class === WALIAS[String(cls).toLowerCase()])
      || null;
}

async function init() {
  $('status').textContent = 'DB 로딩 중…';
  const r = await fetch('db.json?v=149', {cache:'no-store'});
  if (!r.ok) throw new Error('DB HTTP ' + r.status);
  DB = await r.json();
  buildWeaponAliases();
  try { const rs = await fetch('ship_status.json?v=1', {cache:'no-store'}); if (rs.ok) SHIP_STATUS = await rs.json(); } catch (e) { /* 감사 파일 없으면 뱃지만 생략 */ }
  loadPatchStatus();
  const ships = DB.ships;
  renderShipList(ships);
  $('status').textContent = `DB 로드 완료 — 함선 ${DB.meta.ships} · 무기 ${DB.meta.weapons} · 실드 ${DB.meta.shields} · 파워 ${DB.meta.powerplants}`;
  $('shipBtn').addEventListener('click', openShipModal);
  $('saveBtn').onclick = saveBuild; $('loadBtn').onclick = loadBuild; $('resetBtn').onclick = resetBuild;
  // 변화량 기준 다시 잡기 (기획안 1)
  const dr = $('deltaReset'); if (dr) dr.onclick = () => deltaSetBaseline('현재 화면');
  // 상단 대메뉴 함선피팅/스타도감 (기획안 2) + 모바일 섹션 탭 (기획안 6-1)
  document.querySelectorAll('#mainNav button').forEach(b => b.onclick = () => switchView(b.dataset.view));
  document.querySelectorAll('#mtabbar button').forEach(b => b.onclick = () => setMtab(b.dataset.mtab));
  // 모바일 하단 탭바 (기획안 6): 피팅/도감 전환 + 저장/최적 바로가기
  document.querySelectorAll('#mbbar button').forEach(b => b.onclick = () => {
    const k = b.dataset.mb;
    if (k === 'fitting' || k === 'codex' || k === 'mission') { switchView(k); return; }
    switchView('fitting');
    if (k === 'save') $('saveBtn').click();
    else if (k === 'opt') $('fitBtn').click();
  });
  window.addEventListener('hashchange', () => switchView(location.hash === '#codex' ? 'codex' : location.hash === '#mission' ? 'mission' : 'fitting', true));
  setMtab('summary');
  const hasFitLink = !!new URLSearchParams(location.search).get('fit');
  switchView(hasFitLink ? 'fitting' : (location.hash === '#codex' ? 'codex' : location.hash === '#mission' ? 'mission' : 'fitting'), true);
}

// 대메뉴 전환: 같은 페이지 안에서 #fitting / #codex / #mission 해시 유지. ?fit= 링크는 함선피팅으로 연다.
function switchView(view, fromHash) {
  const v = view === 'codex' ? 'codex' : view === 'mission' ? 'mission' : 'fitting';
  $('fittingView').hidden = v !== 'fitting';
  $('codexView').hidden = v !== 'codex';
  $('missionView').hidden = v !== 'mission';
  const mt = $('mtabbar'); if (mt) mt.style.display = v === 'fitting' ? '' : 'none';
  const mst = $('mstats'); if (mst) mst.style.display = v === 'fitting' ? '' : 'none';
  document.querySelectorAll('#mainNav button').forEach(b => b.classList.toggle('active', b.dataset.view === v));
  document.querySelectorAll('#mbbar button').forEach(b => b.classList.toggle('active', b.dataset.mb === v));
  if (!fromHash && (('#' + v) !== location.hash)) history.pushState(null, '', '#' + v);
  if (v === 'codex' && window.codexShow) window.codexShow();
  if (v === 'mission' && window.missionShow) window.missionShow();
}
window.switchView = switchView;
function setMtab(tab) {
  document.querySelectorAll('#mtabbar button').forEach(b => b.classList.toggle('active', b.dataset.mtab === tab));
  document.querySelectorAll('#fittingView [data-mtab]').forEach(p => p.classList.toggle('mtab-on', p.dataset.mtab === tab));
}

async function loadPatchStatus() {
  const summary = $('patchSummary'), info = $('patchInfo');
  try {
    const response = await fetch('patch-status.json?v=1', {cache:'no-store'});
    if (!response.ok) throw new Error('patch status HTTP ' + response.status);
    const patch = await response.json();
    summary.textContent = `LIVE ${patch.liveVersion} · 패치 확인 ${patch.checkedAt}`;
    const lines = [
      `최신 LIVE 클라이언트: ${patch.liveClientBuild}`,
      `계산 데이터: ${DB.meta.gameVersion || '버전 미확인'}`,
      patch.summary,
      patch.ptuNote,
      '11/21 계산 검증: 지속 DPS는 탄수·연사 시간·재충전 주기로 계산합니다. 실제 게임에서 측정한 결과는 아닙니다.',
      '전력은 선택 배분의 요구량입니다. 공급 부족 시 게임의 자동 배분·열화·손상까지 재현하지는 않습니다. 차량 11종의 덤프 합계에는 실드가 빠져 있어 부품 합계와 다릅니다.',
      '이번 개선: 무기 캐패시터 주기·부분 전력·실드 재생·쿨러 최소 전력, Sukoran과 누락 무장 체인 복구. LIVE 부품 원본 수치는 바꾸지 않았습니다.',
    ];
    if (patch.dataVersion !== DB.meta.gameVersion) {
      lines.unshift('주의: 패치 확인 기록과 현재 DB 버전이 다릅니다. 계산 데이터 버전을 확인하세요.');
    }
    info.replaceChildren();
    for (const line of lines) {
      const p = document.createElement('p'); p.textContent = line; info.append(p);
    }
    const a = document.createElement('a');
    a.href = patch.sourceUrl; a.textContent = '공식 핫픽스 내역 ↗';
    a.target = '_blank'; a.rel = 'noopener noreferrer'; info.append(a);
  } catch (error) {
    summary.textContent = `계산 데이터: ${DB.meta.gameVersion || '버전 미확인'}`;
    info.textContent = '패치 확인 기록을 불러오지 못했습니다. 피팅 계산은 표시된 DB 버전을 사용합니다.';
  }
}

const CAREER_ICON = {'Combat':'⚔️','Ground':'🛞','Industrial':'⛏️','Competition':'🏁','Transporter':'🚚','Exploration':'🔭','Support':'🛟','Multi-Role':'🔀','Personal Transport':'🚐','Starter':'🌱'};
function shipSuper(career){ if(career==='Combat'||career==='Ground') return {t:'군사',i:'⚔️'}; if(career==='Industrial') return {t:'산업',i:'⛏️'}; if(career==='Competition') return {t:'경기',i:'🏁'}; return {t:'민간',i:'🛸'}; }
function shipBadge(s){ const sp=shipSuper(s.career||''); const ic=CAREER_ICON[s.career]||sp.i; return `<span class="badge">${sp.i} ${sp.t}</span><span class="badge">${ic} ${s.career||'?'}</span><span class="badge">S${s.size}</span>`; }
function closeModal(){ $('modalRoot').innerHTML=''; }
// 사이트 공통: 모달 바깥(배경) 영역 클릭으로 닫기 — × 버튼과 병행 (2026-11-30 사용자 요청)
document.addEventListener('click', e => {
  const t = e.target;
  if (!(t instanceof Element)) return;
  if (t.classList.contains('modal-ov')) {
    if (t.id === 'cq-ov' && window.cqClose) window.cqClose();
    else if (t.id === 'mov') closeModal();
    else t.remove(); // 클라우드 저장/댓글 등 독립 오버레이
  } else if (t.classList.contains('cx-modal-back')) {
    if (t.id === 'cxModal' && window.cxCloseModal) window.cxCloseModal();
    else if (t.id === 'msModal' && window.msCloseModal) window.msCloseModal();
    else { t.remove(); if (!document.querySelector('.cx-modal-back')) document.body.classList.remove('cx-modal-open'); }
  }
});
function shipStatusOf(s){ return (SHIP_STATUS && SHIP_STATUS.ships && SHIP_STATUS.ships[s.class]) || null; }
function shipWarnHTML(s){ const st = shipStatusOf(s); return (st && st.st === 'special') ? `<span style="color:var(--warn)">⚠ ${st.note || '구현됐으나 획득 경로가 제한된 특수 함선'}</span>` : ''; }
function shipCurHTML(s){ const sp=shipSuper(s.career||''); const ic=CAREER_ICON[s.career]||sp.i; const warn=shipWarnHTML(s); return `${ic} <b>${s.name}</b>${warn?' <span class="badge" style="color:var(--warn)">⚠ 특수</span>':''}<br><span style="color:var(--dim)">${sp.t} · ${s.career||''}${s.role?' · '+s.role:''} · S${s.size} · 👥 ${s.crew??'—'} · 📦 ${s.cargo??'—'}</span>${warn?'<br>'+warn:''}`; }
let shipFGroup='ALL', shipFQ='';
function openShipModal(){
  shipFGroup='ALL'; shipFQ='';
  $('modalRoot').innerHTML=`<div class="modal-ov" id="mov"><div class="modal">
    <div class="modal-h"><b>🚀 함선 선택</b><span class="sub">${DB.ships.length}종 · 분류 뱃지${SHIP_STATUS&&SHIP_STATUS.meta?' · <a href="validation.html" target="_blank" rel="noopener" style="color:var(--dim);text-decoration:underline">커뮤니티 소스 구현 검토 '+SHIP_STATUS.meta.checkedAt+'</a>(이용 가능 여부와 별개)':''}</span><button class="modal-x" id="mx">✕</button></div>
    <div class="modal-search"><input id="mShipQ" placeholder="함선 검색 (예: avenger, cutlass…)"></div>
    <div class="chips" id="mShipChips"></div>
    <div class="modal-list" id="mShipList"></div></div></div>`;
  $('mx').onclick=closeModal;
  $('mShipQ').addEventListener('input',e=>{ shipFQ=e.target.value.toLowerCase().trim(); renderShipModalList(); });
  $('mShipQ').focus();
  renderShipModalList();
}
function renderShipModalList(){
  const groups=[['ALL','전체'],['military','⚔️ 군사'],['industrial','⛏️ 산업'],['racing','🏁 경기'],['civilian','🛸 민간']];
  const gmap={military:'군사',industrial:'산업',racing:'경기',civilian:'민간'};
  const cnt=g=>g==='ALL'?DB.ships.length:DB.ships.filter(s=>shipSuper(s.career||'').t===gmap[g]).length;
  $('mShipChips').innerHTML=groups.map(([k,t])=>`<button class="chip${shipFGroup===k?' on':''}" data-g="${k}">${t} ${cnt(k)}</button>`).join('');
  document.querySelectorAll('#mShipChips .chip').forEach(c=>c.onclick=()=>{ shipFGroup=c.dataset.g; renderShipModalList(); });
  const list=DB.ships.filter(s=>{
    if(shipFGroup!=='ALL'&&shipSuper(s.career||'').t!==gmap[shipFGroup]) return false;
    if(shipFQ&&!(s.name+' '+s.class+' '+(s.role||'')).toLowerCase().includes(shipFQ)) return false;
    return true;
  });
  $('mShipList').innerHTML=(list.length?list.map(s=>{ const sp=shipSuper(s.career||''); const ic=CAREER_ICON[s.career]||sp.i; const st=shipStatusOf(s); const special=st&&st.st==='special';
    return `<button class="ship-card${s.slug===curShip?' sel':''}" data-slug="${s.slug}"><span class="ic">${ic}</span><span><span class="nm">${s.name}</span>${special?' <span class="badge" style="color:var(--warn)">⚠ 특수</span>':''}<div class="mt">${sp.t} · ${s.career||''}${s.role?' · '+s.role:''} · S${s.size} · 👥 ${s.crew??'—'} · 📦 ${s.cargo??'—'}</div>${special?`<div class="mt" style="color:var(--warn)">⚠ ${st.note}</div>`:''}</span></button>`; }).join(''):'<p style="color:var(--dim)">검색 결과 없음</p>');
  document.querySelectorAll('#mShipList .ship-card').forEach(b=>b.onclick=()=>{ closeModal(); selectShip(b.dataset.slug); });
}
function emFmt(c){ return c.em!=null?` · EM ${fmt(c.em)}`:''; }
function pipFmt(c){ if(c.pw!=null) return `${fmt(Math.ceil(c.pw))}핍`; if(c.power!=null) return `~${fmt(Math.ceil(c.power))}핍?`; return ''; }
function compShort(kind,c){
  if(!c) return '';
  const cb=clsBadge(c.cls);
  if(kind==='weapon'){ const fam=c.family?` · ${c.family}`:''; const ft=fireBadge(c); return `${c.name}${fam} · ${fmt(c.dps)} DPS${susFmt(c)}${ft}${speedFmt(c)} · ${pipFmt(c)}${emFmt(c)}`; }
  if(kind==='shield') return `${cb}${c.name} · HP ${fmt(c.hp)} · ${pipFmt(c)}${emFmt(c)}`;
  if(kind==='power') return `${cb}${c.name} · ${fmt(c.pwGen!=null?c.pwGen:c.output)}p${emFmt(c)}`;
  if(kind==='cooler') return `${cb}${c.name} · ${fmt(c.rate)} · ${pipFmt(c)}${emFmt(c)}`;
  if(kind==='qd') return `${cb}${c.name} · ${(c.speed/1e6).toFixed(0)}M m/s · ${pipFmt(c)}${emFmt(c)}`;
  if(kind==='missile') return `${cb}${c.name} · ${c.missiles}xS${c.msize}`;
  if(kind==='radar') return `${cb}${c.name} · ${pipFmt(c)}${emFmt(c)}`;
  if(kind==='mount'||kind==='turret'||kind==='turretbase'){ const lay=isGimbalCard(c)?('S'+c.size+' 짐벌'):((c.guns?' · '+c.guns:'')); return `${c.name}${lay}`; }
  return (c.cls?clsBadge(c.cls):'')+c.name;
}
const CLS_META={'Military':['⚔️','군사'],'Civilian':['🛸','민간'],'Industrial':['⛏️','산업'],'Competition':['🏁','경기'],'Stealth':['👤','스텔스']};
function clsBadge(cls){ const m=CLS_META[cls||'']; return m?`<span class="badge">${m[0]} ${m[1]}</span>`:'<span class="badge">— 미분류</span>'; }
// 발사방식 뱃지 (2026-11-01): Erkul fireKind. charged 풀차지/beam 지속 구분.
function fireBadge(c){
  if(!c || !c.fireType) return '';
  const ft = c.fireType;
  if (ft === 'charged') return ' · ⚡풀차지';
  if (ft === 'beam') return ' · 🔆지속빔';
  if (ft === 'burst') return ' · 💥점사';
  if (ft === 'rapid') return ' · 🔥연사';
  return '';
}
// 탄속 표시 (2026-11-21): 게임 Ammunition.Speed (m/s, 발사체 속도). 연사속도(rpm)와 다름.
function speedFmt(c){
  if(!c || c.speed==null) return '';
  return ` · 탄속 ${fmt(c.speed)}m/s`;
}
// sustain 표시: 게임 Damage.Sustained (Erkul En()/ye() 대응).
function susFmt(c){
  if (c.sustain == null) return '';
  return ` (지속 ${fmt(c.sustain)})`;
}
function openCompModal(slotId, kind, opts){
  opts=opts||{};
  const h=(FY||[]).find(x=>x.id===slotId);
  const maxSize=opts.gunSize||(h?h.maxSize:0);
  let list, cur;
  if(opts.card){ const narrowed=h?compatCards(h,kind):null; list=narrowed||optionsFor(kind,maxSize); cur=(slotId in build)?build[slotId]:matchDefault(kind,h?h.component:null); }
  else if(opts.gunSize){ list=optionsFor('weapon',opts.gunSize); cur=build[slotId]||stockGunFor(slotId)||''; }
  else { list=optionsFor(kind,maxSize); cur=(slotId in build)?build[slotId]:(h&&h.component?matchDefault(kind,h.component):''); }
  const title=opts.title||(h?shortName(h.name):slotId);
  const defName=h&&h.component?h.component.name:'';
  $('modalRoot').innerHTML=`<div class="modal-ov" id="mov"><div class="modal">
    <div class="modal-h"><b>${title}</b><span class="sub">S${maxSize}${defName?' · 기본: '+defName:''} · ${list.length}종</span><button class="modal-x" id="mx">✕</button></div>
    <div class="modal-search"><input id="mCompQ" placeholder="부품 검색 (이름·제조사·계열…)"><select id="mCompSort" class="modal-sort"></select></div>
    <div class="chips" id="mCompChips"></div>
    <div class="modal-count" id="mCompCount"></div>
    <div class="modal-list" id="mCompList"></div></div></div>`;
  $('mx').onclick=closeModal;
  let compFCls='ALL', compFSz='ALL', compFGr='ALL', compSort='';
  const SORTS={
    '':['이름 순',(a,b)=>(a.name||'').localeCompare(b.name||'')],
    perf:['성능 높은 순',(a,b)=>{
      const pv={weapon:c=>c.dps||0,shield:c=>c.hp||0,power:c=>(c.pwGen!=null?c.pwGen:c.output)||0,cooler:c=>c.rate||0,qd:c=>c.speed||0,missile:c=>(c.missiles||0)*10+(c.msize||0),radar:()=>0}[opts.gunSize?'weapon':kind]||(()=>0);
      return (pv(b)-pv(a))||((a.name||'').localeCompare(b.name||''));
    }],
    pipAsc:['핍 적은 순',(a,b)=>(((a.pw==null?1e9:a.pw))-((b.pw==null?1e9:b.pw)))],
    emAsc:['EM 낮은 순',(a,b)=>(((a.em==null?1e9:a.em))-((b.em==null?1e9:b.em)))]
  };
  $('mCompSort').innerHTML=Object.entries(SORTS).map(([k,[t]])=>`<option value="${k}">${t}</option>`).join('');
  $('mCompSort').addEventListener('change',e=>{ compSort=e.target.value; redraw(); });
  const hasCls=list.some(c=>c.cls);
  const sizes=[...new Set(list.map(c=>c.size).filter(v=>v!=null))].sort((a,b)=>a-b);
  const grades=[...new Set(list.map(c=>String(c.grade??'')).filter(v=>v))].sort();
  const drawChips=()=>{
    let html='';
    if(hasCls){
      const keys=['ALL','Military','Civilian','Industrial','Competition','Stealth'];
      const lbl={ALL:'전체',Military:'⚔️ 군사',Civilian:'🛸 민간',Industrial:'⛏️ 산업',Competition:'🏁 경기',Stealth:'👤 스텔스'};
      html+=`<span class="grp-lbl">분류</span>`+keys.map(k=>{
        const n=k==='ALL'?list.length:list.filter(c=>(c.cls||'')===k).length;
        return n?`<button class="chip${compFCls===k?' on':''}" data-g="cls" data-c="${k}">${lbl[k]} ${n}</button>`:'';
      }).join('');
    }
    if(sizes.length>1){
      html+=`<span class="grp-lbl">사이즈</span><button class="chip sz${compFSz==='ALL'?' on':''}" data-g="sz" data-c="ALL">전체</button>`+sizes.map(s=>`<button class="chip sz${String(compFSz)===String(s)?' on':''}" data-g="sz" data-c="${s}">S${s}</button>`).join('');
    }
    if(grades.length>1){
      html+=`<span class="grp-lbl">등급</span><button class="chip gr${compFGr==='ALL'?' on':''}" data-g="gr" data-c="ALL">전체</button>`+grades.map(g=>`<button class="chip gr${compFGr===g?' on':''}" data-g="gr" data-c="${g}">${g}</button>`).join('');
    }
    $('mCompChips').innerHTML=html;
    document.querySelectorAll('#mCompChips .chip').forEach(b=>b.onclick=()=>{ const g=b.dataset.g; if(g==='cls')compFCls=b.dataset.c; else if(g==='sz')compFSz=b.dataset.c; else compFGr=b.dataset.c; drawChips(); redraw(); });
  };
  drawChips();
  const redraw=()=>draw(($('mCompQ').value||'').toLowerCase().trim());
  const specMini=(kk,c)=>{
    if(kk==='weapon') return `<span class="spec-mini">${fmt(c.dps)} DPS${c.sustain!=null?` (지속 ${fmt(c.sustain)})`:''}</span><span class="spec-mini">${c.speed!=null?`탄속 ${fmt(c.speed)}m/s`:'탄속 —'}</span><span class="spec-mini">${pipFmt(c)||'—'}</span>${c.em!=null?`<span class="spec-mini">EM ${fmt(c.em)}</span>`:''}`;
    if(kk==='shield') return `<span class="spec-mini">HP ${fmt(c.hp)}</span><span class="spec-mini">${pipFmt(c)||'—'}</span>${c.em!=null?`<span class="spec-mini">EM ${fmt(c.em)}</span>`:''}`;
    if(kk==='power') return `<span class="spec-mini">${fmt(c.pwGen!=null?c.pwGen:c.output)}p</span>${c.em!=null?`<span class="spec-mini">EM ${fmt(c.em)}</span>`:''}`;
    if(kk==='cooler') return `<span class="spec-mini">${fmt(c.rate)}</span><span class="spec-mini">${pipFmt(c)||'—'}</span>${c.em!=null?`<span class="spec-mini">EM ${fmt(c.em)}</span>`:''}`;
    if(kk==='qd') return `<span class="spec-mini">${(c.speed/1e6).toFixed(0)}M m/s</span><span class="spec-mini">${pipFmt(c)||'—'}</span>${c.em!=null?`<span class="spec-mini">EM ${fmt(c.em)}</span>`:''}`;
    if(kk==='missile') return `<span class="spec-mini">${c.missiles}xS${c.msize}</span>`;
    return '';
  };
  const draw=q=>{
    let flt=list.filter(c=>(compFCls==='ALL'||(c.cls||'')===compFCls)&&(compFSz==='ALL'||String(c.size)===String(compFSz))&&(compFGr==='ALL'||String(c.grade??'')===String(compFGr))&&((labelFor(opts.gunSize?'weapon':kind,c)+' '+(c.mfr||'')).toLowerCase().includes(q)));
    // 기본 정렬: 이름 오름차순 (드롭다운에서 성능·핍·EM 순으로 바꿀 수 있음)
    flt=[...flt].sort((SORTS[compSort]||SORTS[''])[1]);
    const rows=[{empty:true}].concat(flt);
    $('mCompCount').textContent=`${flt.length} / ${list.length}종 표시중`;
    $('mCompList').innerHTML=rows.map(r=>{
      if(r.empty) return `<button class="comp-row${!cur?' sel':''}" data-cls=""><span><span class="nm">— 미장착</span><div class="mt">슬롯 비우기</div></span></button>`;
      const c=r, cc=c.class, kk=opts.gunSize?'weapon':kind;
      return `<button class="comp-row${cc===cur?' sel':''}" data-cls="${cc}"><span><span class="nm">${compShort(kk,c)}</span><div class="mt">${specMini(kk,c)}${labelFor(kk,c)}${c.mfr?' · '+c.mfr:''}</div></span></button>`;
    }).join('');
    document.querySelectorAll('#mCompList .comp-row').forEach(b=>b.onclick=()=>{
      const v=b.dataset.cls||null;
      build[slotId]=v;
      if(opts.card) Object.keys(build).filter(k=>k.startsWith(slotId+':')).forEach(k=>delete build[k]);
      closeModal(); renderSlots(); updateStats();
    });
  };
  $('mCompQ').addEventListener('input',e=>draw(e.target.value.toLowerCase().trim()));
  draw('');
}
function renderShipList(ships) {
  // shortcut: ships param unused — modal renders from DB.ships directly. Keep signature (called from init).
}

async function selectShip(slug) {
  curShip = slug;
  build = {};
  deltaBase = null; // 함선 전환 중에는 이전 함선 기준 변화량이 섞이지 않게 지운다
  pwr.segOff = {}; pwr.grpOff = {}; pwr.coolerSegs = {}; pwr.coolerOff = {}; // 함선 변경 시 핍 배분 리셋
  
  // Load ship slots from local snapshot
  if (!window.SHIP_SLOTS) {
    try {
      const response = await fetch('ship_slots.json?v=145', {cache:'no-store'});
      const data = await response.json();
      window.SHIP_SLOTS = data;
      console.log('Loaded ship slots:', data.ships.length, 'ships,', data.slots.length, 'slots');
    } catch (e) {
      $('status').textContent = '슬롯 데이터 로드 실패: ' + e;
      return;
    }
  }
  
  const shipSlots = window.SHIP_SLOTS.slots.filter(s => s.slug === slug);
  FY = shipSlots.map(s => s.port);
  
  $('status').textContent = `${slug} — 슬롯 ${FY.length}개 (로컬 스냅샷)`;
  const _s = DB.ships.find(x => x.slug === slug);
  if (_s) $('shipCur').innerHTML = shipCurHTML(_s);
  renderSlots();
  updateStats();
  deltaSetBaseline('스톡'); // 불러온 피팅이 없으면 스톡이 비교 기준
}

function slotKind(h) {
  if (h.source !== 'game_files') return null; // ship_matrix 큐레이션 중복 제외
  const cat = (h.category || '').toLowerCase();
  const grp = (h.group || '').toLowerCase();
  const nm = (h.name || '').toLowerCase();
  // 터렛 마운트 베이스는 별도 섹션
  if (cat === 'turret' && grp === 'auxiliary') return 'turretbase';
  if (cat === 'turret' && (grp === 'weapon')) return 'turret';
  if (cat.includes('weapon_mount')) return 'mount';    // 마운트·터렛 카드 (교체 가능, 무기는 하위 선택)
  if (cat === 'special_weapon') return 'special';
  if (cat === 'weapons') return 'weapon';                    // VariPuck 등 실제 장착 무기
  if (cat.includes('missile') && nm.startsWith('hardpoint_')) return 'missile'; // 하드포인트만 (장착된 랙 중복 제외)
  if (cat.includes('shieldgenerator')) return 'shield';
  if (cat.includes('powerplant')) return 'power';
  if (cat === 'cooler') return 'cooler';
  if (cat.includes('quantumdrive')) return 'qd';
  if (cat === 'radar') return 'radar';
  if (cat.includes('lifesupport')) return 'life';
  if (cat.includes('thruster')) return 'engine'; // 추진부: 교체 불가 고정 슬롯 (전력은 함선 세그먼트값 사용)
  return null;
}

function optionsFor(kind, size) {
  // 슬롯 사이즈와 동일한 부품만 나열 (하위 사이즈 표시 안 함), 성능순 정렬
  const perf = {
    weapon: w => w.dps || 0,
    turret: w => 0, turretbase: w => 0,
    mount: w => (w.guns ? w.guns.split('+').length : 0),
    shield: w => w.hp || 0,
    power: w => w.output || 0,
    cooler: w => w.rate || 0,
    qd: w => w.speed || 0,
    radar: w => 0,
    missile: w => (w.missiles || 0) * 10 + (w.msize || 0),
  }[kind] || (w => 0);
  const byPerf = (a, b) => (perf(b) - perf(a)) || ((a.name || '').localeCompare(b.name || ''));
  const f = {
    weapon: DB.weapons.filter(w => w.size === size && !w.specialWeapon).sort(byPerf),
    turret: (DB.turrets || []).filter(w => w.size === size),
    turretbase: (DB.turrets || []).filter(w => w.size === size),
    mount: [...(DB.turrets || []).filter(w => w.size === size)].sort(byPerf),
    shield: DB.shields.filter(w => w.size === size).sort(byPerf),
    power: DB.powerplants.filter(w => w.size === size).sort(byPerf),
    cooler: DB.coolers.filter(w => w.size === size).sort(byPerf),
    qd: DB.qds.filter(w => w.size === size).sort(byPerf),
    radar: (DB.radars || []).filter(w => w.size === size).sort(byPerf),
    missile: DB.racks.filter(w => w.size === size).sort(byPerf),
  }[kind] || [];
  return f;
}

function labelFor(kind, c) {
  if (kind === 'weapon') {
    const fam = c.family ? ` · ${c.family}` : '';
    const dt = (c.dmgtype && c.dmgtype.length) ? ` [${c.dmgtype.join('+')}]` : '';
    return `${c.name} [S${c.size}·${c.grade}]${fam} — α ${fmt(c.alpha)} / ${fmt(c.dps)} DPS${dt}`;
  }
  if (kind === 'mount' || kind === 'turret' || kind === 'turretbase') {
    const layout = isGimbalCard(c) ? ('S' + c.size + ' 짐벌 (3.23+ 동일 사이즈)') : (c.guns ? '무기 ' + c.guns : '무기 없음');
    return `${c.name} [S${c.size}] ${c.mfr || ''} — ${layout}`;
  }
  if (kind === 'shield') return `${c.name} [S${c.size}·${c.grade}] ${c.mfr} — HP ${fmt(c.hp)} / ${fmt(c.regen)}/s`;
  if (kind === 'power') return `${c.name} [S${c.size}·${c.grade}] ${c.mfr} — ${fmt(c.output)} 출력`;
  if (kind === 'cooler') return `${c.name} [S${c.size}·${c.grade}] ${c.mfr} — ${fmt(c.rate)} 냉각`;
  if (kind === 'qd') return `${c.name} [S${c.size}·${c.grade}] ${c.mfr} — ${(c.speed / 1e6).toFixed(0)}M m/s`;
  if (kind === 'missile') return `${c.name} [S${c.size}] ${c.mfr} — ${c.missiles}xS${c.msize}`;
  if (kind === 'radar') return `${c.name} [S${c.size}] ${c.mfr || '—'} — 탐지장비`;
  return c.name;
}

// 시스템 슬롯 표시명: 계통 한글명 + 같은 계통 다수면 번호 (파워플랜트 / 쿨러 1 / 쿨러 2 / 쉴드 1 / 쉴드 2 / 퀀텀 드라이브 / 레이더).
// 생명유지(life)는 실제 게임 전력분배·탑재 대상이 아니라 표시 제외한다.
const SYS_LABEL = { power: '파워플랜트', cooler: '쿨러', shield: '쉴드', qd: '퀀텀 드라이브', radar: '레이더' };
function sysLabel(h, kind) {
  const base = SYS_LABEL[kind] || kind;
  return base;
}
function shortName(n) {
  return (n || '').replace(/^hardpoint_/, '').replace(/_/g, ' ').replace(/^(weapon|controller|missile|power|cooler|shield|quantum|radar|fuel)\s+/, '');
}

function engSummary(slots) {
  // 추진부는 함선 고정 부품이라 교체 대상이 아님 — 이름·사이즈별 개수만 요약
  const by = {};
  for (const h of slots) {
    const nm = (h.component && h.component.name) || h.name || 'Thruster';
    const key = `${nm} S${h.maxSize}`;
    by[key] = (by[key] || 0) + 1;
  }
  return Object.entries(by).map(([k, v]) => `${k} ×${v}`).join(' · ');
}

function subWeaponHTML(subId, gunSize, idx) {
  // turret/mount guns[i] -> same-size weapon button + modal
  const opts = optionsFor('weapon', gunSize);
  const cur = build[subId] || stockGunFor(subId) || '';
  const c = cur ? findComp('weapon', cur) : null;
  const disp = c ? compShort('weapon', c) : `<span class="ph">— 미장착 (${opts.length}) — 선택</span>`;
  if (!opts.length)
    return `<div class="slot" style="margin-left:14px" title="${subId} (S${gunSize} 무기 DB 없음)"><div class="meta"><span class="sz">S${gunSize}</span><b>↳ 무기 ${idx + 1}</b></div>`
      + `<div style="flex:1;font-size:11px;color:var(--dim)">DB 미지원</div></div>`;
  return `<div class="slot" style="margin-left:14px" title="${subId} · S${gunSize} 무기 선택"><div class="meta"><span class="sz">S${gunSize}</span><b>↳ 무기 ${idx + 1}</b></div>`
    + `<button class="comp-btn" data-cslot="${subId}" data-gsize="${gunSize}">${disp}</button></div>`;
}
function stockGunFor(subId) {
  // 순정 하위 무기: 'portId:w{i}' -> childGuns[i].stock || .class.
  //   2단계 체인(해머헤드: childGuns[].class=Mount 짐벌)일 때는
  //   stock 필드에 기록된 실제 무기 class를 쓴다.
  const m = String(subId).match(/^(.*):w(\d+)$/);
  if (!m) return '';
  const port = (FY || []).find(x => x.id === m[1]);
  // 순정이 아닌 다른 터렛 카드를 단 슬롯: 원래 순정 터렛의 스톡 무기는 미리 채우지 않는다
  // (호환 터렛의 포트 사이즈가 다를 수 있음 — 예: F7A Mk II 센터 TMSB-5 는 S4 전용).
  const selCard = port && (port.id in build) ? build[port.id] : '';
  if (selCard && port.turretClass && selCard !== port.turretClass) return '';
  const g = port && port.childGuns && port.childGuns[parseInt(m[2], 10)];
  if (!g) return '';
  return g.stock || g.class || '';
}
function cardSlotHTML(h, cardKind) {
  // layer 1: mount/turret card (replaceable). layer 2: guns[i] weapon dropdowns.
  // 호환 카드가 식별되면 선택지를 그 범위로 좁힌다 (순정 먼저).
  const narrowed = compatCards(h, cardKind);
  const cards = narrowed || optionsFor(cardKind, h.maxSize);
  const narrowedNote = narrowed ? ` · 호환 ${narrowed.length}종` : '';
  const comp = h.component || {};
  const defName = comp.name || '';
  const title = `${h.name}${defName ? ' · 기본: ' + defName : ''}`;
  const raw = (h.id in build) ? build[h.id] : matchDefault(cardKind, comp);
  const cur = raw || '';
  let selObj = (cards.find(c => c.class === cur)) || ((DB.turrets || []).find(c => c.class === cur)) || null;
  if (!selObj) selObj = findTurret(comp.scKey, comp.name);
  if ((h.id in build) && !build[h.id]) selObj = null; // user explicitly cleared
  let subs = '';
  const gunLayout = weaponLayout(h, selObj);
  // 카드에 guns 없어도 체인 레이아웃이 있으면 하위 무기 선택 표시 (Manned 터렛 등).
  if (gunLayout.length) {
    subs = gunLayout.map((gs, i) => subWeaponHTML(h.id + ':w' + i, gs, i)).join('');
  }
  const selCard = cur ? ((cards.find(c => c.class === cur)) || ((DB.turrets || []).find(c => c.class === cur)) || null) : null;
  const cardSel = cards.length
    ? `<button class="comp-btn" data-cslot="${h.id}" data-card="${cardKind}">${selCard ? compShort(cardKind, selCard) : `— 미장착 (${cards.length}) — 선택`}</button>`
    : `<div style="flex:1;font-size:11px;color:var(--dim)">고정${narrowedNote} · DB 미지원</div>`;
  const compatTag = narrowedNote ? `<div style="font-size:10px;color:var(--acc)">호환 ${cards.length}종 표시 중</div>` : '';
  return `<div style="margin-bottom:8px"><div class="slot" title="${title}${narrowedNote}"><div class="meta"><span class="sz">S${h.maxSize}</span><b>${shortName(h.name)}</b>${defName ? '<br>기본: ' + defName : ''}</div>`
    + cardSel + `</div>${compatTag}${subs}</div>`;
}
function renderSlots() {
  const wslots = FY.filter(h => slotKind(h) === 'weapon');
  const mounts = FY.filter(h => slotKind(h) === 'mount');
  const tslots = FY.filter(h => slotKind(h) === 'turret');
  const tbase = FY.filter(h => slotKind(h) === 'turretbase');
  const mslots = FY.filter(h => slotKind(h) === 'missile');
  const sysOrder = ['power', 'cooler', 'shield', 'qd', 'radar'];
  const sysRaw = FY.filter(h => sysOrder.includes(slotKind(h)))
    .sort((a, b) => sysOrder.indexOf(slotKind(a)) - sysOrder.indexOf(slotKind(b)));
  // 같은 계통 다수 슬롯에 번호 부여 (쿨러 1/2, 쉴드 1/2 …)
  const sysCount = {};
  const sys = sysRaw.map(h => {
    const kind = slotKind(h);
    sysCount[kind] = (sysCount[kind] || 0) + 1;
    const total = sysRaw.filter(x => slotKind(x) === kind).length;
    const label = SYS_LABEL[kind] || kind;
    h._disp = total > 1 ? `${label} ${sysCount[kind]}` : label;
    return h;
  });
  $('weaponSlots').innerHTML =
    (mounts.length ? '<div class="sec-h">마운트·짐벌 (카드 교체 → 무기 하위 선택)</div>' + mounts.map(h => cardSlotHTML(h, 'mount')).join('') : '')
    + (wslots.length ? '<div class="sec-h">주포 직결 (3.23+ 동일 사이즈)</div><div class="slots-grid">' + wslots.map(h => slotHTML(h, 'weapon')).join('') + '</div>' : '')
    + (tslots.length ? '<div class="sec-h">터렛 (카드 교체 → 무기 하위 선택)</div>' + tslots.map(h => cardSlotHTML(h, 'turret')).join('') : '')
    + (tbase.length ? '<div class="sec-h">터렛 베이스·특수</div><div class="slots-grid">' + tbase.map(h => slotHTML(h, 'turretbase')).join('') + '</div>' : '')
    + (mslots.length ? '<div class="sec-h">미사일 랙</div><div class="slots-grid">' + mslots.map(h => slotHTML(h, 'missile')).join('') + '</div>' : '')
    || '<p>무장 슬롯 없음</p>';
  const special = FY.filter(h => h.category === 'special_weapon');
  const specialNote = special.map(h => {
    const c = weaponByClass(h.specialClass) || {};
    return `<div style="border:1px solid var(--warn);padding:12px;margin:8px 0;color:var(--warn)"><b>특수 고정 빔: ${c.name || h.specialClass}</b><br>부품 원본 DPS ${fmt(c.dps || 0)}. 발사·충전 주기와 실효 피해 미검증. 일반 DPS·지속 DPS·추천 점수에서 제외합니다. 피해가 0이라는 뜻이 아닙니다. 전용 무장이며 일반 무기로 교체하지 않습니다.</div>`;
  }).join('');
  $('weaponSlots').innerHTML = specialNote + $('weaponSlots').innerHTML;
  const engSlots = FY.filter(h => slotKind(h) === 'engine');
  $('sysSlots').innerHTML = `<div class="slots-grid">${sys.map(h => slotHTML(h, slotKind(h))).join('')}</div>`
    + (engSlots.length ? `<div class="sec-h">추진부 (고정 슬롯 · 전력은 PWR 패널 🚀 컬럼 참조)</div><div style="font-size:11px;color:var(--dim)">${engSummary(engSlots)}</div>` : '')
    || '<p>시스템 슬롯 없음</p>';
  $('sysSlots').innerHTML = '<div style="padding:10px;border:1px solid var(--warn);margin-bottom:10px;font-size:12px">실드 HP·재생 및 파일럿/터렛 분류 일부는 덤프 집계와 차이가 남아 있습니다. <a style="color:var(--warn)" href="validation.html" target="_blank" rel="noopener">함선별 검증 차이 보고서</a>. 인게임 실측 검증은 하지 않았습니다.</div>' + $('sysSlots').innerHTML;
  document.querySelectorAll('button.comp-btn[data-cslot]').forEach(btn => {
    btn.addEventListener('click', () => {
      const slot = btn.dataset.cslot;
      if (btn.dataset.card) openCompModal(slot, btn.dataset.card, { card: true, title: shortName((FY.find(x => x.id === slot) || {}).name || slot) });
      else if (btn.dataset.gsize) openCompModal(slot, 'weapon', { gunSize: parseInt(btn.dataset.gsize, 10), title: '↳ 무기' });
      else {
        const h = (FY || []).find(x => x.id === slot);
        openCompModal(slot, slotKind(h), { title: shortName(h.name) });
      }
    });
  });
}

function slotHTML(h, kind) {
  const opts = optionsFor(kind, h.maxSize);
  const defName = h.component ? h.component.name : '';
  const title = `${h.name}${defName ? ' · 기본: ' + defName : ''}`;
  if (!opts.length) {
    // 고정 슬롯 (추진부·생명유지 등): 교체 불가, FY 기본값 표시のみ
    const disp0 = h._disp || shortName(h.name);
    return `<div class="slot" title="${title} (고정 슬롯 — 교체 불가)"><div class="meta"><span class="sz">S${h.maxSize}</span><b>${disp0}</b>${defName ? '<br>기본: ' + defName : ''}</div>`
      + `<div style="flex:1;font-size:11px;color:var(--dim)">고정 · DB 미지원</div></div>`;
  }
  const rawCur = (h.id in build) ? build[h.id] : (h.component ? matchDefault(kind, h.component) : '');
  const selObj = rawCur ? (opts.find(c => c.class === rawCur) || null) : null;
  const disp = h._disp || shortName(h.name);
  return `<div class="slot" title="${title}"><div class="meta"><span class="sz">S${h.maxSize}</span><b>${disp}</b>${defName ? '<br>기본: ' + defName : ''}</div>
  <button class="comp-btn" data-cslot="${h.id}">${selObj ? compShort(kind, selObj) : `— 미장착 (${opts.length}) — 선택`}</button></div>`;
}

function normCls(s) {
  // ship slots carry lowercase scKeys with occasional _gs_ infix
  // (aegs_hammerhead_gs_scitem_...) vs DB class (AEGS_Hammerhead_SCItem_...)
  return (s || '').toLowerCase().replace(/_gs_/g, '_');
}
function findTurret(scKey, name) {
  const pool = DB.turrets || [];
  if (scKey) {
    let hit = pool.find(c => (c.class || '').toLowerCase() === String(scKey).toLowerCase());
    if (hit) return hit;
    const n = normCls(scKey);
    hit = pool.find(c => normCls(c.class) === n);
    if (hit) return hit;
  }
  if (name) {
    const hit = pool.find(c => (c.name || '') === name);
    if (hit) return hit;
  }
  return null;
}
function turretCompat(h) {
  // 이 포트에 달리는 카드: 순정 turretClass + 호환 childGuns[].class (게임 파일 체인)
  // + 포트 태그·타입 규칙으로 호환되는 다른 터렛 카드 (h.compat, enrich_turret_slots.py).
  // 정보 없으면 null = 구동작.
  const tc = h.turretClass || null;
  const kids = h.childGuns || [];
  const compat = h.compat || [];
  if (!tc && !kids.length && !compat.length) return null;
  const set = new Set();
  if (tc) set.add(String(tc).toLowerCase());
  for (const k of kids) if (k.class) set.add(String(k.class).toLowerCase());
  for (const c of compat) set.add(String(c).toLowerCase());
  return set;
}
function compatCards(h, cardKind) {
  // 포트 호환 카드만 좁힌다. 없으면 null (호출자가 구동작 유지).
  const set = turretCompat(h);
  if (!set) return null;
  const pool = DB.turrets || [];
  const sameSize = pool.filter(c => c.size === h.maxSize);
  const hit = sameSize.filter(c => set.has(String(c.class).toLowerCase()));
  if (!hit.length) return null;
  return hit.sort((a, b) => {
    const aStock = a.class && h.turretClass &&
      String(a.class).toLowerCase() === String(h.turretClass).toLowerCase() ? 0 : 1;
    const bStock = b.class && h.turretClass &&
      String(b.class).toLowerCase() === String(h.turretClass).toLowerCase() ? 0 : 1;
    return (aStock - bStock) || ((a.name || '').localeCompare(b.name || ''));
  });
}
function parseGuns(g) {
  // 'S4 + S4 + S4 + S4' -> [4,4,4,4]
  return (String(g || '').match(/S(\d+)/g) || []).map(x => parseInt(x.slice(1), 10));
}
function isGimbalCard(c) {
  // VariPuck 계열 + Gilroy 짐벌: 3.23+ 동일 사이즈 규칙 적용 대상
  const cls = c.class || '', nm = c.name || '';
  return cls.startsWith('Mount_Gimbal_') || /varipuck|gimbal/i.test(nm);
}
function weaponLayout(h, card) {
  if ((h.id in build) && !build[h.id]) return [];
  const stock = h.turretClass || '';
  if (h.childGuns && h.childGuns.length && (!card || card.class === stock))
    return h.childGuns.filter(g => g.max > 0).map(g => g.max);
  return card ? cardGuns(card) : [];
}
function cardGuns(card) {
  // 짐벌: S(n) 카드 → S(n) 무기 (optionsFor가 동일 사이즈만 나열)
  // 고정 마운트·터렛: DB guns 그대로 (멀티건 레이아웃 유지)
  if (isGimbalCard(card)) return [card.size];
  return parseGuns(card.guns);
}
function matchDefault(kind, comp) {
  // try to preselect stock component if in DB
  comp = comp || {};
  if (kind === 'mount' || kind === 'turret' || kind === 'turretbase') {
    const hit = findTurret(comp.scKey, comp.name);
    return hit ? hit.class : '';
  }
  const pool = { weapon: DB.weapons, shield: DB.shields, power: DB.powerplants, cooler: DB.coolers, qd: DB.qds, missile: DB.racks, radar: DB.radars || [] }[kind] || [];
  // 2026-11-13: missile 풀 추가(미사일 랙 기본 선택 복구) + scKey 대소문자 무시 (FY scKey 는 소문자)
  const sk = String(comp.scKey || '').toLowerCase();
  const hit = (sk && (pool.find(c => (c.class || '').toLowerCase() === sk) || (kind === 'weapon' && weaponByClass(comp.scKey))))
           || pool.find(c => c.class === comp.scKey || c.name === comp.name || (c.vn || []).includes(comp.name));
  return hit ? hit.class : '';
}

function findComp(kind, cls) {
  const pool = { weapon: DB.weapons, turret: DB.turrets, turretbase: DB.turrets, mount: DB.turrets, shield: DB.shields, power: DB.powerplants, cooler: DB.coolers, qd: DB.qds, missile: DB.racks, radar: DB.radars || [] }[kind] || [];
  if (kind === 'weapon') return weaponByClass(cls);
  return pool.find(c => c.class === cls);
}
// 동사이즈 대표 미사일 (2026-11-01): 최고 damage 1종. 랙 합산 추정치용.
function bestMissile(size) {
  const list = (DB.missiles || []).filter(m => m.size === size);
  if (!list.length) return null;
  return list.reduce((a, b) => ((b.damage || 0) > (a.damage || 0) ? b : a));
}

// Full drain, cooldown, refill cycle. Rounded ammo count is intentional.
// Formula cross-checked against Erkul's public energy capacitor calculation.
function capacitorCycle(c, ratio) {
  if (!(c.capAmmo > 0 && c.capRegen > 0 && c.rpm > 0)) return null;
  const ammo = Math.round(c.capAmmo * Math.max(0, Math.min(1, ratio)));
  const regen = c.capRegen * Math.max(0, Math.min(1, ratio));
  if (ammo <= 0 || regen <= 0) return { dps: 0, ammo: 0, fire: 0, refill: 0 };
  const fire = ammo / (c.rpm / 60);
  const refill = (c.capCooldown || 0) + ammo / regen;
  const alpha = c.cycleAlpha != null ? c.cycleAlpha : Object.values(c.alphaRaw || {}).reduce((a,b)=>a+b,0) || c.alpha || 0;
  return { dps: ammo * alpha / (fire + refill), ammo, fire, refill };
}

function fitStats() {
  // Erkul-style: 2-pass. 1차: 그룹별 장착품 수집 → 2차: segOff(끈 핍 수) 분배.
  // 핍 = 실제 게임값 data/power_units.json 반영(db.json의 pw/pwGen).
  //   pw     : 소비 SPowerSegmentResourceUnit.units (실드1 Shimmer=1, 무기 1.2 등)
  //   pwGen  : 발전 SPowerSegmentResourceUnit.units (파워플랜트 10~25)
  //   블럭 수 = ceil(raw), 총량 계산은 raw. 값이 없으면 PowerDraw 추정 + estCount++.
  const s = { dps: 0, alpha: 0, power: 0, output: 0, powerBase: 0, heat: 0, cooling: 0, hp: 0, regen: 0, guns: 0, qdspeed: 0, wregen: 0, avail: 0, short: 0, ppPips: 0, estCount: 0, shieldAbs: {}, downedDelay: 0, damagedDelay: 0 };
  const typeDps = {};
  const guns = [];
  const poolItems = []; // 에너지 무기 풀 스케일 대상 {c, sus, ratio}
  const perGroup = {};
  for (const g of PWR_GROUPS) perGroup[g.id] = { power: 0, heat: 0, units: 0, maxUnits: 0 };
  const items = [];
  const pps = []; // 장착 파워플랜트 (루프 밖에서 발전핍 결합)
  const coolerList = [];
  const effVal = (h, kind) => ((h.id in build) ? build[h.id] : (h.component ? matchDefault(kind, h.component) : ''));
  const pushWeaponSub = (slotId, cls, src) => {
    if (!cls) return;
    const c = findComp('weapon', cls);
    if (!c) return;
    const grp = kindToGroup('weapon');
    // 그룹 OFF 여도 아이템은 수집한다 — 컬럼(핍 영역) 유지용 maxUnits 집계. 스탯·핍 배분만 건너뛴다.
    const grpOff = !!pwr.grpOff[grp];
    const real = c.pw != null;
    const pwRaw = real ? c.pw : (c.power || 0);
    const maxU = Math.max(1, Math.ceil(pwRaw));
    items.push({ slotId, c, kind: 'weapon', grp, grpOff, maxU, real, pwRaw, src: src || 'pilot' });
  };
  for (const h of (FY || [])) {
    const kind = slotKind(h);
    if (!kind || kind === 'engine' || kind === 'turretbase') continue; // 추진부 고정 슬롯은 전력 집계 제외
    if (kind === 'special') {
      pushWeaponSub(h.id, h.specialClass, 'pilot');
      if (items.length) items[items.length - 1].special = true;
      continue;
    }
    if (kind === 'mount' || kind === 'turret') {
      // 카드 구조물 자체는 전력 없음 — 하위 무기만 집계
      const cardCls = effVal(h, kind);
      let selObj = cardCls ? (((DB.turrets || []).find(c => c.class === cardCls)) || null) : findTurret((h.component || {}).scKey, (h.component || {}).name);
      if (cardCls && !selObj) selObj = null;
      if ((h.id in build) && !build[h.id]) selObj = null;
      weaponLayout(h, selObj).forEach((gs, i) => pushWeaponSub(h.id + ':w' + i,
        (h.id + ':w' + i in build) ? build[h.id + ':w' + i] : stockGunFor(h.id + ':w' + i),
        h.weaponControl || (kind === 'turret' ? 'turret' : 'pilot')));
      continue;
    }
    const val = effVal(h, kind);
    if (!val) continue;
    const c = findComp(kind, val);
    if (!c) continue;
    if (kind === 'power') {
      // 발전핍(pwGen)은 루프 밖에서 결합한다 (복수 PP는 단순 합산이 아님).
      pps.push(c);
      continue;
    }
    // 미사일 랙 합산 (Erkul fn() 대응 2026-11-01): capacity × 동사이즈 대표 미사일.
    // 랙에 개별 미사일 장착 UI가 없으므로 동일 S 최고 damage 미사일로 추정치 계산.
    if (kind === 'missile') {
      const cap = c.capacity || c.missiles || 0;
      const rep = bestMissile(c.msize);
      const dmg = rep ? (rep.damage || 0) : 0;
      s.mslCount = (s.mslCount || 0) + cap;
      s.mslDmg = (s.mslDmg || 0) + dmg * cap;
      if (rep) {
        const key = rep.seeker || '미사일';
        s.mslBy = s.mslBy || {};
        s.mslBy[key] = (s.mslBy[key] || 0) + dmg * cap;
        if (!s.mslRep || dmg > (s.mslRep.damage || 0)) s.mslRep = rep;
      }
      continue;
    }
    if (NO_POWER_KINDS.has(kind)) continue; // 미사일 등: 전력 배분 대상 아님 (핍·열·추정 모두 제외)
    if (kind === 'qd') {
      // 비행 모드 기준(2026-11-14): 게임 함선 데이터(UsedSegmentsShields/Quantum)에서
      // QD는 비행·퀀텀 두 모드 모두 전력 세그먼트 집계에 없다. PWR 컬럼·전력·열 집계에서
      // 제외하고, 양자항행 정보(속도/스풀/이동시간) 표시용 스펙만 수집한다.
      s.qdspeed = Math.max(s.qdspeed, c.speed || 0);
      if (!s.qd || (c.speed || 0) > (s.qd.speed || 0)) s.qd = c;
      continue;
    }
    const grp = kindToGroup(kind);
    // 그룹 OFF 여도 아이템은 수집한다 (위와 동일 — 핍 영역 유지). 스탯·핍 배분은 2차 루프에서 제외.
    const grpOff = !!pwr.grpOff[grp]; // 그룹 전체 OFF (Erkul powerToggle)
    // 핍 = 실제 게임값 pw(SPowerSegmentResourceUnit.units).
    // 없을 때만 PowerDraw 기반 추정치로 폴백하고 real=false 로 표시한다.
    const real = c.pw != null;
    const pwRaw = real ? c.pw : (c.power || 0);
    const maxU = Math.max(1, Math.ceil(pwRaw));
    items.push({ slotId: h.id, c, kind, grp, grpOff, maxU, real, pwRaw });
  }
  // 비행 모드 기준 고정 계통(2026-11-14): 추진(FlightController)·생명유지(LifeSupportGenerator)는
  // 교체 불가 고정 슬롯이라 아이템 덤프에 전력치가 없지만, 함선 데이터의 계통별 세그먼트
  // (Power.UsedSegmentsGrouped/MaxSegments → stockUsed/stockMax)에 실제 게임값이 있다.
  // 1핍=1세그먼트(pwRaw=1) 고정 컬럼으로 추가한다 (비행 모드에서 상시 ON).
  {
    const ship0 = (DB.ships || []).find(x => (x.slug === curShip || x.class === curShip)) || {};
    for (const gid of ['engine', 'lifeSupport']) {
      const mx = ship0.stockMax && ship0.stockMax[gid];
      if (mx == null || mx <= 0) continue;
      const maxU = Math.max(1, Math.ceil(mx));
      // pwRaw=maxU 여야 eff=pwRaw×units/maxU=units 가 된다 (1핍=1세그먼트).
      items.push({ slotId: '__' + gid, c: { name: gid }, kind: gid, grp: gid, grpOff: !!pwr.grpOff[gid], maxU, real: true, pwRaw: maxU });
    }
    // 유틸 고정 계통: 트랙터빔·마이닝헤드·살비지헤드·QED·휠컨트롤러 등
    // 표준 그룹 밖 스톡 세그먼트(게임값)를 유틸 컬럼 하나로 합산한다.
    const KNOWN = new Set(['weapon', 'coolers', 'shield', 'radar', 'lifeSupport', 'engine', 'qd', 'power']);
    let ux = 0;
    for (const [k, v] of Object.entries(ship0.stockMax || {})) if (!KNOWN.has(k) && v > 0) ux += v;
    if (ux > 0) {
      const maxU = Math.max(1, Math.ceil(ux));
      items.push({ slotId: '__utility', c: { name: 'utility' }, kind: 'utility', grp: 'utility', grpOff: !!pwr.grpOff.utility, maxU, real: true, pwRaw: maxU });
    }
  }
  // 복수 파워플랜트 결합(2026-11-14): 게임 GenerationSegments는 단순 합산이 아니라
  //   segments = Σ round(X_i/n) + (n-1)×Σ size_i   (스톡 141/142척 일치)
  // 단일 PP면 그대로.
  {
    const gen = p => (p.pwGen != null ? p.pwGen : (p.output || 0));
    const n = pps.length;
    if (n === 1) s.output = gen(pps[0]);
    else if (n > 1) s.output = pps.reduce((a, p) => a + Math.round(gen(p) / n), 0)
      + (n - 1) * pps.reduce((a, p) => a + (p.size || 0), 0);
    s.ppPips = s.output;
  }
  // 실드 풀 캡(2026-11-14): 게임은 PowerPools.Shield.Size(동시에 켜지는 실드 수)만큼만
  // 세그먼트를 쓴다 (스톡 121/123척 일치). 풀을 넘는 실드는 전력·열·핍에서 제외(기본 OFF).
  // HP/재생 등 방어 스탯 표시는 기존대로 장착분 전체 합산.
  {
    const ship0 = (DB.ships || []).find(x => (x.slug === curShip || x.class === curShip)) || {};
    const sh = items.filter(i => i.kind === 'shield');
    if (sh.length) {
      let n = ship0.spool;
      if (n == null || n === -1) n = sh.length;
      [...sh].sort((a, b) => b.pwRaw - a.pwRaw).forEach((it, i) => { it.poolOff = i >= n; });
    }
  }
  // 그룹별 총 핍 → 목표 배분량.
  //  segOff = 그룹에서 꺼진 핍 수 이므로 목표 = 총량 - off.
  //  아이템별 비례 반올림으로 나누면 총량이 목표와 어긋난다
  //  (예: 무기 2문×2핍=4핍 그룹에서 off=3 → round(1.5)=2 씩 깎여 총 0핍).
  //  슬롯 순서대로 목표량까지 채워 총량을 정확히 맞춘다.
  const grpMax = {}, grpLeft = {}, grpPranges = {};
  for (const it of items) {
    grpMax[it.grp] = (grpMax[it.grp] || 0) + (it.poolOff ? 0 : it.maxU);
    // P0: 그룹별 pranges 수집 — 슬롯 중 최대 Start 범위를 가진 대표 pranges 사용.
    // (동일 계통 내 아이템 pranges가 다르면 Start 최대값이 가장 보수적)
    const pr = it.c.pranges;
    if (pr && pr.length) {
      const cur = grpPranges[it.grp];
      const span = Math.max(...pr.map(p => p.s != null ? p.s : 0));
      const curSpan = cur ? Math.max(...cur.map(p => p.s != null ? p.s : 0)) : -1;
      if (!cur || span > curSpan) grpPranges[it.grp] = pr;
    }
  }
  // Weapon items share a ship-level power pool. Seven 1-pip guns on a
  // 4-pip pool consume 4 ship pips, not 7. Keep the item/pool DPS scaling
  // separate: reducing the shared group changes capacitor cycles for all guns.
  const poolShip = (DB.ships || []).find(x => x.slug === curShip || x.class === curShip) || {};
  const weaponItems = items.filter(it => it.kind === 'weapon');
  const weaponRawPower = weaponItems.reduce((sum, it) => sum + it.pwRaw, 0);
  const weaponCap = Math.min(Math.ceil(weaponRawPower), poolShip.wpool > 0 ? poolShip.wpool : Infinity);
  const weaponPooled = weaponItems.length > 0;
  if (weaponPooled) grpMax.weapon = weaponCap;
  const weaponSelected = pwr.grpOff.weapon ? 0 : Math.min(
    Math.max(0, weaponCap - (pwr.segOff.weapon || 0)),
    pwr.poolSel == null ? weaponCap : Math.max(0, pwr.poolSel));
  for (const gid of Object.keys(grpMax)) {
    const off = Math.max(0, Math.min(pwr.segOff[gid] || 0, grpMax[gid]));
    grpLeft[gid] = grpMax[gid] - off;
  }
  // 실드는 pw 큰 것부터 채운다 (풀 캡 안 우선순위).
  for (const it of items.slice().sort((a, b) => (a.kind === 'shield' && b.kind === 'shield') ? b.pwRaw - a.pwRaw : 0)) {
    if (it.grpOff) { perGroup[it.grp].maxUnits += it.poolOff ? 0 : it.maxU; continue; } // OFF 계통: 총핍(maxUnits)만 집계해 컬럼 유지, 스탯·핍 배분 제외
    let units = it.poolOff ? 0 : it.maxU;
    const slotId = it.slotId;
    if (it.kind === 'cooler') {
      // 쿨러는 그룹이 아니라 슬롯 단위로 관리 (Erkul: 쿨러마다 독립 컬럼)
      if (pwr.coolerOff[slotId]) units = 0;
      else if (pwr.coolerSegs[slotId] != null) units = Math.max(0, Math.min(it.maxU, pwr.coolerSegs[slotId]));
      else units = it.maxU;
    } else if (it.kind === 'weapon' && weaponPooled) {
      // Power allocation changes capacitor refill, not projectile damage or RPM.
      units = weaponSelected > 0 || weaponRawPower === 0 ? it.maxU : 0;
    } else {
      const take = Math.max(0, Math.min(it.maxU, grpLeft[it.grp] || 0));
      grpLeft[it.grp] = (grpLeft[it.grp] || 0) - take;
      units = take;
    }
    const eff = it.maxU > 0 ? it.pwRaw * units / it.maxU * (it.kind === 'weapon' ? 0 : 1) : 0;
    s.power += eff; s.powerBase += it.c.powerBase || 0;
    if (!it.real) s.estCount = (s.estCount || 0) + 1;
    s.heat += it.poolOff ? 0 : (it.c.heat || 0);
    perGroup[it.grp].power += eff;
    perGroup[it.grp].heat += it.poolOff ? 0 : (it.c.heat || 0);
    perGroup[it.grp].units += units;
    perGroup[it.grp].maxUnits += it.poolOff ? 0 : it.maxU;
    if (it.kind === 'cooler') {
      const minimum = Math.max(1, Math.round(it.maxU * (it.c.pwMinFrac || 1 / it.maxU)));
      s.cooling += units >= minimum ? (it.c.rate || 0) * units / it.maxU * qnSpv(units, it.c.pranges) : 0;
      coolerList.push({ slotId, name: it.c.name || '', units, maxUnits: it.maxU, pwRaw: it.pwRaw, off: !!pwr.coolerOff[slotId], pranges: it.c.pranges || null });
    }
    if (it.kind === 'weapon' && !it.special) {
      // Enabled guns keep projectile damage and RPM. Energy sustained DPS is
      // calculated below from the shared-pool capacitor cycle, not scaled twice.
      const c = it.c;
      const ratio = it.maxU > 0 ? units / it.maxU : 1;
      const isEnergy = (c.capAmmo || 0) > 0 && (c.capRegen || 0) > 0;
      const bval = (c.dps || 0) * ratio, aval = (c.alpha || 0) * ratio;
      s.dpsBurst = (s.dpsBurst || 0) + bval;
      s.alpha += aval; s.guns++;
      // 파일럿/터렛 분리 합산 (정답지 stockDps/turretDps 대조용).
      if (it.src === 'turret') {
        s.turretBurst = (s.turretBurst || 0) + bval;
        s.turretAlpha = (s.turretAlpha || 0) + aval;
      } else {
        s.pilotBurst = (s.pilotBurst || 0) + bval;
        s.pilotAlpha = (s.pilotAlpha || 0) + aval;
      }
      s.wregen += (c.regen || 0) * ratio;
      guns.push(c);
      // 에너지 무기의 타입별 DPS는 2차 패스에서 sustain 비례로 넣는다 (1차 skip).
      if (!isEnergy) {
        const bSus = (c.sustain != null ? c.sustain : c.dps) || 0;
        for (const [k, v] of Object.entries(c.dpsRaw || {})) typeDps[k] = (typeDps[k] || 0) + v * ratio * (bSus / ((c.dps || 0) || 1));
        // 탄도 sustain 분리 합산 (sustain 없으면 버스트 폴백).
        if (it.src === 'turret') s.turretDps = (s.turretDps || 0) + bSus * ratio;
        else s.pilotDps = (s.pilotDps || 0) + bSus * ratio;
        if (c.sustain != null) s.hasSustain = true;
      }
      // 에너지 무기는 풀 스케일 대상 → 2차 패스에서 poolRatio 확정 후 적용.
      if (isEnergy) {
        let sus = null;
        if (c.sustain != null) sus = c.sustain;
        poolItems.push({ c, sus, ratio, src: it.src || 'pilot' });
        if (sus != null || (c.capAmmo || 0) > 0) s.hasSustain = true;
      } else {
        s.dps += ((c.sustain != null ? c.sustain : c.dps) || 0) * ratio;
      }
    }
    if (it.kind === 'shield') {
      s.hp += it.c.hp || 0;
      const minimum = Math.max(1, Math.round(it.maxU * (it.c.pwMinFrac || 1 / it.maxU)));
      if (!it.poolOff && units >= minimum) s.regen += (it.c.regen || 0) * units / it.maxU * qnSpv(units, it.c.pranges);
      // 실효 탱킹용: 흡수율(absorption) + 재생 지연 수집.
      // absorption[t] = 피격 피해 중 실드가 흡수(경감)하는 비율.
      // 남은 (1-avg) 는 실드를 관통해 선체로 들어간다(탄도 관통 특성).
      const ab = it.c.absorption || {};
      for (const t of ['Physical', 'Energy', 'Distortion']) {
        const v = ab[t];
        if (!v) continue;
        const lo = v.Minimum != null ? v.Minimum : 1;
        const hi = v.Maximum != null ? v.Maximum : 1;
        const a = s.shieldAbs[t] || (s.shieldAbs[t] = { sum: 0, n: 0, min: 1, max: 0, lo: 1, hi: 1 });
        a.sum += (lo + hi) / 2; a.n++; a.min = Math.min(a.min, lo); a.max = Math.max(a.max, hi);
      }
      if (it.c.downedDelay != null) s.downedDelay = Math.max(s.downedDelay, it.c.downedDelay);
      if (it.c.damagedDelay != null) s.damagedDelay = Math.max(s.damagedDelay, it.c.damagedDelay);
    }
  } // end for (FY slots)
  if (weaponPooled) {
    perGroup.weapon.maxUnits = weaponCap;
    perGroup.weapon.units = weaponSelected;
    perGroup.weapon.power = Math.min(weaponRawPower, weaponSelected);
    s.power += perGroup.weapon.power;
  }
  // (QD 집계용 코드는 제거됨 — QD 스펙은 슬롯 수집 단계에서 s.qd/s.qdspeed로 직접 수집)
  // ---- 2차 패스: Erkul Ln() 무기 풀 (2026-11-01) ----
  // poolSize = 함선 PowerPools.WeaponGun.Size (-1=무제한, null=정보없음→풀없음).
  // consumption = Σ장착 에너지무기 pw(계통핍 배분 후 실소모).
  // selected = poolSel(사용자 선택, 기본 poolSize) → poolRatio=min(1,selected/consumption).
  // Energy capacitor cycles use the shared pool; ballistic sustain is item-derived.
  {
    // Ballistic standby consumption also shares the weapon power pool.
    const consumption = weaponRawPower;
    const hasPool = weaponItems.length > 0;
    const selected = weaponSelected;
    const poolRatio = consumption > 0 ? Math.min(1, selected / consumption) : (selected > 0 ? 1 : 0);
    s.pool = hasPool ? { size: weaponCap, selected, consumption, ratio: poolRatio } : null;
    s.weaponCycles = [];
    for (const p of poolItems) {
      const c = p.c;
      let scaled = 0;
      const cycle = capacitorCycle(c, poolRatio);
      if (cycle) {
        scaled = cycle.dps;
        s.weaponCycles.push({ name: c.name, ...cycle });
      } else {
        scaled = ((p.sus != null ? p.sus : c.dps) || 0) * poolRatio;
        s.dpsApprox = true;
      }
      s.dps += scaled * p.ratio;
      // 에너지 sustain도 파일럿/터렛 분리 합산.
      if (p.src === 'turret') s.turretDps = (s.turretDps || 0) + scaled * p.ratio;
      else s.pilotDps = (s.pilotDps || 0) + scaled * p.ratio;
      // 타입별 DPS: 1차에서 skip했으므로 sustain 비례로 전량 반영.
      {
        const val = scaled * p.ratio;
        const tot = Object.values(c.dpsRaw || {}).reduce((a, b) => a + b, 0);
        if (tot > 0) {
          for (const [k, v] of Object.entries(c.dpsRaw || {})) typeDps[k] = (typeDps[k] || 0) + val * v / tot;
        } else if (val > 0) {
          typeDps['Energy'] = (typeDps['Energy'] || 0) + val;
        }
      }
    }
  }
  s.avail = s.output;   // 스로틀 없음: 발전핍을 100% 사용
  s.short = Math.max(0, s.power - s.avail);
  s.typeDps = typeDps; s.guns = guns; s.perGroup = perGroup; s.perCooler = coolerList;
  // ---- P0: spviewer식 Qn 병행 집계 (Erkul식과 나란히 표시, 검증용) ----
  //  rt = units × Qn(units, pranges) — Qn은 Start 구간별 Modifier 조회.
  //  덤프가 UnitPerSec/Segment 분리형이 아니라 Rate 단일값이라
  //  nt=UnitPerSec+Segment 재현은 불가, Qn 스케일만 적용한다.
  //  쉴드 nt = pw × currentModifier는 perGroup.units/maxUnits로 근사.
  for (const gid of Object.keys(s.perGroup)) {
    const pg = s.perGroup[gid];
    pg.pranges = grpPranges[gid] || null;
    pg.spv = pg.units * qnSpv(pg.units, pg.pranges);
  }
  return s;
}

// P1: 함선 스톡 배분 (db.json ships[].stockUsed, sim 그룹 id 기준).
function stockFor(gid) {
  const ship = (DB.ships || []).find(x => (x.slug === curShip || x.class === curShip)) || {};
  const su = ship.stockUsed || {};
  return su[gid] != null ? su[gid] : null;
}

// spviewer Qn() 그대로: e(인가 칸수)가 속한 Start 구간의 Modifier 반환.
// pranges = [{s:Start, m:Modifier}] (db.json 단축형). 없으면 1.
function qnSpv(units, pranges) {
  if (!pranges || !pranges.length) return 1;
  let mod = 1, best = -Infinity;
  for (const p of pranges) {
    const st = p.s != null ? p.s : 0;
    if (units >= st && st >= best) { best = st; mod = (p.m != null ? p.m : 1); }
  }
  return mod;
}

function pipCells(maxU, units, extraCls) {
  // 셀은 아래→위로 센다: 가장 아래 칸이 1핍. data-pip = 그 칸을 눌렀을 때의 배분 핍 수.
  const shown = Math.min(maxU, 24);
  const onN = Math.min(units, shown);
  const emptyN = Math.max(0, shown - onN);
  let html = '';
  for (let i = 0; i < emptyN; i++) html += `<div class="pip" data-pip="${shown - i}"></div>`;
  for (let i = 0; i < onN; i++) html += `<div class="pip on${extraCls}" data-pip="${onN - i}"></div>`;
  return html;
}

function renderPwrBlocks() {
  // Erkul-style 8 power columns: stacked pip blocks + group icon toggle.
  // 칸 클릭 = 그 칸까지만 배분 (아래에서 센 수). 같은 칸 다시 클릭 = 1핍 감소.
  // 아이콘 클릭 = 그룹 전체 OFF/ON. 쿨러는 슬롯별 개별 컬럼. 핍=실제 게임값 ceil(pw).
  const f = fitStats();
  // Erkul 컬럼 순서: weapon → engine → shield → qdrive → radar → lifeSupport,
  // 그리고 쿨러는 집계하지 않고 **슬롯마다 개별 컬럼**으로 마지막에 붙인다.
  // 빈 계통(maxU=0)은 컬럼 자체를 숨긴다 — 아이콘 자리 차지 방지.
  const famCols = PWR_GROUPS.filter(g => g.id !== 'coolers').filter(g => (f.perGroup[g.id].maxUnits || 0) > 0).map(g => {
    const pg = f.perGroup[g.id];
    const maxU = pg.maxUnits, units = pg.units;
    const off = !!pwr.grpOff[g.id];
    const over = f.short > 0; // 전력 오버: 게이지에 초과 표시
    // OFF 계통도 핍 칸은 그대로 보이게: 전체 칸을 회색(grp-off)으로 채운다.
    const blocks = pipCells(maxU, off ? maxU : units, (off ? ' grp-off' : '') + (over && !off && units > 0 ? ' over' : ''));
    const num = maxU > 0 ? `<div class="pip-num">${off ? 0 : units}</div>` : '';
    const noData = maxU === 0;
    const qn = qnSpv(off ? 0 : units, pg.pranges);
    const spvTxt = (!off && pg.pranges)
      ? `<div class="pwr-w" style="opacity:.65" title="spviewer Qn: ${units}x${qn}">Qn ${fmt(pg.spv)}</div>` : '';
    const stock = stockFor(g.id);
    const stockTxt = (stock != null && !noData)
      ? `<div class="pwr-w" style="opacity:.55" title="스톡 배분 (게임 덤프 UsedSegmentsGrouped)">S ${fmt(stock)}</div>` : '';
    // 무기 캐패시터 줄 (Erkul Ln/U, 기존 🔋 풀 컬럼 흡수): 에너지 무기 있을 때만.
    // 클릭 = 풀 핍 직접 조절 (줄 클릭 위치로 근접 칸 추정).
    let capTxt = '';
    if (g.id === 'weapon' && !off && !noData && f.pool && f.pool.size != null && f.pool.size !== -1) {
      const pool = f.pool;
      const pu = Math.round(pool.selected);
      const pct = pool.consumption > 0 ? Math.round(pool.ratio * 100) : 100;
      capTxt = `<div class="pwr-w capline" data-cap="1" style="color:var(--acc);cursor:pointer" title="무기 캐패시터: 에너지 무기 출력 비율 ${pct}% (선택 ${pu}/${pool.size}핍). 줄 클릭=그 위치까지 풀 배분">🔋 ${pu}/${pool.size} · ${pct}%</div>`;
    }
    const useTxt = noData ? '<div class="pwr-w">—</div>'
      : `<div class="pwr-w use-line">${off ? 'OFF' : units + '/' + maxU + '핍'}<span class="dlt" data-delta="grp_${g.id}"></span></div>`;
    const sub = `<div class="pwr-w">${off ? '' : fmt(pg.power) + 'p'}</div>` + spvTxt + stockTxt + capTxt;
    const tip = noData
      ? `${g.label}: 이 함선에 해당 슬롯이 없거나 전력 데이터가 게임 덤프에 없음`
      : `${g.label}: 칸 클릭=그 칸까지 배분(아래부터), 같은 칸 재클릭=1핍 감소, 아이콘=계통 전체 ON/OFF`;
    return `<div class="pwr-col${off ? ' off' : ''}${noData ? ' nodata' : ''}" data-grp="${g.id}" title="${tip}">`
      + `<div class="pwr-ico" data-ico="${g.id}">${g.icon}</div>`
      + useTxt
      + sub
      + `<div class="pips bottom">${blocks}</div>` + `</div>`;
  }).join('');

  const coolerCols = (f.perCooler || []).map(cc => {
    const off = !!pwr.coolerOff[cc.slotId];
    const units = off ? 0 : cc.units;
    const maxU = cc.maxUnits;
    // OFF 쿨러도 핍 칸 유지: 전체 칸을 회색(grp-off)으로 채운다.
    const blocks = pipCells(maxU, off ? maxU : units, off ? ' grp-off' : '');
    const useTxt = `<div class="pwr-w use-line">${off ? 'OFF' : units + '/' + maxU + '핍'}<span class="dlt" data-delta="cool_${cc.slotId}"></span></div>`;
    const draw = maxU > 0 ? cc.pwRaw * units / maxU : 0;
    const cqn = qnSpv(off ? 0 : units, cc.pranges);
    const cspv = units * cqn;
    const cspvTxt = (!off && cc.pranges)
      ? `<div class="pwr-w" style="opacity:.65" title="spviewer Qn: ${units}x${cqn}">Qn ${fmt(cspv)}</div>` : '';
    const sub = `<div class="pwr-w">${off ? 'OFF' : fmt(draw) + 'p'}</div>` + cspvTxt;
    const key = 'cooler:' + cc.slotId;
    return `<div class="pwr-col${off ? ' off' : ''}" data-grp="${key}" title="쿨러 ${cc.name}: 칸 클릭=그 칸까지 배분(아래부터), 같은 칸 재클릭=1핍 감소, 아이콘=개별 ON/OFF">`
      + `<div class="pwr-ico" data-ico="coolers">❄️</div>`
      + useTxt
      + sub
      + `<div class="pips bottom">${blocks}</div>` + `</div>`;
  }).join('');

  $('pwrBlocks').innerHTML = famCols + coolerCols;
  // 하단 사용/가용 핍 합계 막대 (기획안 6-1) — 왼쪽 요약 열의 전력 막대와 별개로 PWR 패널에도 표시
  const tb = $('pwrTotalBar');
  if (tb) {
    const tpct = f.avail > 0 ? Math.min(100, f.power / f.avail * 100) : 0;
    tb.innerHTML = f.avail > 0
      ? `<div style="font-size:11px" class="${f.short > 0 ? 'bad' : tpct > 85 ? 'warn' : 'ok'}">사용 ${fmt(f.power)} / 가용 ${fmt(f.avail)}핍 (${tpct.toFixed(0)}%)${f.short > 0 ? ` — ⚠️ ${fmt(f.short)}핍 부족` : ''}</div><div class="bar"><i style="width:${tpct}%;background:${f.short > 0 ? 'var(--bad)' : tpct > 85 ? 'var(--warn)' : 'var(--ok)'}"></i></div>`
      : '';
  }
  document.querySelectorAll('.pwr-col').forEach(el => {
    el.addEventListener('click', e => {
      const grp = el.dataset.grp;
      let k = NaN;
      const pip = e.target.closest('.pip');
      if (pip) k = parseInt(pip.dataset.pip, 10);
      else if (e.target.closest('.pips')) {
        // 터치 게이트 확장: 칸 사이 빈틈 클릭 → 클릭 높이로 가장 가까운 칸 추정.
        const cells = [...el.querySelectorAll('.pip')];
        if (cells.length) {
          const r = el.querySelector('.pips').getBoundingClientRect();
          const frac = 1 - (e.clientY - r.top) / Math.max(1, r.height); // 아래=1
          k = Math.max(1, Math.min(cells.length, Math.ceil(frac * cells.length)));
        }
      }
      if (grp.startsWith('cooler:')) { // 쿨러는 슬롯 단위 컬럼
        const slotId = grp.slice(7);
        if (e.target.closest('.pwr-ico')) pwr.coolerOff[slotId] = !pwr.coolerOff[slotId];
        else if (!isNaN(k)) setCoolerUnits(slotId, k);
        else return; // 핍·아이콘 밖 클릭은 무시
        updateStats();
        return;
      }
      if (e.target.closest('.capline') && grp === 'weapon') { // 무기 캐패시터 줄: 풀 핍 조절
        const pool = fitStats().pool;
        if (!pool || pool.size == null || pool.size === -1) return;
        // 줄 클릭 위치 → 풀 핍 추정 (줄 너비 비례)
        let pk = NaN;
        const r = e.target.closest('.capline').getBoundingClientRect();
        const frac = r.width > 0 ? 1 - (e.clientX - r.left) / r.width : 1;
        pk = Math.max(1, Math.min(pool.size, Math.round(frac * pool.size)));
        if (!isNaN(pk)) {
          const cur = Math.round(pool.selected);
          pwr.poolSel = (cur === pk) ? Math.max(0, pk - 1) : pk;
          pwr.segOff.weapon = 0;
        }
        updateStats();
        return;
      }
      if (e.target.closest('.pwr-ico')) {
        pwr.grpOff[grp] = !pwr.grpOff[grp]; // 아이콘 = 그룹 전체 토글 (Erkul powerToggle)
      } else if (!isNaN(k)) {
        setGroupUnits(grp, k); // 칸 클릭 = 그 칸까지 직접 배분
      } else {
        return;
      }
      updateStats();
    });
  });
}

function setGroupUnits(grp, k) {
  // 칸 클릭: 계통에 k핍을 배분한다 (아래에서 k번째 칸).
  // 같은 수를 다시 누르면 1핍 줄여 토글처럼 느껴지게 한다 (인게임 감각).
  // 꺼져 있던 계통을 칸 클릭으로 되살릴 때는 '같은 값 감소' 규칙을 적용하지 않는다
  // (OFF 상태에서는 units 가 총량으로 보이므로 클릭이 곧 0핍이 되어버림).
  const wasOff = !!pwr.grpOff[grp];
  pwr.grpOff[grp] = false;
  const pg = fitStats().perGroup[grp];
  const maxU = pg.maxUnits;
  if (!maxU) return;
  let next = Math.max(0, Math.min(maxU, k));
  if (!wasOff && pg.units === next) next = Math.max(0, next - 1);
  if (grp === 'weapon') pwr.poolSel = null;
  pwr.segOff[grp] = maxU - next; // segOff = 꺼진 핍 수 (그룹 총량 기준)
}

function setCoolerUnits(slotId, k) {
  // 쿨러 슬롯도 같은 규칙: k핍 배분, 같은 수 재클릭 시 1핍 감소.
  const wasOff = !!pwr.coolerOff[slotId];
  pwr.coolerOff[slotId] = false;
  const cc = (fitStats().perCooler || []).find(x => x.slotId === slotId);
  if (!cc) return;
  let next = Math.max(0, Math.min(cc.maxUnits, k));
  if (!wasOff && cc.units === next) next = Math.max(0, next - 1);
  pwr.coolerSegs[slotId] = next;
}

function renderShieldTank(f) {
  // 실드 지연 기반 실효 탱킹.
  //  실효HP(원시 피해 기준) = Σ실드HP ÷ 흡수율
  //  지속 흡수 DPS          = Σ재생/s ÷ 흡수율
  //  흡수율은 XML 의 Physical/Energy/Distortion Min·Max 평균.
  //  재생 지연(damagedDelay) 동안은 재생이 멈추므로 지속값은 상한이다.
  const el = $('shieldTank');
  if (!el) return;
  if (!f.hp) { el.innerHTML = '<div style="font-size:12px;color:var(--dim)">실드를 장착하세요</div>'; return; }
  const rows = [];
  for (const t of ['Physical', 'Energy', 'Distortion']) {
    const a = f.shieldAbs[t];
    if (!a || !a.n) continue;
    const avg = a.sum / a.n;
    const effHP = avg > 0 ? f.hp / avg : f.hp;
    const sustain = avg > 0 ? f.regen / avg : f.regen;
    const bypass = (1 - avg) * 100;
    const rng = a.min !== a.max ? ` <span style="color:var(--dim)">(${(a.min*100).toFixed(0)}~${(a.max*100).toFixed(0)}%)</span>` : '';
    rows.push(`<div class="stat"><div class="v">${fmt(effHP)}<span class="dlt" data-delta="shp_${t}"></span></div>`
      + `<div class="k">${t} 실효HP · 흡수 ${(avg*100).toFixed(0)}%<span class="dlt" data-delta="sha_${t}"></span>${rng} · 관통 ${bypass.toFixed(0)}%</div>`
      + `<div class="k" style="margin-top:2px">지속 흡수 ${fmt(sustain)} DPS<span class="dlt" data-delta="shs_${t}"></span></div></div>`);
  }
  el.innerHTML = rows.join('')
    + `<div style="font-size:11px;color:var(--dim);margin-top:6px;grid-column:1/-1">`
    + `재생 지연: 피격 후 <b>${fmt(f.damagedDelay)}s</b> 정지 · 다운 후 <b>${fmt(f.downedDelay)}s</b>`
    + ` — 지연 동안 재생이 완전히 멈추므로 연속 버스트에 취약.<br>`
    + `실효HP = Σ실드HP ÷ 흡수율 (그 피해로 실드가 깨질 때까지의 <i>원시</i> 피해량). 관통분은 선체로 직행.</div>`;
}

function qdLine(f) {
  // 양자 항행 (Erkul kn/cr 대응 2026-11-01): 장착 QD 스펙 + 함선 QuantumTravel.
  // 10Gm 이동시간(t10gm 우선, 없으면 driveSpeed 추정) + PO→ArcCorp 왕복 기준.
  const qd = f.qd || null;
  const ship = (DB.ships || []).find(x => (x.slug === curShip || x.class === curShip)) || {};
  const qt = ship.qt || null;
  if (!qd && !qt) return { v: '—', k: '양자항행 (QD 미장착)' };
  const spd = qd ? (qd.driveSpeed || qd.speed || 0) : 0;
  // 10Gm(=1e10m) 이동시간: 게임값 우선
  let t10 = qd && qd.t10gm != null ? qd.t10gm : (spd > 0 ? 1e10 / spd : null);
  const fuelReq = qd && qd.fuelReq != null ? qd.fuelReq : null; // SCU/Gm
  const spool = qd && qd.spool != null ? qd.spool : (qd && qd.cdSpool != null ? qd.cdSpool : null);
  const v = t10 != null ? `${Math.round(t10)}s/10Gm` : '—';
  const parts = [];
  if (spool != null) parts.push(`스풀 ${spool}s`);
  if (fuelReq != null) parts.push(`${fuelReq} SCU/Gm`);
  if (qt && qt.PortOlisarToArcCorpTime) parts.push(`PO→Arc ${qt.PortOlisarToArcCorpTime}s`);
  return { v, k: parts.length ? '양자항행 · ' + parts.join(' · ') : '양자항행' };
}

function renderMissiles(f) {
  // 미사일 합산 (Erkul fn() 대응 2026-11-01): 랙 capacity × 동사이즈 대표 미사일 추정치.
  // seeker/lockTime/speed/rangeMax는 대표 미사일(최고 damage) 기준.
  const el = $('mslPanel');
  if (!el) return;
  if (!f.mslCount) { el.innerHTML = '<div style="font-size:12px;color:var(--dim)">미사일 랙 없음</div>'; return; }
  const r = f.mslRep || {};
  const by = Object.entries(f.mslBy || {}).map(([k, v]) => `${k} ${fmt(v)}`).join(' · ');
  el.innerHTML = `<div class="stat"><div class="v">${fmt(f.mslDmg)}<span class="dlt" data-delta="mslDmg"></span></div>`
    + `<div class="k">미사일 총 피해 (추정 · ${f.mslCount}발)</div>`
    + `<div class="k" style="margin-top:2px">${by || '—'}</div></div>`
    + (r && r.name ? `<div style="font-size:11px;color:var(--dim);margin-top:6px;grid-column:1/-1">`
      + `대표: ${r.name} · 락 ${r.lockTime != null ? r.lockTime + 's' : '—'}`
      + ` · 속도 ${r.speed ? fmt(r.speed) + 'm/s' : '—'}`
      + ` · 사거리 ${r.rangeMax ? fmt(r.rangeMax) + 'm' : '—'}</div>` : '');
}

// ---- 변화량 표시 (2026-11-27 기획안 1) ----
// 기준: 피팅을 불러온 순간의 요약값. 불러온 피팅 없이 함선만 고르면 스톡값.
// 오름 ▲ 빨강 / 내림 ▼ 파랑 (좋고 나쁨과 무관하게 방향 고정, 변화 없으면 표시 안 함).
// 양(DPS·핍·HP)은 절대값 차이, %인 값(흡수율·양자 속도 %c)은 %p 차이만 표시.
let deltaBase = null; // {label, m:{key:{v,pct}}}
function metricSnapshot(f) {
  const m = {};
  const put = (k, v, pct) => { if (v != null && isFinite(v)) m[k] = { v, pct: !!pct }; };
  put('dps', f.dps); put('dpsBurst', f.dpsBurst || 0); put('alpha', f.alpha);
  put('power', f.power); put('avail', f.avail); put('cooling', f.cooling);
  put('hp', f.hp); put('regen', f.regen);
  put('qdspeedPct', f.qdspeed ? f.qdspeed / 299792458 * 100 : null, true);
  const qdc = f.qd || null;
  const qspd = qdc ? (qdc.driveSpeed || qdc.speed || 0) : 0;
  put('qdT10', qdc ? (qdc.t10gm != null ? qdc.t10gm : (qspd > 0 ? 1e10 / qspd : null)) : null);
  for (const t of ['Physical', 'Energy', 'Distortion']) {
    const a = f.shieldAbs && f.shieldAbs[t];
    if (a && a.n) {
      const avg = a.sum / a.n;
      put('shp_' + t, avg > 0 ? f.hp / avg : f.hp);
      put('shs_' + t, avg > 0 ? f.regen / avg : f.regen);
      put('sha_' + t, avg * 100, true);
    }
  }
  put('mslDmg', f.mslDmg || 0);
  for (const gid of Object.keys(f.perGroup || {})) put('grp_' + gid, f.perGroup[gid].units);
  for (const cc of (f.perCooler || [])) put('cool_' + cc.slotId, cc.units);
  const ship = (DB.ships || []).find(x => (x.slug === curShip || x.class === curShip)) || {};
  put('emTotal', ship.emTotal); put('irTotal', ship.irTotal);
  return m;
}
function renderDeltas(f) {
  const cur = metricSnapshot(f);
  // 카드 글로우는 대표 수치(카드 첫 칩)의 방향만 따른다 — 한 카드에 오름/내림이 섞일 때 마지막 칩이 덮어쓰지 않게.
  document.querySelectorAll('.stat.d-up, .stat.d-down').forEach(c => c.classList.remove('d-up', 'd-down'));
  document.querySelectorAll('[data-delta]').forEach(el => {
    const c = cur[el.dataset.delta];
    const b = deltaBase && deltaBase.m[el.dataset.delta];
    let html = '', dir = '';
    if (c && b) {
      const diff = c.v - b.v;
      if (Math.abs(diff) >= 0.05) {
        const up = diff > 0; dir = up ? 'up' : 'down';
        const num = c.pct ? Math.abs(diff).toFixed(1) + '%p' : fmt(Math.abs(diff));
        html = ` ${up ? '▲' : '▼'} ${up ? '+' : '−'}${num}`;
      }
    }
    el.textContent = html;
    el.classList.remove('up', 'down');
    if (dir) el.classList.add(dir);
    const card = el.closest('.stat');
    if (card && dir && !card.classList.contains('d-up') && !card.classList.contains('d-down')) card.classList.add(dir === 'up' ? 'd-up' : 'd-down');
  });
  const lbl = $('deltaBaseName');
  if (lbl) lbl.textContent = deltaBase ? deltaBase.label : '—';
}
function deltaSetBaseline(label) {
  if (!DB || !curShip) { deltaBase = null; return; }
  const f = fitStats();
  deltaBase = { label, m: metricSnapshot(f) };
  renderDeltas(f);
}
window.deltaSetBaseline = deltaSetBaseline;

function updateStats() {
  const f = fitStats();
  renderPwrBlocks();
  renderShieldTank(f);
  renderMissiles(f);
  renderSig();
  renderStockCheck(f);
  const typeLine = ['Energy', 'Physical', 'Distortion'].filter(t => f.typeDps[t] > 0)
    .map(t => `${t.slice(0, 4)} ${fmt(f.typeDps[t])}`).join(' · ') || '—';
  // 가용 = 발전핍(스로틀 없음). 부족분 있으면 경고.
  const pct = f.avail > 0 ? Math.min(100, f.power / f.avail * 100) : 0;
  const pcls = f.short > 0 ? 'bad' : pct > 85 ? 'warn' : 'ok';
  // Legacy thermal-energy draw and current coolant units are not comparable.
  $('stats').innerHTML = `
    <div class="stat"><div class="v">${fmt(f.dps)}<span class="dlt" data-delta="dps"></span></div><div class="k">${f.hasSustain ? '지속 DPS (주기 모델) · 버스트 ' + fmt(f.dpsBurst || 0) : '총 DPS'}<span class="dlt" data-delta="dpsBurst"></span> · α ${fmt(f.alpha)}<span class="dlt" data-delta="alpha"></span> (${f.guns.length}문)</div><div class="k" style="margin-top:2px">${typeLine}</div>${FY.some(h => h.category === 'special_weapon') ? '<div class="k" style="color:var(--warn)">특수 빔 제외 · 무장 슬롯의 안내 확인</div>' : ''}</div>
    <div class="stat"><div class="v">${fmt(f.power)}<span class="dlt" data-delta="power"></span> / ${fmt(f.avail)}<span class="dlt" data-delta="avail"></span></div><div class="k">전력 소모 / 가용 핍 (발전 ${fmt(f.output)}핍)</div></div>
    <div class="stat"><div class="v">${fmt(f.cooling)}<span class="dlt" data-delta="cooling"></span></div><div class="k">냉각 자원 출력 (과열 판정 아님)</div></div>
    <div class="stat"><div class="v">${fmt(f.hp)}<span class="dlt" data-delta="hp"></span></div><div class="k">실드 HP 합계</div></div>
    <div class="stat"><div class="v">${fmt(f.regen)}/s<span class="dlt" data-delta="regen"></span></div><div class="k">실드 재생/s</div></div>
    <div class="stat"><div class="v">${f.qdspeed ? (f.qdspeed / 299792458 * 100).toFixed(1) + '% c' : '—'}<span class="dlt" data-delta="qdspeedPct"></span></div><div class="k">양자항행 속도</div></div>
    <div class="stat"><div class="v">${qdLine(f).v}<span class="dlt" data-delta="qdT10"></span></div><div class="k">${qdLine(f).k}</div></div>`;
  $('powerBar').innerHTML = (f.avail > 0
    ? `<div style="font-size:12px" class="${pcls}">전력 사용률 ${pct.toFixed(0)}%${f.short > 0 ? ` ⚠️ ${fmt(f.short)}핍 부족 — 핍 블럭을 끄세요` : ''}</div><div class="bar"><i style="width:${Math.min(100, pct)}%;background:${f.short > 0 ? 'var(--bad)' : pct > 85 ? 'var(--warn)' : 'var(--ok)'}"></i></div>`
    : '<div style="font-size:12px;color:var(--dim)">파워플랜트를 장착하세요</div>')
    + '<div style="font-size:12px;color:var(--dim);margin-top:6px">열 부하율 미검증: 구 열 데이터와 현 냉각 자원은 단위가 달라 비교하지 않습니다.</div>';
  // 모바일 고정 요약 3종 (기획안 6): 지속 DPS·실드 HP 크게 + 전력 핍 막대. 전력 탭 변경을 바로 반영(6-1).
  const mst = $('mstats');
  if (mst) mst.innerHTML = `
    <div class="ms"><div class="k">지속 DPS</div><div class="v">${fmt(f.dps)}<span class="dlt" data-delta="dps"></span></div></div>
    <div class="ms"><div class="k">실드 HP</div><div class="v">${fmt(f.hp)}<span class="dlt" data-delta="hp"></span></div></div>
    <div class="ms"><div class="k">전력 핍</div><div class="v">${fmt(f.power)}<span class="dlt" data-delta="power"></span> / ${fmt(f.avail)}</div><div class="bar" style="margin-top:3px"><i style="width:${Math.min(100, pct)}%;background:${f.short > 0 ? 'var(--bad)' : pct > 85 ? 'var(--warn)' : 'var(--ok)'}"></i></div></div>`;
  renderDeltas(f);

}

function renderSig() {
  // P2: 시그니처(EM/IR) + 기동 — 함선 스톡값 표시. 장착 변경과 무관한 hull 고정값.
  const el = $('sigPanel');
  if (!el) return;
  const ship = (DB.ships || []).find(x => (x.slug === curShip || x.class === curShip)) || {};
  if (!ship.class) { el.innerHTML = '<div style="font-size:12px;color:var(--dim)">함선을 선택하세요</div>'; return; }
  const rows = [];
  if (ship.emTotal != null)
    rows.push(`<div class="stat"><div class="v">${fmt(ship.emTotal)}<span class="dlt" data-delta="emTotal"></span></div><div class="k">EM 총합 (스톡 · QD시 ${fmt(ship.emQuantum)})</div></div>`);
  if (ship.irTotal != null)
    rows.push(`<div class="stat"><div class="v">${fmt(ship.irTotal)}<span class="dlt" data-delta="irTotal"></span></div><div class="k">IR 총합 (스톡)</div></div>`);
  if (ship.emGroups) {
    const top = Object.entries(ship.emGroups).sort((a, b) => b[1] - a[1]).slice(0, 3)
      .map(([k, v]) => `${k} ${fmt(v)}`).join(' · ');
    rows.push(`<div class="stat"><div class="v" style="font-size:13px">${top}</div><div class="k">EM 기여 상위 (스톡)</div></div>`);
  }
  const spd = [];
  if (ship.ifcs) {
    if (ship.ifcs.ScmSpeed != null) spd.push(`SCM ${ship.ifcs.ScmSpeed}`);
    if (ship.ifcs.MaxSpeed != null) spd.push(`MAX ${ship.ifcs.MaxSpeed}`);
    if (ship.ifcs.BoostSpeedForward != null) spd.push(`BST ${ship.ifcs.BoostSpeedForward}`);
  }
  if (spd.length) rows.push(`<div class="stat"><div class="v" style="font-size:13px">${spd.join(' · ')}</div><div class="k">속도 m/s (스톡)</div></div>`);
  if (ship.agility)
    rows.push(`<div class="stat"><div class="v" style="font-size:13px">P ${ship.agility.Pitch}° Y ${ship.agility.Yaw}° R ${ship.agility.Roll}°</div><div class="k">회전 °/s (스톡)</div></div>`);
  if (ship.accel && ship.accel.Main != null)
    rows.push(`<div class="stat"><div class="v" style="font-size:13px">${fmt(ship.accel.Main)} / ${fmt(ship.accel.Maneuver)}</div><div class="k">가속 Main/Man m/s² (스톡)</div></div>`);
  el.innerHTML = rows.join('') || '<div style="font-size:12px;color:var(--dim)">스톡 데이터 없음</div>';
}

function renderStockCheck(f) {
  // External extractor aggregates are references, not measured in-game truth.
  // Its sustained sum has no shared-pool limit, so the conditions differ.
  let el = $('stockCheck');
  if (!el) {
    const host = $('sigPanel');
    if (!host || !host.parentNode) return;
    el = document.createElement('div');
    el.className = 'stats'; el.id = 'stockCheck';
    const h = document.createElement('div');
    h.className = 'sec-h'; h.textContent = '🎯 덤프 기준값 대조 (인게임 실측 아님)';
    host.parentNode.insertBefore(h, host.nextSibling);
    host.parentNode.insertBefore(el, h.nextSibling);
  }
  const ship = (DB.ships || []).find(x => (x.slug === curShip || x.class === curShip)) || {};
  const changed = Object.keys(build).length > 0 || Object.values(pwr.grpOff).some(Boolean) || Object.values(pwr.segOff).some(Boolean) || Object.values(pwr.coolerOff).some(Boolean) || Object.keys(pwr.coolerSegs).length > 0 || pwr.poolSel != null;
  if (ship.stockDps == null) { el.innerHTML = '<div style="font-size:12px;color:var(--dim)">스톡 DPS 데이터 없음</div>'; return; }
  if (changed) { el.innerHTML = '<div style="font-size:12px;color:var(--dim)">부품 또는 전력 배분 변경됨 · 초기화 후 순정값 대조 가능</div>'; return; }
  const rows = [];
  // 파일럿/터렛 분리 합산 (P4): 정답지가 둘로 나뉘어 있으므로 각각 대조.
  const pb = f.pilotBurst || 0, tb = f.turretBurst || 0;
  if (ship.stockDps != null) {
    const gd = ship.stockDps > 0 ? Math.abs(pb - ship.stockDps) / ship.stockDps * 100 : 0;
    const bdCls = gd < 5 ? 'var(--ok)' : 'var(--warn)';
    rows.push(`<div class="stat"><div class="v">${fmt(pb)} <span style="font-size:11px;color:var(--dim)">/ ${fmt(ship.stockDps)}</span></div><div class="k">파일럿 버스트/스톡 <span style="color:${bdCls}">gap ${gd.toFixed(1)}%</span></div></div>`);
  }
  if (ship.turretDps != null) {
    const gd = ship.turretDps > 0 ? Math.abs(tb - ship.turretDps) / ship.turretDps * 100 : 0;
    const bdCls = gd < 5 ? 'var(--ok)' : 'var(--warn)';
    rows.push(`<div class="stat"><div class="v">${fmt(tb)} <span style="font-size:11px;color:var(--dim)">/ ${fmt(ship.turretDps)}</span></div><div class="k">터렛 버스트/스톡 <span style="color:${bdCls}">gap ${gd.toFixed(1)}%</span></div></div>`);
  }
  if (!rows.length)
    rows.push(`<div class="stat"><div class="v">${fmt(f.dpsBurst)}</div><div class="k">총 버스트 (덤프 기준 없음)</div></div>`);
  const ps = f.pilotDps || 0, ts = f.turretDps || 0;
  if (ship.stockSus != null) {
    const gs = ship.stockSus > 0 ? Math.abs(ps - ship.stockSus) / ship.stockSus * 100 : 0;
    rows.push(`<div class="stat"><div class="v">${fmt(ps)} <span style="font-size:11px;color:var(--dim)">/ ${fmt(ship.stockSus)}</span></div><div class="k">파일럿 지속/풀 제한 없는 덤프 합계 <span style="color:var(--warn)">gap ${gs.toFixed(1)}% (동일 조건 아님)</span></div></div>`);
  }
  if (ship.turretSus != null) {
    const gs = ship.turretSus > 0 ? Math.abs(ts - ship.turretSus) / ship.turretSus * 100 : 0;
    rows.push(`<div class="stat"><div class="v">${fmt(ts)} <span style="font-size:11px;color:var(--dim)">/ ${fmt(ship.turretSus)}</span></div><div class="k">터렛 지속/풀 제한 없는 덤프 합계 <span style="color:var(--warn)">gap ${gs.toFixed(1)}% (동일 조건 아님)</span></div></div>`);
  }
  const pa = f.pilotAlpha || 0;
  if (ship.stockAlpha != null)
    rows.push(`<div class="stat"><div class="v">${fmt(pa)} <span style="font-size:11px;color:var(--dim)">/ ${fmt(ship.stockAlpha)}</span></div><div class="k">파일럿 알파/스톡</div></div>`);
  if (ship.turretAlpha != null)
    rows.push(`<div class="stat"><div class="v">${fmt(f.turretAlpha || 0)} <span style="font-size:11px;color:var(--dim)">/ ${fmt(ship.turretAlpha)}</span></div><div class="k">터렛 알파/스톡</div></div>`);
  rows.unshift('<div style="grid-column:1/-1;color:var(--warn);font-size:12px">검증 범위 주의: 일부 함선의 예비 실드 HP·재생과 파일럿/터렛 분류는 원본 집계와 다릅니다. <a href="validation.html" target="_blank" rel="noopener" style="color:inherit;text-decoration:underline">함선별 차이와 특수 빔 검증 보고서</a> (인게임 실측 아님)</div>');
  el.innerHTML = rows.join('');
}

function saveBuild() {
  const ship = curShip;
  const data = { ship, build, pwr: { segOff: pwr.segOff, grpOff: pwr.grpOff, coolerSegs: pwr.coolerSegs, coolerOff: pwr.coolerOff, poolSel: pwr.poolSel }, savedAt: new Date().toISOString() };
  localStorage.setItem('scfit:' + ship, JSON.stringify(data));
  $('saveStatus').textContent = `저장됨 — ${ship} (${Object.keys(build).filter(k => build[k]).length}개 슬롯)`;
}
function loadBuild() {
  const ship = curShip;
  const raw = localStorage.getItem('scfit:' + ship);
  if (!raw) { $('saveStatus').textContent = '저장된 빌드 없음'; return; }
  const saved = JSON.parse(raw);
  build = saved.build || {};
  renderSlots(); // 카드 확정 후 하위 무기 슬롯 재생성 (reapply에서 값 일괄 반영)
  if (saved.pwr) {
    // 구버전 저장본의 throttle/triW/S/E 키는 무시된다 (해당 UI 제거됨).
    Object.assign(pwr, saved.pwr);
    pwr.segOff = pwr.segOff || {}; pwr.grpOff = pwr.grpOff || {};
    pwr.coolerSegs = pwr.coolerSegs || {}; pwr.coolerOff = pwr.coolerOff || {};
  }
  renderSlots();
  updateStats();
  deltaSetBaseline('불러온 피팅');
  $('saveStatus').textContent = '불러옴 — ' + ship;
}
function resetBuild() {
  build = {};
  pwr = { segOff: {}, grpOff: {}, coolerSegs: {}, coolerOff: {}, poolSel: null };
  renderSlots(); updateStats();
}

init();
