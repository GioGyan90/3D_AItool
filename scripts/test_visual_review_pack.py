import json
import pathlib
import subprocess
import sys
import tempfile
import unittest
from PIL import Image, ImageDraw

SCRIPT = pathlib.Path(__file__).with_name("visual-review-pack.py")
class EvidenceTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = pathlib.Path(self.tmp.name)
        self.stage = "R2-H01"
        self.mesh = self.root / (self.stage + "-editor-export.json")
        self.mesh.write_text('{"vertices":[],"faces":[]}')
        self.paths = []
        for i, suffix in enumerate(["正面","背面","侧面","top","3/4"]):
            path = self.root / (self.stage + "-" + suffix + ".png")
            path.parent.mkdir(parents=True, exist_ok=True)
            im = Image.new("RGB",(200,200),"black")
            ImageDraw.Draw(im).rectangle((30+i*8,40,120,150),fill="white")
            im.save(path)
            self.paths.append(path)
        self.manifest = self.root / (self.stage+"-review-manifest.json")
        self.review = self.root / "review.json"
    def run_pack(self,*args,ok=True):
        result = subprocess.run([sys.executable,str(SCRIPT),str(self.root),"--stage",self.stage,*args],capture_output=True,text=True)
        self.assertEqual(result.returncode == 0,ok,result.stdout+result.stderr)
        return result
    def make_review(self):
        self.run_pack()
        m=json.loads(self.manifest.read_text())
        r={"mesh_sha256":m["mesh_sha256"],"sheet_sha256":m["sheet_sha256"],"image_sha256":{i["view"]:i["sha256"] for i in m["images"]},"decision":"pass","reviewer":"synthetic fixture only","observations":{k:"fixture" for k in ["front","back","side","top","angle"]}}
        self.review.write_text(json.dumps(r))
        return r
    def test_pending(self):
        self.run_pack()
        self.assertEqual(json.loads(self.manifest.read_text())["visual_status"],"pending")
    def test_missing(self):
        self.paths[0].unlink()
        self.run_pack(ok=False)
    def test_duplicate_pixels(self):
        with Image.open(self.paths[0]) as im:
            im.save(self.paths[1],compress_level=0)
        self.run_pack(ok=False)
    def test_blank(self):
        Image.new("RGB",(200,200)).save(self.paths[0])
        self.run_pack(ok=False)
    def test_missing_review(self):
        self.run_pack("--require-review",ok=False)
    def test_stale_mesh(self):
        self.make_review()
        self.mesh.write_text('{"vertices":[[1,2,3]],"faces":[]}')
        self.run_pack("--review",str(self.review),"--require-review",ok=False)
    def test_rejected_review(self):
        r=self.make_review()
        r["decision"]="fail"
        self.review.write_text(json.dumps(r))
        self.run_pack("--review",str(self.review),"--require-review",ok=False)
    def test_missing_observation(self):
        r=self.make_review()
        del r["observations"]["top"]
        self.review.write_text(json.dumps(r))
        self.run_pack("--review",str(self.review),"--require-review",ok=False)
    def test_old_approval_removed_on_missing_image(self):
        self.make_review()
        self.run_pack("--review",str(self.review),"--require-review")
        self.paths[0].unlink()
        self.run_pack(ok=False)
        self.assertFalse(self.manifest.exists())
    def test_missing_original_hash(self):
        r=self.make_review()
        del r["image_sha256"]
        self.review.write_text(json.dumps(r))
        self.run_pack("--review",str(self.review),"--require-review",ok=False)
    def test_original_bytes_changed(self):
        self.make_review()
        with Image.open(self.paths[0]) as im:
            im.save(self.paths[0],compress_level=0)
        self.run_pack("--review",str(self.review),"--require-review",ok=False)
    def test_valid_fixture_record(self):
        self.make_review()
        self.run_pack("--review",str(self.review),"--require-review")
        self.assertEqual(json.loads(self.manifest.read_text())["visual_status"],"reviewer_reported_pass")
if __name__=="__main__":
    unittest.main()
