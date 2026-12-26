"""One-shot update. With no command-line switch this is a read-only preview."""
import datetime as dt
import gzip
import json
import msvcrt
import os
from pathlib import Path
import sys
import time
from contextlib import contextmanager
from installation import Pack
from portraits import atomic, edit, key_from_opencode, original
from recruits import SigningPack, Studio, prepare
from roster import check, eligible, scan, stamp

HOME=Path(__file__).resolve().parent
FM=HOME.parent.parent

def latest(games):
    paths=[p for p in games.glob('*.fm') if p.is_file() and
           not any(s in p.stem.lower() for s in ('backup','백업','임시','last save overwrite','.tmp'))]
    check(paths,'games에서 저장 파일을 찾지 못했습니다.')
    return max(paths,key=lambda x:x.stat().st_mtime_ns)

def encode(obj):
    return json.dumps(obj,ensure_ascii=False,sort_keys=True).encode('utf8')

@contextmanager
def lock(directory):
    with (directory/'update.lock').open('a+b') as fp:
        fp.seek(0)
        try:
            msvcrt.locking(fp.fileno(),msvcrt.LK_NBLCK,1)
        except OSError:
            raise ValueError('이미 업데이트가 실행 중입니다. 현재 창만 닫으세요.') from None
        try:
            yield
        finally:
            fp.seek(0)
            msvcrt.locking(fp.fileno(),msvcrt.LK_UNLCK,1)

def make_requests(log):
    key=None
    def generate(path,refs,prompt,transparent):
        nonlocal key
        if key is None:
            key=key_from_opencode()
        check(not path.exists(),'이미 제작된 파일입니다. '+path.name)
        data,usage=edit(key,refs,prompt,transparent)
        atomic(path,data)
        atomic(path.with_suffix('.usage.json'),encode(usage))
        log('  생성 완료 · 응답 사용량 '+str(usage.get('total_tokens','-'))+' 토큰')
    return generate

def update(fm,home,log,apply=False,chosen=None,generate=None,stopped=lambda:False):
    with lock(home):
        save=Path(chosen).resolve() if chosen else latest(fm/'games')
        check(save.suffix.lower()=='.fm','FM 세이브만 지정할 수 있습니다.')
        version=stamp(save)
        check(time.time_ns()-version[1]>5_000_000_000,'방금 저장한 파일입니다. 저장 완료 후 5초 뒤 실행하세요.')
        log('저장 파일  '+save.name)
        pack=Pack(fm)
        state_path=home/'career.json.gz'
        state=json.loads(gzip.decompress(state_path.read_bytes()))
        log('기존 사진 '+str(len(pack.done))+'쌍 확인 · 선수단과 이적 일정 읽는 중')
        today,players,foreign,loans,uncertain=scan(save,state['anchors'],pack.offset)
        check(str(today)>=state['date'],'최근 처리한 경력보다 이전 날짜입니다. 최신 저장본을 지정하세요.')
        prior=set(state['external'])
        targets=eligible(players,pack.done,prior)
        select=eligible(players,set(),prior)
        log(f"{today}  ·  기존 대상 {len(select)-len(targets)}명 제외  ·  새 대상 {len(targets)}명")
        if uncertain:
            log('계약 또는 합류일 확인 보류  '+', '.join(uncertain))
        for p in targets:
            log(f"{p['group']}  {p['name']}  ·  {p['pos']}  PA {p['pa']}  {p['arrival']}")
        if not apply:
            log('조회만 완료했습니다. API 호출 및 사진 변경 없음')
            return 0
        def unchanged():
            check(stamp(save)==version and (chosen or latest(fm/'games')==save),
                  '세이브가 바뀌어 중단했습니다. 이미 제작한 사진은 다음 실행 때 재사용합니다.')
        unchanged()
        if targets:
            studio=Studio(fm,today)
            with studio.locked():
                pack=SigningPack(fm,studio)
                for p in targets:
                    pack.plan(p,b'kit',b'head',original(pack.root,p['uid']))
            log(f'신규 {len(targets)}명 · 최초 제작 최대 {2*len(targets)}회 · 시즌별 합성은 로컬 처리')
        if generate is None:
            generate=make_requests(log)
        for n,p in enumerate(targets,1):
            check(not stopped(),'중지했습니다.')
            unchanged()
            log(f"\n[{n}/{len(targets)}] {p['name']}  ·  UID {p['uid']}")
            def request(path,refs,prompt,transparent):
                check(not stopped(),'중지했습니다. 완성한 단계는 보관합니다.')
                unchanged()
                generate(path,refs,prompt,transparent)
            pair=prepare(pack.root,p,home/'작업본',request,log,studio.fit)
            unchanged()
            check(not stopped(),'중지했습니다. 제작한 사진은 보관합니다.')
            pack.install_pair(p,pair,unchanged)
            pack=SigningPack(fm,studio)
            log("  설치 완료 · 현재 시즌 프로필, 정면 사진, 스킨, 갤러리, 자동 갱신 명단")
        unchanged()
        state['date']=str(today)
        state['external']=sorted(foreign)
        for uid,p in players.items():
            if uid in pack.done:
                state['anchors'][uid]=dict(name=p['name'],dob=p['dob'])
        atomic(state_path,gzip.compress(encode(state)))
        if not targets:
            log('새로 추가할 선수가 없습니다. API 호출 0회 · 사진 변경 없음')
        else:
            studio.sync(save,version,log)
            log(f'\n{len(targets)}명 추가 · 누적 {len(pack.done)}명')
            log('FM에서 환경 설정 → 고급 → 인터페이스 → 스킨 다시 불러오기를 실행하세요.')
        return len(targets)

def safe_error(e):
    if type(e) is ValueError:
        return str(e)
    if isinstance(e,FileNotFoundError):
        return '필요한 파일이 없습니다. '+str(e.filename)
    return '작업을 중단했습니다. 파일 잠금, 저장 상태 및 설치 경로를 확인하세요. ('+type(e).__name__+')'

def window(save):
    import tkinter as tk
    import queue, threading
    q=queue.Queue()
    stop=threading.Event()
    root=tk.Tk()
    root.title('첼시 페이스팩 업데이트  ·  FM20')
    root.geometry('695x455')
    root.minsize(565,385)
    root.configure(bg='#f3f6fb')
    root.option_add('*Font','{Malgun Gothic} 10')
    bar=tk.Frame(root,bg='#063594')
    bar.pack(fill='x')
    tk.Label(bar,text='CHELSEA   /   FM20',fg='#ffdd62',bg='#063594',font=('Segoe UI',10,'bold')).pack(anchor='w',padx=23,pady=(12,0))
    title=tk.Label(bar,text='새 선수 확인 중',fg='white',bg='#063594',font=('Malgun Gothic',16,'bold'))
    title.pack(anchor='w',padx=22,pady=(1,13))
    tk.Label(root,text='신규 사진은 최초 1~2회 유료 제작 · 이후 매 시즌 유니폼은 PC에서 무료 합성',fg='#33486b',bg='#f3f6fb').pack(anchor='w',padx=20,pady=(14,8))
    foot=tk.Frame(root,bg='#f3f6fb')
    foot.pack(fill='x',side='bottom',padx=20,pady=16)
    text=tk.Text(root,bg='white',fg='#172b49',wrap='word',padx=13,pady=12,relief='flat',spacing3=3,state='disabled')
    text.pack(expand=True,fill='both',padx=20)
    running=True
    lines=[]
    def close():
        if running:
            stop.set()
            title.config(text='현재 단계가 끝나면 중지합니다')
            button.config(state='disabled')
        else:
            root.destroy()
    def work():
        try:
            added=update(FM,HOME,lambda line:q.put(('line',line)),True,save,stopped=stop.is_set)
            q.put(('done',f'{added}명 설치 완료' if added else '이미 최신 상태입니다'))
        except Exception as e:
            q.put(('line',safe_error(e)))
            q.put(('done','중지됨' if stop.is_set() else '업데이트 보류'))
    def drain():
        nonlocal running
        while not q.empty():
            k,v=q.get()
            if k=='line':
                lines.append(v)
                if v.startswith('\n['):
                    title.config(text=v.strip().split('  ·')[0])
                text.config(state='normal')
                text.insert('end',v+'\n')
                text.see('end')
                text.config(state='disabled')
            else:
                running=False
                title.config(text=v)
                button.config(state='normal',text='닫기')
                try:
                    atomic(HOME/'최근 실행.txt',(str(dt.datetime.now())+'\n'+'\n'.join(lines)).encode('utf-8-sig'))
                except OSError:
                    pass
        if running:
            root.after(180,drain)
    def show(path):
        os.startfile(str(path))
    for label,path in [('사진 비교',FM/'Graphics/faces/001Chelsea/index.html'),('사용 안내',HOME/'사용 안내.txt')]:
        tk.Button(foot,text=label,command=lambda path=path:show(path),relief='flat',bg='white',fg='#163365',padx=13,pady=6).pack(side='left',padx=(0,10))
    button=tk.Button(foot,text='중지',command=close,relief='flat',fg='white',bg='#073890',padx=23,pady=6)
    button.pack(side='right')
    root.protocol('WM_DELETE_WINDOW',close)
    threading.Thread(target=work,daemon=False).start()
    root.after(120,drain)
    root.mainloop()

if __name__=='__main__':
    import argparse
    parser=argparse.ArgumentParser()
    group=parser.add_mutually_exclusive_group()
    group.add_argument('--window',action='store_true')
    group.add_argument('--apply',action='store_true')
    parser.add_argument('save',nargs='?')
    args=parser.parse_args()
    if args.window:
        window(args.save)
    else:
        try:
            update(FM,HOME,print,args.apply,args.save)
        except Exception as e:
            print(safe_error(e))
            sys.exit(1)
