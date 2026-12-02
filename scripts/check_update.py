#!/usr/bin/env python3
"""LIVE 게임 버전이 public/db.json 의 gameVersion 과 다른지 확인한다.
GitHub Actions 에서 사용: 결과를 $GITHUB_OUTPUT 에 changed=true|false 로 쓴다.
(커밋 SHA 가 아니라 버전 문자열로 비교 → 패치가 아닌 소스 저장소 잡커밋에는 반응하지 않음)
"""
import json, os, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import sync_data

sha, date, version = sync_data.remote_sha()
if not sha or not version or '-LIVE.' not in version:
    raise SystemExit('LIVE 원본 버전 확인 실패. 갱신하지 않습니다.')
with open(os.path.join(ROOT, 'public', 'db.json'), encoding='utf-8') as f:
    cur = json.load(f).get('meta', {}).get('gameVersion')
changed = cur != version
print(f'현재 {cur} / 원본 {version} ({sha[:8]}) -> {"갱신 필요" if changed else "변경 없음"}')
out = os.environ.get('GITHUB_OUTPUT')
if out:
    with open(out, 'a') as f:
        f.write(f'changed={"true" if changed else "false"}\nversion={version}\n')
