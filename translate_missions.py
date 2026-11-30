#!/usr/bin/env python3
"""미션 설명 한글 번역 생성 — public/missions.json 의 desc 를 모아 public/missions_ko.json 생성.

- 기계번역(참고용). 원문이 정본이라는 전제로 UI 에 병기한다.
- [토큰], <EM4> 태그, 고유명사(용어집)는 번역 전 플레이스홀더로 보호 후 복원/치환.
- 이미 번역된 항목은 missions_ko.json 에 남겨 재실행 시 이어서 진행.

사용법: python3 translate_missions.py
"""
import json, re, os, sys, time, hashlib, urllib.request, urllib.parse, threading
from concurrent.futures import ThreadPoolExecutor

BASE = os.path.dirname(os.path.abspath(__file__))
IN = os.path.join(BASE, 'public', 'missions.json')
OUT = os.path.join(BASE, 'public', 'missions_ko.json')

# 고유명사 용어집 (긴 것부터 치환). 번역기가 제멋대로 음차하는 것을 막기 위해 보호 후 한글로 복원.
GLOSSARY = {
    'Covalex Independent Contractors': '코발렉스 독립 계약자',
    'Covalex Shipping': '코발렉스 시핑',
    'Covalex': '코발렉스',
    'Foxwell Enforcement': '폭스웰 인포스먼트',
    'Shubin Interstellar': '슈빈 인터스텔라',
    'Hurston Dynamics': '허스턴 다이내믹스',
    'Crusader Security': '크루세이더 시큐리티',
    'Crusader Industries': '크루세이더 인더스트리즈',
    'BlacJac Security': '블랙잭 시큐리티',
    'Eckhart Security': '에크하트 시큐리티',
    'MT Protection Services': 'MT 프로텍션 서비스',
    'InterSec Defense Solutions': '인터섹 디펜스 솔루션즈',
    'NorthRock Service Group': '노스록 서비스 그룹',
    'Bounty Hunters Guild': '바운티 헌터스 길드',
    'Mercenary Guild': '머서너리 길드',
    'Nine Tails': '나인 테일즈',
    'Citizens for Prosperity': '시티즌스 포 프로스퍼리티',
    "People's Alliance": '피플스 얼라이언스',
    'United Resource Workers': '유나이티드 리소스 워커스',
    'Red Wind Linehaul': '레드 윈드 라인홀',
    'Adagio Holdings': '아다지오 홀딩스',
    'Headhunters': '헤드헌터스',
    'XenoThreat': '제노스레트',
    'Frontier Fighters': '프론티어 파이터스',
    'Shattered Blade': '섀터드 블레이드',
    'Alliance Aid': '얼라이언스 에이드',
    'Civil Defense Force': '민방위대(CDF)',
    'UEE Advocacy': 'UEE 애드보커시',
    'Advocacy': '애드보커시',
    'Overdrive Initiative': '오버드라이브 이니셔티브',
    'Lima Endicott': '리마 엔디콧',
    'Eugene Walton': '유진 월튼',
    'Chase Hewitt': '체이스 휴잇',
    'Gloria Mesa': '글로리아 메사',
    'Deacon Tobin': '디컨 토빈',
    'Arken Mallor': '아르켄 말로',
    'Tecia Pacheco': '테시아 파체코',
    'Wallace Klim': '월리스 클림',
    'Michael Brannigan': '마이클 브래니건',
    'Eddie Parr': '에디 파',
    'Reeta Battaglia': '리타 바탈리아',
    'Wikelo': '위켈로',
    'Vaughn': '본',
    'Ruto': '루토',
    'Stanton': '스탠턴',
    'Pyro': '파이로',
    'Nyx': '닉스',
    'Hurston': '허스턴',
    'Crusader': '크루세이더',
    'ArcCorp': '아크코프',
    'microTech': '마이크로테크',
    'Levski': '레프스키',
    'Delamar': '델라마',
    'Everus Harbor': '에버러스 하버',
    'Port Olisar': '포트 올리사르',
    'GrimHEX': '그림헥스',
    'New Babbage': '뉴 바비지',
    'Lorville': '로빌',
    'Area18': '에어리어18',
    'Orison': '오리슨',
    'DROP OFF LOCATIONS (ANY ORDER)': '전달 장소 (순서 무관)',
    'DROP OFF LOCATION': '전달 장소',
    'PICK UP LOCATIONS': '픽업 장소',
    'CONTRACT DETAILS': '계약 세부사항',
    'MISSION SPECS': '임무 사양',
    'ABOUT THE JOB': '업무 내용',
    'BOUNTY CONTRACT': '현상금 계약',
    'KNOWN AFFILIATIONS': '알려진 소속',
    'PREFERRED QUALIFICATIONS': '우대 자격',
    'MINIMUM QUALIFICATIONS': '최소 자격',
    'CONTRACT AUTHORIZED BY': '계약 승인자',
    'FOR IMMEDIATE PROCESSING': '즉시 처리 요망',
    'Additional Notes': '추가 참고사항',
    'Purchase Order': '구매 주문',
}
GLOSS_ITEMS = sorted(GLOSSARY.items(), key=lambda kv: -len(kv[0]))

# 토큰 한글 라벨 ([Location|Address] → [지역] 등). 매핑 없으면 원문 토큰 유지.
TOKEN_KO = {
    'Location': '지역', 'Destination': '목적지', 'TargetName': '대상', 'Contractor': '발주처',
    'ScripAmount': '스크립 수량', 'Hint_Tool': '도구', 'ReputationRank': '평판 등급',
    'CargoGradeToken': '화물 등급', 'CargoRouteToken': '운송 구간', 'MissionMaxSCUSize': '최대 화물 크기',
    'SingleToMultiToken': '운송 경로', 'ship': '함선', 'Target': '대상', 'Item': '아이템',
    'Pickup': '픽업 지점', 'Dropoff': '전달 지점', 'Destination1': '목적지1', 'Giver': '의뢰인',
}
def token_label(tok):
    base = tok[1:-1].split('|')[0]           # [Location|Address] → Location
    base = re.sub(r'\d+$', '', base)          # Item1 → Item, Dropoff2 → Dropoff
    if base in TOKEN_KO:
        num = re.search(r'\d+$', tok[1:-1].split('|')[0])
        return '[' + TOKEN_KO[base] + (num.group(0) if num else '') + ']'
    return tok

PH = lambda i: f' ZXQ{i}QXZ '   # 번역기가 건드리지 않는 플레이스홀더
PH_RE = re.compile(r'\s*ZXQ\s*(\d+)\s*QXZ\s*', re.I)
SPLIT = 'ZXQSPLITQXZ'
SPLIT_RE = re.compile(r'\s*ZXQ\s*SPLIT\s*QXZ\s*', re.I)

def protect(text):
    """토큰/고유명사/태그를 플레이스홀더로 치환하고 (보호문자열, 복원목록) 반환."""
    repl = []
    def put(val):
        repl.append(val)
        return PH(len(repl) - 1)
    # <EM4>…</EM4> 태그 자체는 유지하되 내용만 번역되도록 태그만 보호
    text = re.sub(r'</?EM\d>', lambda m: put(m.group(0)), text)
    # [토큰] 보호 → 한글 라벨로 복원 예정
    text = re.sub(r'\[[^\]\[]{1,60}\]', lambda m: put(token_label(m.group(0))), text)
    # 고유명사 보호 → 용어집 한글로 복원 예정
    for en, ko in GLOSS_ITEMS:
        if en in text:
            text = text.replace(en, put(ko))
    return text, repl

NL_RE = re.compile(r'\s*ZXQ\s*NL\s*([12])\s*QXZ\s*', re.I)

def restore(text, repl):
    def sub(m):
        i = int(m.group(1))
        return repl[i] if 0 <= i < len(repl) else m.group(0)
    text = PH_RE.sub(sub, text)
    text = re.sub(r' ?(<EM\d>) ?', r'\1', text)   # 태그 주변 불필요 공백 정리
    text = re.sub(r' ?(</EM\d>) ?', r'\1', text)
    # 일반 용어 후처리
    text = text.replace('선박', '함선')
    text = re.sub(r'자극제', '스팀', text)
    text = re.sub(r'퀀텀\s*드라이브|양자\s*드라이브', '퀀텀 드라이브', text)
    text = re.sub(r'[ \t]+\n', '\n', text)
    return text.strip()

_lock = threading.Lock()
def gtx(text):
    u = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=ko&dt=t&q=' + urllib.parse.quote(text)
    req = urllib.request.Request(u, headers={'User-Agent': 'Mozilla/5.0'})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                d = json.load(r)
            return ''.join(seg[0] for seg in d[0])
        except urllib.error.HTTPError as e:
            if e.code == 429:
                time.sleep(10 * (attempt + 1))   # 레이트리밋: 길게 대기
            else:
                time.sleep(1.5 * (attempt + 1))
        except Exception:
            time.sleep(1.5 * (attempt + 1))
    return None

def h(s):
    return hashlib.sha1(s.encode('utf-8')).hexdigest()[:16]

def main():
    data = json.load(open(IN, encoding='utf-8'))
    uniq = sorted({m['desc'] for m in data['items'] if m.get('desc')})
    done = {}
    if os.path.isfile(OUT):
        try: done = json.load(open(OUT, encoding='utf-8')).get('ko', {})
        except Exception: done = {}
    todo = [s for s in uniq if h(s) not in done]
    batch = int(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1].isdigit() else 0
    if batch: todo = todo[:batch]
    print(f'전체 고유 설명 {len(uniq)}개, 기번역 {len(uniq)-len(todo)}개, 남음 {len(todo)}개', flush=True)
    # 순차 실행 + 요청 간 대기 (무료 쿼터 보호, 사용자 지시 2026-11-30)
    ok = fail = 0
    for s in todo:
        prot, repl = protect(s)
        ko = gtx(prot)
        if ko is None:
            fail += 1
        else:
            done[h(s)] = restore(ko, repl)
            ok += 1
            if ok % 20 == 0:
                save(done)
                print(f'진행 {ok}/{len(todo)} (실패 {fail})', flush=True)
        time.sleep(1.2)
        if fail >= 5 and ok == 0:
            print('연속 실패 — 레이트리밋 지속으로 조기 중단', flush=True)
            break
    save(done)
    print(f"완료: 성공 {ok}, 실패 {fail}, 미번역 {len([s for s in todo if h(s) not in done])} → {OUT}", flush=True)

def save(done):
    json.dump({'note': '기계번역 참고용. 원문(영문)이 정본.', 'ko': done},
              open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))

if __name__ == '__main__':
    main()
