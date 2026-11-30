#!/usr/bin/env python3
"""Translate distinct mission titles in paced batches; English source remains canonical."""
import json, os, sys, time
from translate_missions import IN, protect, gtx, restore, GLOSSARY

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'public', 'missions_titles_ko.json')
BATCH_SIZE = 27

def main():
    data = json.load(open(IN, encoding='utf-8'))
    titles = sorted({t for m in data['items'] for t in ([m.get('t')] + (m.get('tv') or [])) if t})
    try:
        out = json.load(open(OUT, encoding='utf-8'))
        done = out.get('ko', {})
    except (OSError, ValueError):
        done = {}
    todo = [t for t in titles if t not in done]
    cap = min(BATCH_SIZE, int(sys.argv[1])) if len(sys.argv) > 1 and sys.argv[1].isdigit() else BATCH_SIZE
    todo = todo[:cap]
    print(f'{len(titles)} unique real title strings; {len(done)} translated; this batch {len(todo)}')
    ok = fail = 0
    for text in todo:
        prot, repl = protect(text)
        ko = gtx(prot)
        if ko is None:
            fail += 1
        else:
            done[text] = restore(ko, repl)
            ok += 1
        if (ok + fail) % 10 == 0:
            with open(OUT, 'w', encoding='utf-8') as f:
                json.dump({'note': '기계번역 참고용. 영어 원문이 정본.', 'ko': done}, f, ensure_ascii=False, separators=(',', ':'))
            print(f'progress {ok + fail}/{len(todo)}, success {ok}, fail {fail}', flush=True)
        time.sleep(1.2)
    with open(OUT, 'w', encoding='utf-8') as f:
        json.dump({'note': '기계번역 참고용. 영어 원문이 정본.', 'ko': done}, f, ensure_ascii=False, separators=(',', ':'))
    print(f'batch done: success {ok}, fail {fail}, remaining {len(titles) - len(done)}')

if __name__ == '__main__':
    main()
