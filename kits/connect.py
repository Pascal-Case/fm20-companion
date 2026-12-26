"""Enable the signed-player bridge on a PC with both Chelsea tools already installed."""
import datetime as dt
import hashlib
import json
import msvcrt
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
from contextlib import closing
from PIL import Image  # Verify Pillow in the interpreter used by the existing shortcut.


HERE = Path(__file__).resolve().parent
# Preserve the user's private credential provider, FM reader and installer in place.
REQUIRED = {
    'portraits.py': '622b7c8204aff26a967233d72a7153906ac8637e67a5db5977d844bb53eea25d',
    'installation.py': '4cd1711903d97424a922a37322e840c0ffc03de8ec9c696f5c96cd4c8e71b4bc',
    'roster.py': '643c1aedf40c2e7a5d920d9f8f657163534c7a7c55c0e91cb6481b028c785847',
}
ORIGINAL = '6cbed9f3262785d29c7f227828a7b6f8c11a8d8796345a1125394fe818966708'
SCRIPTS = ('shirt.js','render.cjs','storage.cjs','sync.cjs','fit.cjs')
NOTE = """[첼시 시즌 유니폼 연동]
새 선수는 최초에 무지 유니폼 프로필을 제작합니다. 기존 투명 정면 사진이 규격에 맞으면 재사용합니다.
새 사진은 선수당 최대 두 번 유료 요청합니다. 작업본을 남겨 두면 완료된 단계는 다시 결제하지 않습니다.
시즌별 교체는 로컬에서 처리하며 사진을 외부에 전송하지 않습니다. 기존 작업본과 signings.json을 보관하세요.
합성 검사에서 보류되면 neutral.png의 가슴이 가려졌는지 확인하세요. 재실행 시 저장된 사진을 우선 사용합니다.
복원 시에는 먼저 킷 스튜디오를 복원·중지한 후 페이스팩 백업을 역순으로 복원하세요.

"""


def sha(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()


def replace(file, content):
    with tempfile.NamedTemporaryFile(dir=file.parent, delete=False) as f:
        temp = Path(f.name)
        f.write(content)
    try:
        temp.replace(file)
    finally:
        temp.unlink(missing_ok=True)


def connect(fm, local):
    gen = fm/'Chelsea Facepack 2117'/'자동 업데이트'
    studio = local/'FM20Companion'/'ChelseaKits'
    program = local/'Programs'/'FM20KitStudio'
    scope = json.loads((studio/'registration.json').read_bytes())['scope']
    for name, expected in REQUIRED.items():
        if sha(gen/name) != expected:
            raise ValueError(f'기존 생성기 버전 확인 필요 · {name}')
    record = studio/'connector.json'
    known = json.loads(record.read_bytes()) if record.exists() else {'update.py': ORIGINAL}
    files = {program/name: (HERE/name).read_bytes() for name in SCRIPTS}
    for name in ('recruits.py','update.py'):
        content = (HERE/name).read_bytes()
        compile(content, name, 'exec')
        files[gen/name] = content
    links = gen/'signings.json'
    guide = gen/'사용 안내.txt'
    with (gen/'update.lock').open('r+b') as file, closing(sqlite3.connect(studio/'lock.sqlite',timeout=2)) as db:
        msvcrt.locking(file.fileno(), msvcrt.LK_NBLCK, 1)
        db.execute('BEGIN IMMEDIATE')
        if (studio/'pending.json').exists():
            raise ValueError('중단된 킷 갱신을 먼저 복구하세요.')
        for target in files:
            if target.exists() and target.name in known and sha(target) != known[target.name]:
                raise ValueError(f'설치 후 파일 변경 감지 · {target.name}')
            if target.name in ('recruits.py','shirt.js','fit.cjs') and target.exists() and target.name not in known:
                raise ValueError(f'기존 파일 충돌 · {target.name}')
        if not links.exists():
            files[links] = json.dumps(dict(scope=scope,faces=[])).encode('utf8')
        elif json.loads(links.read_bytes())['scope'] != scope:
            raise ValueError('신규 선수 등록 경력 불일치')
        text = guide.read_text(encoding='utf-8-sig')
        if not text.startswith('[첼시 시즌 유니폼 연동]'):
            files[guide] = (NOTE+text).encode('utf-8-sig')
        files[record] = json.dumps({path.name:hashlib.sha256(data).hexdigest()
                                    for path,data in files.items() if path.suffix in ('.js','.cjs','.py')}).encode()
        before = {path:path.read_bytes() if path.exists() else None for path in files}
        changed = [path for path in files if files[path] != before[path]]
        if not changed:
            print('이미 연결되어 있습니다.')
            return
        backup = studio/'upgrades'/dt.datetime.now().strftime('%Y%m%d-%H%M%S-%f')
        backup.mkdir(parents=True)
        for path in changed:
            if before[path] is not None:
                (backup/path.name).write_bytes(before[path])
        done = []
        try:
            for path in changed:
                replace(path, files[path])
                done.append(path)
                if path.read_bytes() != files[path]:
                    raise IOError(f'설치 확인 실패 · {path.name}')
        except BaseException:
            for path in reversed(done):
                if before[path] is None:
                    path.unlink(missing_ok=True)
                else:
                    replace(path, before[path])
            raise
        print(f'연결 완료 · 변경 {len(done)}개 · 기존 프로그램 백업 {backup}')


if __name__ == '__main__':
    connect(Path(sys.argv[1]).resolve(), Path(os.environ['LOCALAPPDATA']))
