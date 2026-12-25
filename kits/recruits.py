"""Integration with the existing one-shot Chelsea installer. No credentials here."""
import datetime as dt
import hashlib
import io
import json
import os
from pathlib import Path
import sqlite3
import subprocess
from contextlib import closing, contextmanager

from PIL import Image, ImageDraw
from installation import Pack, csv_bytes, read_rows
from portraits import FRONT, HAIR, atomic, original
from roster import check


def digest(data):
    return hashlib.sha256(data).hexdigest()


def png(image):
    buffer = io.BytesIO()
    image.save(buffer, format='PNG')
    return buffer.getvalue()


def template(keeper):
    # A small, faceless framing reference instead of another player's photo.
    image = Image.new('RGB', (621, 621), '#898885')
    draw = ImageDraw.Draw(image)
    fill = '#09845a' if keeper else '#144ac3'
    draw.polygon([(0, 621), (38, 401), (82, 369), (226, 320), (395, 320),
                  (539, 369), (583, 401), (621, 621)], fill=fill)
    draw.ellipse((224, 244, 397, 389), fill='#898885', outline='#ffffff', width=6)
    draw.rectangle((0, 0, 620, 318), fill='#898885')
    return png(image)


def prompt(p, has_face):
    tone = p['tone']
    if 1 <= tone <= 20:
        complexion = ('very fair', 'fair', 'light olive', 'warm tan', 'medium brown',
                      'deep brown', 'very deep brown')[min(6, (tone-1)//3)]
    else:
        complexion = {0:'fair', 1:'light olive', 2:'tan', 3:'deep brown'}.get(p['eth'], 'natural')
    length = {0:'cropped', 1:'short', 2:'medium length', 3:'long'}.get(p['length'], 'natural')
    hair = HAIR.get(p['hair'], 'natural')
    if p['hair'] == 6 and p['age'] < 28:
        hair = 'ash brown'
    identity = ('Use the first photo as the identity. Preserve the same facial features.'
                if has_face else 'Create a distinctive fictional face.')
    pose = ('calm, focused', 'a subtle smile', 'confident, relaxed', 'alert, looking slightly left')[int(p['uid']) % 4]
    shirt = 'emerald green goalkeeper' if p['pos'] == 'GK' else 'royal blue football'
    return f"""{identity} The last image only indicates the shirt color and framing.
One photorealistic football media day portrait of a fictional male player aged {p['age']},
{complexion} complexion, {length} {hair} hair, {pose}. Sharp natural face, full hair with
4% space above, both eyes visible. Front-facing torso, level shoulders, centered neck.
Wear a completely blank solid {shirt} jersey, narrow white crew neck, natural knit and folds.
NO logos, lettering, sponsor, crests, numbers, stripes or patterns. No hands, ball or gloves.
Include the whole chest below the collar, collar bottom 60% down the square frame.
Soft stadium bokeh in natural colors. Keep the shoulders and sleeves sharply defined
against the blurred background. No additional people."""


def cutout(data):
    """Only reuse an existing face if the head has a clean transparent margin."""
    with Image.open(io.BytesIO(data)) as source:
        check(source.format == 'PNG' and source.width == source.height and
              128 <= source.width <= 2048, '정면 사진 규격 오류')
        rgba = source.convert('RGBA')
    alpha = rgba.getchannel('A')
    box = alpha.point(lambda a: 255 if a >= 80 else 0).getbbox()
    check(box, '정면 사진이 비어 있습니다.')
    left, top, right, bottom = box
    n = rgba.width
    check(min(left, top, n-right) >= max(2, n//256) and bottom-top >= n/2 and right-left >= n/4,
          '정면 사진의 배경 또는 여백을 확인하세요.')
    margin = max(2, n//220)
    crop = rgba.crop((left-margin, top-margin, right+margin, min(n, bottom+margin)))
    width = round(248*crop.width/crop.height)
    check(120 <= width <= 218, '정면 사진 비율 오류')
    fitted = Image.new('RGBA', (256, 256))
    fitted.paste(crop.resize((width, 248), Image.Resampling.LANCZOS), ((256-width)//2, 8))
    alpha = fitted.getchannel('A')
    check(19400 <= sum(alpha.histogram()[181:]) <= 47000, '정면 사진 투명도 오류')
    return png(fitted)


def source_head(src):
    if src:
        try:
            return cutout(src.read_bytes())
        except (ValueError, OSError, Image.DecompressionBombError):
            pass
    return None


def prepare(pack, player, cache, request, log, fit):
    uid = player['uid']
    keeper = player['pos'] == 'GK'
    folder = cache / (uid + '-' + player['dob'])
    folder.mkdir(parents=True, exist_ok=True)
    raw, front = folder/'neutral.png', folder/'front.png'
    src = original(pack, uid)
    if not raw.exists():
        check(not (folder/'kit.png').exists(), '이전 작업본이 남아 있습니다. 중복 결제 방지를 위해 보류합니다.')
        refs = ([src.read_bytes()] if src else []) + [template(keeper)]
        log('  무지 유니폼 프로필 최초 제작')
        request(raw, refs, prompt(player, bool(src)), False)
    else:
        log('  기존 무지 프로필 사용')
    with Image.open(raw) as source:
        check(source.format == 'PNG' and source.width == source.height and 512 <= source.width <= 2048,
              '프로필 규격 오류. 작업본을 보관했습니다.')
        rgba = source.convert('RGBA')
        check(rgba.getchannel('A').getextrema()[0] >= 220, '프로필에 투명 배경이 있습니다.')
        base = png(rgba.convert('RGB').resize((621, 621), Image.Resampling.LANCZOS))
    # Reject an unusable shirt before a possible second paid request.
    dressed = fit(base, keeper)
    head = None if front.exists() else source_head(src)
    reused = head is not None
    if reused:
        log('  기존 투명 정면 사진 재사용 · 추가 요청 0회')
    else:
        if not front.exists():
            log('  같은 얼굴의 투명 정면 사진 최초 제작')
            request(front, [raw.read_bytes()], FRONT, True)
        head = cutout(front.read_bytes())
    return base, dressed, head, src, reused


class Studio:
    def __init__(self, fm, day, local=None):
        local = Path(local or os.environ['LOCALAPPDATA'])
        self.data = local / 'FM20Companion'
        self.dir = self.data / 'ChelseaKits'
        self.program = local / 'Programs' / 'FM20KitStudio'
        self.fm, self.day = fm, str(day)
        self.reg = json.loads((self.dir/'registration.json').read_bytes())
        for file in ('node.exe', 'sync.cjs', 'fit.cjs', 'shirt.js', 'node_modules/playwright-core/package.json'):
            check((self.program/file).is_file(), '킷 스튜디오 설치를 확인하세요. ' + file)
        check(Path(self.reg['browser']).is_file(), '로컬 브라우저가 없습니다.')
        check(digest((self.dir/'art.json').read_bytes()) == self.reg['art'], '로고 자료 변경 감지')

    @contextmanager
    def locked(self):
        # Same SQLite writer lock as sync / restore. Never hold it during API calls.
        with closing(sqlite3.connect(self.dir/'lock.sqlite', timeout=2)) as db:
            try:
                db.execute('BEGIN IMMEDIATE')
            except sqlite3.OperationalError:
                raise ValueError('킷 스튜디오 갱신 중입니다. 완료 후 다시 실행하세요.') from None
            check(not (self.dir/'pending.json').exists(), '이전 킷 갱신 복구가 필요합니다.')
            state_file = self.dir/'state.json'
            state = json.loads(state_file.read_bytes()) if state_file.exists() else {}
            check(not state.get('paused'), '킷 스튜디오가 일시 중지되었습니다.')
            check(self.day >= state.get('day',''), '기존 유니폼보다 이전 저장본입니다.')
            check(json.loads((self.dir/'registration.json').read_bytes()) == self.reg, '킷 등록 변경 감지')
            yield

    def run(self, args, data=b''):
        env = {k:v for k,v in os.environ.items() if k not in ('NODE_OPTIONS','NODE_PATH','OPENAI_API_KEY')}
        result = subprocess.run([str(self.program/'node.exe'), '--no-warnings', *args],
                                input=data, cwd=self.program, capture_output=True, timeout=240,
                                env=env, creationflags=subprocess.CREATE_NO_WINDOW)
        if result.returncode:
            message = result.stderr.decode('utf8', 'replace').strip().splitlines()
            raise ValueError((message[0][:180] if message else '로컬 합성 실패') + ' · 작업본이 유지됩니다.')
        return result.stdout

    def fit(self, photo, keeper):
        return self.run(['fit.cjs', str(self.dir), self.day, 'keeper' if keeper else 'field'], photo)

    def sync(self, save, version, log):
        # The first shirt is already installed. Do not sync an older Companion snapshot.
        try:
            snapshot = json.loads((self.data/'save_squad.json').read_bytes())
            if (snapshot['source'] == save.name and snapshot['source_size'] == version[0]
                    and snapshot['file_modified_unix_ms'] == version[1]//1_000_000):
                status = json.loads(self.run(['sync.cjs', '--sync', str(self.data), str(self.fm)]))
                if not status.get('paused'):
                    log(f"  킷 스튜디오 등록 완료 · 시즌 적용 {status['count']}명")
                    return
        except (OSError, ValueError, KeyError, subprocess.SubprocessError):
            pass
        log('  현재 시즌 사진 설치 완료 · Companion에서 저장본을 읽으면 자동으로 명단을 대조합니다.')


class SigningPack(Pack):
    """Include roster links in the existing installer's verified backup and rollback."""
    def __init__(self, fm, studio):
        super().__init__(fm)
        self.studio = studio
        self.links = self.other/'자동 업데이트'/'signings.json'
        self.base[self.links] = self.links.read_bytes()
        self.registry = json.loads(self.base[self.links])
        check(self.registry['scope'] == studio.reg['scope'], '등록된 경력 불일치')
        self.existing = studio.reg['faces'] + self.registry['faces']
        check({row['id'] for row in self.existing} == self.done, '킷 스튜디오 선수 목록과 페이스팩이 다릅니다.')

    def plan(self, p, kit, head, src):
        check(all(row['id'] != p['uid'] and row['uid'] != p['save_uid'] for row in self.existing),
              '이미 등록된 선수 ID입니다.')
        images, files = super().plan(p, kit, head, src)
        if 'base_sha' not in p:
            return images, files  # preflight with placeholder bytes
        birth = dt.date.fromisoformat(p['dob'])
        link = dict(id=p['uid'], uid=p['save_uid'], name=p['name'], birthYear=birth.year,
                    birthDay=birth.timetuple().tm_yday, keeper=p['pos']=='GK', day=self.studio.day,
                    sha=p['base_sha'], installed=digest(kit))
        registry = dict(self.registry, faces=self.registry['faces']+[link])
        files[self.links] = json.dumps(registry, ensure_ascii=False).encode('utf8')
        if p['reuse']:
            rows = read_rows(files[self.csv])
            rows[-1]['사진유형'] = '기존 정면'
            rows[-1]['기존팩출처'] = str(src.relative_to(self.fm))
            files[self.csv] = csv_bytes(rows)
            for page in self.pages:
                text = files[page].decode('utf8')
                start = text.index('data-uid="'+p['uid']+'"')
                end = text.index('</article>', start)
                files[page] = (text[:start]+text[start:end].replace('AI 정면','기존 정면')+text[end:]).encode('utf8')
        return images, files

    def install_pair(self, p, pair, unchanged):
        base, kit, head, src, reused = pair
        with self.studio.locked():
            unchanged()
            folder = self.studio.dir/'originals'
            folder.mkdir(exist_ok=True)
            original_file = folder/(digest(base)+'.png')
            if not original_file.exists():
                atomic(original_file, base)
            check(original_file.read_bytes() == base, '유니폼 원본 보관 오류')
            self.install(dict(p, base_sha=digest(base), reuse=reused), kit, head, src)
