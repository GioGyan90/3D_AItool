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
        args=list(args)
        if hasattr(self,"camera_evidence") and "--camera-evidence" not in args:
            args.extend(["--camera-evidence",str(self.camera_evidence)])
        result = subprocess.run([sys.executable,str(SCRIPT),str(self.root),"--stage",self.stage,*args],capture_output=True,text=True)
        self.assertEqual(result.returncode == 0,ok,result.stdout+result.stderr)
        return result
    def make_review(self):
        self.camera_evidence, camera_records = self.make_camera_evidence()
        self.run_pack("--camera-evidence",str(self.camera_evidence))
        m=json.loads(self.manifest.read_text())
        observed={i["view"]:i["sha256"] for i in m["images"]}
        r={"mesh_sha256":m["mesh_sha256"],"sheet_sha256":m["sheet_sha256"],"image_sha256":observed,"observed_image_sha256":observed,"camera_evidence_sha256":m["camera_evidence_sha256"],"observed_camera_image_sha256":{x["direction"]:x["image_sha256"] for x in camera_records},"inspection_method":"opened_original_images","observer_basis":"synthetic fixture only; not a human visual approval","observed_at":"2026-12-12T08:00:00Z","decision":"pass","reviewer":"synthetic fixture only","observations":{k:"synthetic fixture only" for k in (["front","back","side","top","angle"]+["front","back","side","left","top","bottom","angle","angleLeft","low","lowLeft"])}}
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

    def test_required_review_rejects_missing_camera_evidence(self):
        self.make_review()
        del self.camera_evidence
        self.run_pack("--review",str(self.review),"--require-review",ok=False)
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
    def test_required_review_rejects_unobserved_camera_image(self):
        r=self.make_review()
        del r["observed_camera_image_sha256"]["low"]
        self.review.write_text(json.dumps(r))
        self.run_pack("--review",str(self.review),"--require-review",ok=False)

    def test_valid_fixture_record(self):
        self.make_review()
        self.run_pack("--review",str(self.review),"--require-review")
        self.assertEqual(json.loads(self.manifest.read_text())["visual_status"],"reviewer_reported_pass")

    def make_camera_evidence(self):
        import hashlib
        mesh_hash=hashlib.sha256(self.mesh.read_bytes()).hexdigest()
        records=[]
        camera_views=[("front","正面"),("back","背面"),("side","侧面"),("left","侧面"),("top","top"),("bottom","top"),("angle","3/4"),("angleLeft","3/4"),("low","3/4"),("lowLeft","3/4")]
        for direction,suffix in camera_views:
            path=self.root/(self.stage+"-"+suffix+".png")
            bounds={"width":200.0,"height":200.0,"x":0.0,"y":0.0}
            records.append({"direction":direction,"image":path.relative_to(self.root).as_posix(),
                "image_sha256":hashlib.sha256(path.read_bytes()).hexdigest(),
                "raster_size":[200,200],"expected_raster_size":[200,200],
                "renderer_backing_size":[200,200],"width":200,"height":200,
                "screenshot_css_bounds":bounds,"device_pixel_ratio":1,
                "capture_policy":"no crop; outward rounded CSS raster",
                "mesh_sha256":mesh_hash})
        evidence=self.root/"camera-records.json"
        evidence.write_text(json.dumps(records))
        return evidence,records
    def test_camera_evidence_valid(self):
        evidence,_=self.make_camera_evidence()
        self.run_pack("--camera-evidence",str(evidence))
    def test_camera_image_hash_mismatch(self):
        evidence,records=self.make_camera_evidence()
        records[0]["image_sha256"]="0"*64
        evidence.write_text(json.dumps(records))
        self.run_pack("--camera-evidence",str(evidence),ok=False)
    def test_camera_mesh_hash_mismatch(self):
        evidence,records=self.make_camera_evidence()
        records[0]["mesh_sha256"]="0"*64
        evidence.write_text(json.dumps(records))
        self.run_pack("--camera-evidence",str(evidence),ok=False)
    def test_camera_raster_mismatch(self):
        evidence,records=self.make_camera_evidence()
        records[0]["expected_raster_size"]=[201,200]
        evidence.write_text(json.dumps(records))
        self.run_pack("--camera-evidence",str(evidence),ok=False)
    def test_camera_missing_required_direction(self):
        evidence,records=self.make_camera_evidence()
        evidence.write_text(json.dumps(records[:-1]))
        self.run_pack("--camera-evidence",str(evidence),ok=False)

if __name__=="__main__":
    unittest.main()
