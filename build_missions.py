#!/usr/bin/env python3
"""미션도감 데이터 생성 — StarCitizenWiki/scunpacked-data 의 contracts/* 를 묶어 public/missions.json 생성.

원본은 게임 파일 추출(데이터마이닝) 데이터. 검증되지 않은 값은 만들지 않고,
소스에 없는 필드는 출력에서 생략한다(UI에서 '데이터 없음' 표시).

사용법:
    python3 build_missions.py [scunpacked-data 경로]
경로가 없으면 /downloads/scunpacked 또는 ./scunpacked-data 를 찾는다.
"""
import json, glob, os, re, sys, collections, subprocess, hashlib

def find_scunpacked():
    for p in sys.argv[1:] or []:
        if os.path.isdir(os.path.join(p, 'contracts')): return p
    for p in ('/downloads/scunpacked', 'scunpacked-data', '../scunpacked-data'):
        if os.path.isdir(os.path.join(p, 'contracts')): return p
    # 없으면 contracts/starmap.json 만 sparse clone
    tgt = 'scunpacked-data'
    print('scunpacked-data clone 중 (contracts + starmap)...')
    subprocess.run(['git', 'clone', '--filter=blob:none', '--no-checkout', '--depth', '1',
                    'https://github.com/StarCitizenWiki/scunpacked-data.git', tgt], check=True)
    subprocess.run(['git', '-C', tgt, 'sparse-checkout', 'init', '--cone'], check=True)
    subprocess.run(['git', '-C', tgt, 'sparse-checkout', 'set', 'contracts'], check=True)
    subprocess.run(['git', '-C', tgt, 'sparse-checkout', 'set', 'contracts', 'starmap.json'], check=True)
    subprocess.run(['git', '-C', tgt, 'checkout', 'master'], check=True)
    return tgt

SYSTEMS = ('Stanton', 'Pyro', 'Nyx')

def load_starmap_systems(root):
    """starmap.json 의 부모 체인으로 각 위치 UUID/이름이 어느 항성계 소속인지 계산.

    반환: (byuuid, byname) — UUID→항성계, 위치 이름→{항성계,...} (동명이소 가능)
    starmap.json 이 없으면 ({}, {}) — 항성계 정보 없이 빌드.
    """
    path = os.path.join(root, 'starmap.json')
    if not os.path.isfile(path):
        print('주의: starmap.json 없음 — 항성계 구분 생략')
        return {}, {}
    sm = json.load(open(path, encoding='utf-8'))
    byid = {e['UUID']: e for e in sm}
    def root_name(uuid):
        e = byid.get(uuid); seen = set()
        while e and e.get('ParentUUID') and e['ParentUUID'] in byid and e['UUID'] not in seen:
            seen.add(e['UUID']); e = byid[e['ParentUUID']]
        return re.sub(r' System$', '', (e.get('Name') or '') if e else '')
    byuuid = {u: root_name(u) for u in byid}
    byname = collections.defaultdict(set)
    for e in sm:
        rn = byuuid[e['UUID']]
        if rn in SYSTEMS and e.get('Name'):
            byname[e['Name']].add(rn)
    return byuuid, byname

def mission_systems(d, byuuid, byname):
    """계약 하나가 속한 항성계 집합. 수락 지역(코드→해석 위치), 필수 지역, 위치 풀을 모두 사용."""
    out = set()
    def add_rl(rl):
        u = rl.get('UUID')
        if u and byuuid.get(u) in SYSTEMS:
            out.add(byuuid[u])
        elif rl.get('Name') in byname:
            out.update(byname[rl['Name']])
    for al in d.get('AvailabilityLocations') or []:
        for rl in al.get('ResolvedLocations') or []:
            add_rl(rl)
        nm = al.get('Name')
        if nm and not out and nm in byname:
            out.update(byname[nm])
    for rl in d.get('RequiredLocations') or []:
        if isinstance(rl, dict):
            add_rl(rl)
    for pool in (d.get('LocationPools') or {}).values():
        for rl in (pool or {}).get('ResolvedLocations') or []:
            add_rl(rl)
    return out

def clean_desc(s):
    """설명 문자열 정리. <EM4>, [토큰] 표기는 그대로 둔다(원문 보존)."""
    if not s: return None
    s = s.replace('\r\n', '\n').replace('\r', '\n')
    s = re.sub(r'\n{3,}', '\n\n', s).strip()
    return s if s and not is_placeholder(s) else None

def pick_desc(d, gtok=None):
    """계약의 대표 설명 후보. [KEY] / ~mission(KEY) 형태면 MissionTokens(또는 전역 토큰)으로 해석."""
    for raw in (d.get('DisplayDescription'), d.get('Description')):
        s = clean_desc(raw)
        if not s: continue
        m = TOKEN_RE.match(s)
        key = m.group(1) if m else (s.strip('[]') if BRACKET_RE.match(s) else None)
        if key is None:
            return s
        vals = (d.get('MissionTokens') or {}).get(key) or (gtok or {}).get(key) or []
        vals = [clean_desc(v) for v in vals]
        vals = [v for v in vals if v]
        if vals: return vals[0]
    return None

TOKEN_RE = re.compile(r'^~mission\((.+)\)$')
BRACKET_RE = re.compile(r'^\[.+\]$')

PLACEHOLDER_RE = re.compile(r'^(<=|<\s*/)|UNINITIALIZED|NOT AVAILABLE|PLACEHOLDER', re.I)

def is_placeholder(s):
    return not s or bool(PLACEHOLDER_RE.search(s.strip()))

def resolve_title(d, gtok=None):
    """표시 제목 후보를 순서대로 시도. (제목, 제목 변형 목록) 또는 (None, [])."""
    dt = (d.get('DisplayTitle') or '').strip()
    if dt and not BRACKET_RE.match(dt) and not is_placeholder(dt):
        return dt, [dt]
    tt = (d.get('Title') or '').strip()
    if tt and not TOKEN_RE.match(tt) and not is_placeholder(tt):
        return tt, [tt]
    toks = d.get('MissionTokens') or {}
    key = None
    m = TOKEN_RE.match(tt)
    if m: key = m.group(1)
    elif dt and BRACKET_RE.match(dt): key = dt.strip('[]')
    if key:
        vals = toks.get(key) or (gtok or {}).get(key) or []
        vals = [v.strip() for v in vals if v and v.strip() and not is_placeholder(v)]
        if vals: return vals[0], vals
    return None, []

def humanize(s):
    s = re.sub(r'^(PU_|FTL_)', '', s or '')
    s = re.sub(r'[_]+', ' ', s).strip()
    return s or None

SYS_TOKENS = {'stanton','pyro','nyx','stanton1','stanton2','stanton3','stanton4','pyro1','pyro2','pyro3','pyro4','pyro5','pyro6'}

def variant_key(d, gtok=None):
    """같은 미션의 지역/난이도 변형을 묶기 위한 키."""
    cat = (d.get('MissionType') or {}).get('Name') or '기타'
    giver = d.get('MissionGiver') or (d.get('Faction') or {}).get('Name') or ''
    title, _ = resolve_title(d, gtok)
    if title:
        tnorm = re.sub(r'\s+', ' ', title.strip().lower())
        return (cat, giver, tnorm)
    dn = (d.get('DebugName') or '').lower()
    parts = [p for p in dn.split('_') if p and p not in SYS_TOKENS]
    return (cat, giver, ' '.join(parts))

CAT_KO = {
    'Mercenary': '용병', 'Bounty Hunter': '현상금 사냥', 'Delivery': '배달', 'Courier': '커리어',
    'Hauling': '운송', 'Hauling - Local': '운송 (로컬)', 'Hauling - Planetary': '운송 (행성 내)',
    'Hauling - Stellar': '운송 (항성계 내)', 'Hauling - Interstellar': '운송 (항성계간)',
    'Investigation': '조사', 'Priority': '우선 임무', 'Salvage': '샐비지', 'Ship Mining': '함선 채광',
    'Ground Vehicle Mining': '지상 차량 채광', 'Hand Mining': '수동 채광', 'Mining': '채광',
    'Refueling': '급유', 'Maintenance': '정비', 'Racing': '레이싱', 'Collection': '수집',
    'Search': '수색', 'Appointment': '약속', 'Service Beacons': '서비스 비컨',
    'Wikelo - Vehicles': '위켈로 (탈것)', 'Wikelo - Other Items': '위켈로 (기타 아이템)',
    'Battaglia': '바탈리아', 'RSI Discovery Event': 'RSI 디스커버리 이벤트',
    'PvP Missions': 'PvP', 'Research': '연구', 'ECN Alert': 'ECN 경보',
    'Job': '기타', 'local': '기타', '?': '기타',
}

def main():
    root = find_scunpacked()
    # 소스 버전: git log 최신 커밋 메시지 (예: 4.10.3-LIVE.13165946)
    try:
        ver = subprocess.run(['git', '-C', root, 'log', '-1', '--format=%s'],
                             capture_output=True, text=True, check=True).stdout.strip()
    except Exception:
        ver = 'unknown'
    files = glob.glob(os.path.join(root, 'contracts', '*.json'))
    byuuid, byname = load_starmap_systems(root)
    # 전역 제목 토큰 사전: 토큰 값이 없는 파일도 다른 파일의 MissionTokens 로 해석
    gtok = collections.defaultdict(collections.Counter)
    for f in files:
        try: d = json.load(open(f))
        except Exception: continue
        for k, vals in (d.get('MissionTokens') or {}).items():
            if isinstance(vals, list):
                for v in vals:
                    if isinstance(v, str) and v.strip() and not is_placeholder(v):
                        gtok[k][v.strip()] += 1
    gtok = {k: [v for v, _ in c.most_common()] for k, c in gtok.items()}
    # 지역 내부 코드(Stanton1, RegionA...) → 데이터 안의 ResolvedLocations 첫 이름으로 매핑
    locname = collections.defaultdict(collections.Counter)
    for f in files:
        try: d = json.load(open(f))
        except Exception: continue
        for al in d.get('AvailabilityLocations') or []:
            nm = al.get('Name')
            rl = (al.get('ResolvedLocations') or [])
            if nm and rl and rl[0].get('Name'):
                locname[nm][rl[0]['Name']] += 1
    locmap = {k: v.most_common(1)[0][0] for k, v in locname.items()}

    groups = {}
    total = released = 0
    for f in files:
        total += 1
        try: d = json.load(open(f))
        except Exception: continue
        if d.get('NotForRelease'): continue
        released += 1
        key = variant_key(d, gtok)
        g = groups.setdefault(key, {
            'titles': collections.Counter(), 'dbg': collections.Counter(), 'cat': key[0], 'givers': collections.Counter(),
            'rmin': None, 'rmax': None, 'calc': 0, 'fixed': 0,
            'rep': {}, 'replost': {},
            'reqmin': collections.Counter(), 'reqmax': collections.Counter(), 'reqfac': collections.Counter(),
            'pre_m': collections.Counter(), 'pre_t': collections.Counter(),
            'bp': {}, 'loc': collections.Counter(),
            'ill': 0, 'share': 0, 'once': 0, 'n': 0,
            'tmin': None, 'tmax': None, 'items': collections.Counter(),
            'sys': set(), 'desc': collections.Counter(),
        })
        g['n'] += 1
        t, variants = resolve_title(d, gtok)
        if t: g['titles'][t] += 1
        for v in variants: g.setdefault('tvars', collections.Counter())[v] += 1
        if d.get('DebugName'): g['dbg'][d['DebugName']] += 1
        gv = d.get('MissionGiver') or (d.get('Faction') or {}).get('Name')
        if gv and not is_placeholder(gv): g['givers'][gv] += 1
        fr = d.get('FixedReward')
        if fr and isinstance(fr.get('Amount'), (int, float)) and fr.get('Amount') > 0:
            g['fixed'] += 1
            g['rmin'] = fr['Amount'] if g['rmin'] is None else min(g['rmin'], fr['Amount'])
            g['rmax'] = fr['Amount'] if g['rmax'] is None else max(g['rmax'], fr['Amount'])
        if d.get('CalculatedReward'): g['calc'] += 1
        for r in d.get('ReputationGained') or []:
            k = (r.get('Faction'), r.get('Scope'))
            if not k[0]: continue
            e = g['rep'].setdefault(k, {'a': set(), 't': set()})
            if isinstance(r.get('Amount'), (int, float)) and r['Amount'] != 0: e['a'].add(r['Amount'])
            if r.get('Tier'): e['t'].add(r['Tier'])
        for r in d.get('ReputationLost') or []:
            fac = r.get('Faction')
            if not fac: continue
            e = g['replost'].setdefault(fac, set())
            if isinstance(r.get('Amount'), (int, float)) and r['Amount'] != 0: e.add(r['Amount'])
        rp = d.get('ReputationPrerequisite') or {}
        ms = rp.get('MinStanding') or d.get('MinStanding')
        mx = rp.get('MaxStanding') or d.get('MaxStanding')
        fac = rp.get('Faction') or (d.get('Faction') or {}).get('Name')
        if ms and ms.get('Name'):
            g['reqmin'][(ms['Name'], ms.get('MinReputation'))] += 1
            if fac: g['reqfac'][fac] += 1
        if mx and mx.get('Name'):
            g['reqmax'][(mx['Name'], mx.get('MinReputation'))] += 1
        for p in d.get('Prerequisites') or []:
            for rm in p.get('RequiredMissions') or []:
                nm = rm.get('Title') or humanize(rm.get('DebugName'))
                if nm: g['pre_m'][nm] += 1
            for tg in p.get('RequiredTags') or []:
                if tg.get('Name'): g['pre_t'][tg['Name']] += 1
        for rm in d.get('RequiredMissions') or []:
            nm = rm.get('Title') or humanize(rm.get('DebugName'))
            if nm: g['pre_m'][nm] += 1
        for bp in d.get('Blueprints') or []:
            ch = bp.get('Chance')
            for it in bp.get('PoolContents') or []:
                nm = it.get('ItemName')
                if not nm: continue
                e = g['bp'].setdefault(nm, set())
                if isinstance(ch, (int, float)): e.add(ch)
        for al in d.get('AvailabilityLocations') or []:
            nm = al.get('Name')
            if nm: g['loc'][locmap.get(nm, nm)] += 1
        for rl in d.get('RequiredLocations') or []:
            nm = rl.get('Name') if isinstance(rl, dict) else None
            if nm: g['loc'][locmap.get(nm, nm)] += 1
        g['sys'] |= mission_systems(d, byuuid, byname)
        dd = pick_desc(d, gtok)
        if dd: g['desc'][dd] += 1
        if d.get('Illegal'): g['ill'] += 1
        if d.get('Shareable'): g['share'] += 1
        if d.get('OnceOnly'): g['once'] += 1
        tt = d.get('TimeToComplete')
        if isinstance(tt, (int, float)) and tt > 0:
            g['tmin'] = tt if g['tmin'] is None else min(g['tmin'], tt)
            g['tmax'] = tt if g['tmax'] is None else max(g['tmax'], tt)

    out = []
    for key, g in sorted(groups.items(), key=lambda kv: (-kv[1]['n'], kv[0])):
        if g['titles']:
            title = g['titles'].most_common(1)[0][0]
        else:
            dn = g['dbg'].most_common(1)[0][0] if g['dbg'] else key[2]
            title = None
            m_title_dbg = dn
        m = {'t': title or '', 'c': CAT_KO.get(g['cat'], g['cat']), 'n': g['n']}
        if not title:
            m['dbg'] = m_title_dbg
        tv = [v for v, _ in (g.get('tvars') or collections.Counter()).most_common()]
        if len(tv) > 1: m['tv'] = tv[:6]
        if g['givers']: m['g'] = [x for x, _ in g['givers'].most_common(4)]
        if g['rmin'] is not None: m['rw'] = [g['rmin'], g['rmax']]
        if g['calc'] and not g['fixed']: m['rwc'] = 1  # 보상 동적 계산만
        elif g['calc'] and g['fixed']: m['rwm'] = 1    # 고정+동적 혼합
        rep = []
        for (fac, scope), e in sorted(g['rep'].items()):
            r = {'f': fac}
            if scope and scope != 'FactionReputation': r['s'] = scope
            if e['a']: r['a'] = sorted(e['a'])
            tiers = sorted(e['t'] - {'Zero', 'Undefined Name'})
            if tiers: r['t'] = tiers
            rep.append(r)
        if rep: m['rep'] = rep
        rl = []
        for fac, amts in sorted(g['replost'].items()):
            amts = sorted(a for a in amts if a is not None)
            if amts: rl.append({'f': fac, 'a': amts})
        if rl: m['replost'] = rl
        if g['reqmin']:
            nm, rp = g['reqmin'].most_common(1)[0][0]
            m['req'] = {}
            if not is_placeholder(nm): m['req']['n'] = nm
            if rp: m['req']['r'] = rp
            if g['reqfac']: m['req']['f'] = g['reqfac'].most_common(1)[0][0]
            if not m['req']: del m['req']
        if g['reqmax']:
            nm, rp = g['reqmax'].most_common(1)[0][0]
            minr = (m.get('req') or {}).get('r') or 0
            # 상한이 하한 이하이거나 Not Eligible/플레이스홀더면 실제 제한 정보가 아님
            if not is_placeholder(nm) and nm != 'Not Eligible' and nm != (m.get('req') or {}).get('n') and (rp or 0) > minr:
                m['reqmax'] = {'n': nm}
                if rp: m['reqmax']['r'] = rp
        pre = [x for x, _ in g['pre_m'].most_common(8)]
        if pre: m['pre'] = pre
        pt = [x for x, _ in g['pre_t'].most_common(8)]
        if pt: m['pret'] = pt
        bp = []
        for nm, chs in sorted(g['bp'].items()):
            chs = sorted(c for c in chs if c is not None)
            e = {'n': nm}
            if chs and chs != [1]: e['ch'] = chs
            bp.append(e)
        if bp: m['bp'] = bp
        loc = [x for x, _ in g['loc'].most_common(12)]
        if loc: m['loc'] = loc
        if g['sys']:
            m['sys'] = [s for s in SYSTEMS if s in g['sys']]
        if g['desc']:
            m['desc'] = g['desc'].most_common(1)[0][0]
            m['desch'] = hashlib.sha1(m['desc'].encode('utf-8')).hexdigest()[:16]
            if len(g['desc']) > 1: m['descv'] = len(g['desc'])
        fl = []
        if g['ill']: fl.append('불법')
        if g['once'] == g['n']: fl.append('1회성')
        elif g['once']: fl.append('일부 1회성')
        if g['share'] == g['n']: fl.append('파티 공유 가능')
        if fl: m['fl'] = fl
        if g['tmin'] is not None: m['tm'] = [round(g['tmin'], 1), round(g['tmax'], 1)]
        out.append(m)

    res = {
        'meta': {
            'source': 'StarCitizenWiki/scunpacked-data (GitHub, 게임 파일 추출 데이터)',
            'sourceUrl': 'https://github.com/StarCitizenWiki/scunpacked-data',
            'gameVersion': ver,
            'contractsTotal': total,
            'contractsReleased': released,
            'missionGroups': len(out),
            'groupsWithSystem': sum(1 for m in out if m.get('sys')),
            'groupsWithDesc': sum(1 for m in out if m.get('desc')),
        },
        'items': out,
    }
    os.makedirs('public', exist_ok=True)
    with open('public/missions.json', 'w', encoding='utf-8') as fp:
        json.dump(res, fp, ensure_ascii=False, separators=(',', ':'))
    print(f"총 {total} 계약 → 출시 {released} → 미션 그룹 {len(out)} → public/missions.json "
          f"({os.path.getsize('public/missions.json')//1024} KB), 게임 버전 {ver}")

if __name__ == '__main__':
    main()
