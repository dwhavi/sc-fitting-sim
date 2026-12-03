#!/usr/bin/env python3
"""기준 db.json(예: origin/main) 과 새 public/db.json 의 차이를 마크다운으로 요약한다.
사용: python3 scripts/diff_summary.py /tmp/db_base.json public/db.json
PR 본문용. 부품 종류별 변경 수, 함선 필드별 변경 수, 파일럿/터렛 분배만 바뀐 경우 표시."""
import json, sys
a = json.load(open(sys.argv[1], encoding='utf-8'))
b = json.load(open(sys.argv[2], encoding='utf-8'))
print('| 항목 | 이전 | 이후 | 변경 | 추가 | 삭제 |\n|---|---|---|---|---|---|')
for k, v in a.items():
    if not isinstance(v, list):
        continue
    key = lambda x: x.get('class') or x.get('className') or x.get('id')
    ak = {key(x): x for x in v}
    bk = {key(x): x for x in b.get(k, [])}
    print(f'| {k} | {len(ak)} | {len(bk)} | {sum(1 for c in ak if c in bk and ak[c] != bk[c])} | {len(set(bk) - set(ak))} | {len(set(ak) - set(bk))} |')
ak = {x['class']: x for x in a['ships']}
bk = {x['class']: x for x in b['ships']}
fields = {}
split_only = []
for c in ak:
    if c not in bk or ak[c] == bk[c]:
        continue
    for f in set(ak[c]) | set(bk[c]):
        if ak[c].get(f) != bk[c].get(f):
            fields.setdefault(f, []).append(c)
    tot = lambda s, p, t: (s.get(p) or 0) + (s.get(t) or 0)
    same_sum = all(abs(tot(ak[c], p, t) - tot(bk[c], p, t)) < 0.05
                   for p, t in (('stockDps', 'turretDps'), ('stockSus', 'turretSus'), ('stockAlpha', 'turretAlpha')))
    if same_sum:
        split_only.append(c)
print()
if fields:
    print('함선 필드별 변경 함선 수: ' + ', '.join(f'{f} {len(v)}' for f, v in sorted(fields.items())))
else:
    print('함선 값 변경 없음.')
if split_only:
    print(f'\n⚠ 파일럿/터렛 합계는 같고 분배만 바뀐 함선 {len(split_only)}척 (소스 재추출 가능성): ' + ', '.join(split_only[:20]))
