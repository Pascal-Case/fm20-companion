"""Opt-in Windows integration check. Use metadata copies and a fake image provider."""
import datetime as dt
import gzip
import json
import os
from pathlib import Path
import shutil
import sqlite3
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

FM = os.getenv('FM20_TEST_FACEPACK')
HERE = Path(__file__).resolve().parents[1]/'kits'
if FM:
    from PIL import Image, ImageDraw
    SOURCE = Path(FM)
    MANUAL = SOURCE/'Chelsea Facepack 2117'/'자동 업데이트'
    sys.path[:0] = [str(HERE),str(MANUAL)]
    import connect, installation, recruits, update
    LOCAL = Path(os.environ['LOCALAPPDATA'])


@unittest.skipUnless(FM, 'requires an existing Chelsea installation')
class Signings(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix='fm20-kit-')
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.fm, self.local = root/'fm', root/'local'
        self.gen = self.fm/'Chelsea Facepack 2117'/'자동 업데이트'
        self.data = self.local/'FM20Companion'
        self.kits = self.data/'ChelseaKits'
        program = self.local/'Programs'/'FM20KitStudio'
        installed = LOCAL/'Programs'/'FM20KitStudio'
        self.game = self.fm/'games'/'sample.fm'
        for folder in (self.gen,self.kits,program,self.game.parent):
            folder.mkdir(parents=True)
        self.pack = self.fm/'Graphics'/'faces'/'001Chelsea'
        template = installation.Pack(SOURCE)
        for file,content in template.base.items():
            target = self.fm/file.relative_to(SOURCE)
            target.parent.mkdir(parents=True,exist_ok=True)
            target.write_bytes(content)
        for uid in template.done:
            for kind in ('profiles','cutouts'):
                (self.pack/kind/(uid+'.png')).write_bytes(b'placeholder')
        for name in (*connect.REQUIRED,'사용 안내.txt','update.py'):
            shutil.copyfile(MANUAL/name,self.gen/name)
        (self.gen/'update.lock').touch()
        (self.gen/'career.json.gz').write_bytes(gzip.compress(json.dumps(
            dict(date='2117-07-01',anchors={},external=[])).encode()))
        for name in ('art.json','registration.json'):
            shutil.copyfile(LOCAL/'FM20Companion'/'ChelseaKits'/name,self.kits/name)
        reg = json.loads((self.kits/'registration.json').read_bytes())
        for item in reg['targets']:
            file = SOURCE/'Graphics'/item['key']
            target = self.fm/'Graphics'/item['key']
            target.parent.mkdir(parents=True,exist_ok=True)
            shutil.copyfile(file.parent/'config.xml',target.parent/'config.xml')
            target.write_bytes(recruits.template(False))
            item['sha'] = connect.sha(target)
        (self.kits/'registration.json').write_text(json.dumps(reg))
        shutil.copyfile(installed/'node.exe',program/'node.exe')
        shutil.copytree(installed/'node_modules'/'playwright-core', program/'node_modules'/'playwright-core')
        for script in ('marks.js','season.js','portrait.js','surface.js','weave.js'):
            shutil.copyfile(HERE/script,program/script)
        if connect.sha(self.gen/'update.py') != connect.ORIGINAL:
            (self.kits/'connector.json').write_text(json.dumps({'update.py':connect.sha(self.gen/'update.py')}))
        connect.connect(self.fm,self.local)
        connect.connect(self.fm,self.local)
        self.db = sqlite3.connect(self.data/'terraces.sqlite3')
        self.addCleanup(self.db.close)
        self.db.executescript('CREATE TABLE career_branches(id,scope); CREATE TABLE career_saves(id integer primary key,branch,source,stamp,size,day);')
        self.db.execute('INSERT INTO career_branches VALUES(1,?)',(reg['scope'],))
        self.player = dict(name='Kit Test',uid='1999999988',save_uid=1999999987,group='1군',
                           pos='ST',pa=180,ca=140,age=22,height=183,arrival='',eth=1,hair=4,
                           length=2,tone=2,dob='2096-01-07',team=542)
        self.profile = self.pack/'profiles'/'1999999988.png'
        self.front = self.pack/'cutouts'/'1999999988.png'
        self.day('2118-06-30')
        self.studio = recruits.Studio(self.fm, self.today, self.local)

    def day(self, iso):
        self.today = dt.date.fromisoformat(iso)
        self.game.write_text(iso)
        os.utime(self.game,(time.time()-10,time.time()-10))
        size,ns = update.stamp(self.game)
        roster = [dict(name=self.player['name'],uid=self.player['save_uid'],birth_year=2096,
                       birth_day=7,identity=dict(relation='first_team'))]
        snapshot = dict(source=self.game.name,source_size=size,file_modified_unix_ms=ns//1000000,
                        year=self.today.year,day_code=self.today.timetuple().tm_yday,
                        management=dict(as_of=iso),players=roster,club_id=542,
                        history=dict(team_id=542,matches=[dict(us=0,sides=[dict(club_uid=630)])]))
        (self.data/'save_squad.json').write_text(json.dumps(snapshot))
        self.db.execute('INSERT INTO career_saves(branch,source,stamp,size,day) VALUES(1,?,?,?,?)',
                        (self.game.name,ns//1000000,size,iso))
        self.db.commit()

    @staticmethod
    def head():
        img=Image.new('RGBA',(256,256))
        ImageDraw.Draw(img).ellipse((48,9,208,245),fill='tan')
        return recruits.png(img)

    def run_update(self, generate, apply=True):
        result = (self.today,{self.player['uid']:self.player},set(),set(),[])
        with patch.object(update,'scan',return_value=result), patch.dict(os.environ,LOCALAPPDATA=str(self.local)), \
             patch.object(update,'key_from_opencode',side_effect=AssertionError('real key access')):
            return update.update(self.fm,self.gen,print,apply,generate=generate)

    def sync(self, mode='--sync'):
        return json.loads(self.studio.run(['sync.cjs',mode,str(self.data),str(self.fm)]))

    def test_offline_signing_renewal_and_restore(self):
        calls=[]
        def generate(file,refs,prompt,transparent):
            calls.append(transparent)
            file.write_bytes(self.head() if transparent else recruits.template(False))
        self.assertEqual(self.run_update(generate,False),0)
        self.assertEqual(calls,[])
        self.assertEqual(self.run_update(generate),1)
        self.assertEqual(calls,[False,True])
        self.assertEqual(self.run_update(generate),0)
        self.assertEqual(calls,[False,True])
        first,head = self.profile.read_bytes(),self.front.read_bytes()
        self.assertEqual(self.sync()['changed'],0)
        row = json.loads((self.gen/'signings.json').read_bytes())['faces'][0]
        self.assertEqual(row['installed'],recruits.digest(first))
        original = (self.kits/'originals'/(row['sha']+'.png')).read_bytes()
        self.assertNotEqual(first,original)
        self.assertEqual(self.sync('--restore')['changed'],13)
        self.assertEqual(self.profile.read_bytes(),original)
        self.assertEqual(self.sync('--resume')['count'],1)
        self.day('2118-07-01')
        self.assertEqual(self.sync()['changed'],13)
        self.assertNotEqual(first,self.profile.read_bytes())
        self.assertEqual(head,self.front.read_bytes())
        self.assertEqual(self.sync()['changed'],0)
        self.assertEqual(self.sync('--restore')['changed'],13)
        self.assertEqual(self.profile.read_bytes(),original)

    def test_reuse_and_rollback(self):
        src=self.pack.parent/'002Cesinha-shuffled'/'1.png'
        src.parent.mkdir()
        src.write_bytes(self.head())
        (src.parent/'config.xml').write_text('<record from="1" to="graphics/pictures/person/1999999988/portrait"/>')
        self.player['pos']='GK'
        calls=[]
        def generate(file,refs,prompt,transparent):
            calls.append(transparent)
            self.assertFalse(transparent)
            file.write_bytes(recruits.template(True))
        before=(self.gen/'signings.json').read_bytes()
        real=installation.atomic
        def interrupt(path,content):
            if path.name=='signings.json':
                raise ValueError('interrupted')
            real(path,content)
        with patch.object(installation,'atomic',side_effect=interrupt):
            with self.assertRaisesRegex(ValueError,'interrupted'):
                self.run_update(generate)
        self.assertEqual(before,(self.gen/'signings.json').read_bytes())
        self.assertFalse(self.profile.exists())
        self.assertEqual(self.run_update(generate),1)
        self.assertEqual(calls,[False])
        self.assertEqual(self.front.read_bytes(),recruits.cutout(src.read_bytes()))
        self.assertIn('기존 정면',(self.pack/'players.csv').read_text(encoding='utf-8-sig'))
        with self.studio.locked():
            with self.assertRaises(ValueError):
                self.sync('--restore')

if __name__ == '__main__':
    unittest.main()
