import base64
import copy
import hashlib
import json
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import unittest
import warnings
import zipfile

from check_material_selection import validate_selection
from fresh_sources import checked_read, verify_selection_sources


PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jK1kAAAAASUVORK5CYII=')
PSD = struct.pack('>4sH6sHIIHH',b'8BPS',1,b'\0'*6,3,1,1,8,3)+b'\0'*12+b'\0\0'+b'\xff\xff\xff'


def file_ref(path):
    data=path.read_bytes()
    return {'path':str(path),'sha256':hashlib.sha256(data).hexdigest(),'bytes':len(data)}


class FreshSourceTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.root=Path(self.temp.name)
        self.files={}
        for name,data in [('part.png',PNG),('target.png',PNG),('owner.json',b'{"owner":"hand_skin"}'),('layers.psd',PSD)]:
            path=self.root/name;path.write_bytes(data);self.files[name]=path
        self.part={'id':'astra.upperbody:B10/test/hand','view_id':'astra.upperbody:B10/test',
                   'canvas_px':[1,1],'owner':'hand_skin','owner_evidence':file_ref(self.files['owner.json']),
                   'source':file_ref(self.files['part.png']),'visible':True,'hash_verified':True,
                   'local_to_view':[1,0,0,1,0,0]}
        self.view={'id':self.part['view_id'],'view':'test','canvas_px':[1,1],
                   'metadata':file_ref(self.files['owner.json']),
                   'reconstruction':{'pass':True,'target':file_ref(self.files['target.png'])},
                   'asset_hashes_verified':True,'parts':[self.part]}
        self.pose={'id':'astra.upperbody:B10','views':[self.view],'psds':[file_ref(self.files['layers.psd'])]}

    def tearDown(self): self.temp.cleanup()

    def mutate(self,name):
        path=self.files[name];data=bytearray(path.read_bytes());data[-1]^=1;path.write_bytes(data)

    def test_fresh_actual_files_pass_with_timestamp(self):
        result=validate_selection(self.pose,self.view)
        self.assertTrue(result['allowed']);self.assertEqual(result['fresh_source_check']['checked_source_count'],4)
        self.assertIn('+00:00',result['checked_at'])

    def test_changed_png_byte_denied_despite_cached_flags(self):
        self.mutate('part.png');self.assertTrue(self.part['hash_verified'])
        result=validate_selection(self.pose,self.view)
        self.assertFalse(result['allowed'])
        self.assertIn('source_sha256_mismatch',str(result['fresh_source_check']))

    def test_changed_target_byte_denied(self):
        self.mutate('target.png');self.assertFalse(validate_selection(self.pose,self.view)['allowed'])

    def test_changed_owner_metadata_byte_denied(self):
        self.mutate('owner.json');self.assertFalse(validate_selection(self.pose,self.view)['allowed'])

    def test_changed_psd_byte_denied(self):
        self.mutate('layers.psd');self.assertFalse(validate_selection(self.pose,self.view)['allowed'])

    def test_deleted_part_denied(self):
        self.files['part.png'].unlink();self.assertFalse(validate_selection(self.pose,self.view)['allowed'])

    def test_unlocated_part_not_treated_as_verified(self):
        del self.part['source']['path']
        self.assertFalse(validate_selection(self.pose,self.view)['allowed'])

    def test_source_named_in_metadata_rechecked_against_freeze(self):
        source=self.root/'original.png';source.write_bytes(PNG)
        freeze=self.root/'freeze';freeze.mkdir()
        (freeze/'asset_manifest.json').write_text(json.dumps({'files':[file_ref(source)]}))
        self.files['owner.json'].write_text(json.dumps({'candidate_file':str(source)}))
        self.view['metadata']=self.part['owner_evidence']=file_ref(self.files['owner.json'])
        self.assertTrue(validate_selection(self.pose,self.view,freeze_directory=freeze)['allowed'])
        data=bytearray(source.read_bytes());data[-1]^=1;source.write_bytes(data)
        self.assertFalse(validate_selection(self.pose,self.view,freeze_directory=freeze)['allowed'])

    def zip_ref(self,name='pack/part.png',data=PNG):
        archive=self.root/'sources.zip'
        with zipfile.ZipFile(archive,'w') as z:z.writestr(name,data)
        return {'archive':str(archive),'member':name,'bytes':len(data),'sha256':hashlib.sha256(data).hexdigest()}

    def test_zip_member_rewritten_with_one_changed_byte_denied(self):
        ref=self.zip_ref();self.part['source']=ref
        self.assertTrue(validate_selection(self.pose,self.view)['allowed'])
        data=bytearray(PNG);data[-1]^=1
        with zipfile.ZipFile(ref['archive'],'w') as z:z.writestr(ref['member'],data)
        self.assertFalse(validate_selection(self.pose,self.view)['allowed'])

    def test_missing_zip_member_denied(self):
        ref=self.zip_ref();ref['member']='pack/absent.png';self.part['source']=ref
        self.assertFalse(validate_selection(self.pose,self.view)['allowed'])

    def test_zip_traversal_and_ambiguous_paths_denied(self):
        for name in ('../part.png','/part.png','pack//part.png','pack/./part.png','pack\\part.png'):
            with self.subTest(member=name):
                ref=self.zip_ref(name);self.part['source']=ref
                r=validate_selection(self.pose,self.view);self.assertFalse(r['allowed'])
                self.assertIn('unsafe_archive_member_path',str(r['fresh_source_check']))

    def test_duplicate_zip_member_denied(self):
        ref=self.zip_ref()
        with warnings.catch_warnings():
            warnings.simplefilter('ignore',UserWarning)
            with zipfile.ZipFile(ref['archive'],'a') as z:z.writestr(ref['member'],PNG)
        self.part['source']=ref
        self.assertFalse(validate_selection(self.pose,self.view)['allowed'])

    def test_real_cli_rechecks_after_disk_byte_mutation(self):
        index=self.root/'index.json';index.write_text(json.dumps({'poses':[self.pose]}))
        command=[sys.executable,str(Path(__file__).parent/'check_material_selection.py'),
                 'B10','--view','test','--index',str(index)]
        before=subprocess.run(command,capture_output=True,text=True)
        self.assertEqual(before.returncode,0,before.stderr)
        self.mutate('part.png')
        after=subprocess.run(command,capture_output=True,text=True)
        self.assertEqual(after.returncode,2,after.stderr)
        result=json.loads(after.stdout)
        self.assertFalse(result['allowed']);self.assertTrue(result['checked_at'])
        self.assertIn('source_sha256_mismatch',str(result['fresh_source_check']))


if __name__=='__main__':unittest.main()
