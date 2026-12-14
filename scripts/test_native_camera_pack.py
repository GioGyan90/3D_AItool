import hashlib,json,pathlib,subprocess,sys,tempfile,unittest
from PIL import Image,ImageDraw
SCRIPT=pathlib.Path(__file__).with_name("visual-review-pack.py")
DIRECTIONS=["front","back","side","left","top","bottom","angle","angleLeft","low","lowLeft"]
class NativeCameraPackTests(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup);self.root=pathlib.Path(self.tmp.name)
  self.mesh=self.root/"asymmetric-editor-export.shape3d.json";self.mesh.write_text('{"nodes":[{"id":"h07-qa-copy","controlMesh":{"vertices":[[0,0,0]],"faces":[]}}]}')
  self.records=[]
  for i,d in enumerate(DIRECTIONS):
   p=self.root/(d+".png");im=Image.new("RGB",(240,180),"#202020");ImageDraw.Draw(im).rectangle((20+i*3,20,180,150),fill=(240-i,240,240));im.save(p)
   b=p.read_bytes();sha=hashlib.sha256(b).hexdigest()
   self.records.append({"direction":d,"projection":"orthographic","depthOK":True,"width":240,"height":180,"vertexCount":1,"faceCount":0,
    "raster_size":[240,180],"expected_raster_size":[240,180],"renderer_backing_size":[240,180],
    "screenshot_css_bounds":{"x":0,"y":0,"width":240,"height":180},"device_pixel_ratio":1,
    "capture_policy":"canvas locator screenshot; fractional CSS bounds rounded outward; no crop",
    "image":p.name,"image_sha256":sha,"mesh_sha256":hashlib.sha256(self.mesh.read_bytes()).hexdigest(),"commit":"abc123","run_id":"42"})
  self.camera=self.root/"camera-records.json";self.camera.write_text(json.dumps(self.records))
 def run_pack(self,*extra,ok=True):
  cmd=[sys.executable,str(SCRIPT),str(self.root),"--stage","R2-H01","--camera-evidence",str(self.camera),"--mesh-export",self.mesh.name,"--commit","abc123","--run-id","42",*extra]
  r=subprocess.run(cmd,capture_output=True,text=True);self.assertEqual(r.returncode==0,ok,r.stdout+r.stderr);return r
 def test_native_ten_view_pack_stays_pending(self):
  self.run_pack();m=json.loads((self.root/"R2-H01-review-manifest.json").read_text())
  self.assertEqual(m["visual_status"],"pending");self.assertEqual(len(m["images"]),10);self.assertEqual(len(m["camera_images"]),10)
  self.assertTrue((self.root/"R2-H01-visual-review.jpg").is_file())
 def test_missing_direction_rejected(self):
  self.camera.write_text(json.dumps(self.records[:-1]));self.run_pack(ok=False)
 def test_stale_png_hash_rejected(self):
  (self.root/"front.png").write_bytes(b"changed");self.run_pack(ok=False)
 def test_wrong_mesh_hash_rejected(self):
  self.records[0]["mesh_sha256"]="0"*64;self.camera.write_text(json.dumps(self.records));self.run_pack(ok=False)
 def test_required_review_without_human_record_rejected(self):
  self.run_pack("--require-review",ok=False)
if __name__=="__main__":unittest.main()
