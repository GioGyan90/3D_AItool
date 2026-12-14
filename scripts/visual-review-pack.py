#!/usr/bin/env python3
"""Package real Playwright camera evidence; approval is always a separate human step."""
import argparse, hashlib, json, pathlib, re, math
from datetime import datetime, timezone
from PIL import Image, ImageOps, ImageDraw

CAMERAS = {"front","back","side","left","top","bottom","angle","angleLeft","low","lowLeft"}

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def usable(path):
    im=Image.open(path).convert("RGB")
    if min(im.size)<100 or max(b-a for a,b in im.getextrema())<15:
        raise SystemExit("blank or undersized image: "+str(path))
    return im

def native_pack(root, stage, args, manifest_path):
    if not args.camera_evidence or not args.mesh_export:
        raise SystemExit("native camera mode requires --camera-evidence and --mesh-export")
    mesh=(root/args.mesh_export).resolve()
    if not mesh.is_file() or root not in mesh.parents:
        raise SystemExit("mesh export missing or outside evidence folder")
    mesh_hash=digest(mesh)
    records=json.loads(args.camera_evidence.read_text(encoding="utf-8"))
    if not isinstance(records,list) or len(records)!=10:
        raise SystemExit("native camera evidence must contain exactly ten records")
    by_direction={}
    shots=[]
    camera_hashes={}
    for rec in records:
        direction=rec.get("direction")
        if direction not in CAMERAS or direction in by_direction:
            raise SystemExit("missing, unknown, or duplicate camera direction")
        path=(root/str(rec.get("image",""))).resolve()
        if root not in path.parents or not path.is_file():
            raise SystemExit("camera image missing or outside evidence folder: "+str(direction))
        if digest(path)!=rec.get("image_sha256"):
            raise SystemExit("camera image hash mismatch: "+direction)
        im=usable(path)
        raster=list(im.size)
        if raster!=rec.get("raster_size") or raster!=rec.get("expected_raster_size"):
            raise SystemExit("camera raster dimensions mismatch: "+direction)
        if rec.get("renderer_backing_size")!=[rec.get("width"),rec.get("height")]:
            raise SystemExit("renderer backing dimensions mismatch: "+direction)
        bounds=rec.get("screenshot_css_bounds") or {}
        dpr=rec.get("device_pixel_ratio")
        expected=[math.ceil(bounds.get("width",0)*dpr-1e-6),math.ceil(bounds.get("height",0)*dpr-1e-6)] if isinstance(dpr,(int,float)) else []
        if expected!=raster: raise SystemExit("CSS/DPR raster expectation mismatch: "+direction)
        if rec.get("capture_policy")!="canvas locator screenshot; fractional CSS bounds rounded outward; no crop":
            raise SystemExit("unexpected capture/crop policy: "+direction)
        if rec.get("mesh_sha256")!=mesh_hash: raise SystemExit("mesh export hash mismatch: "+direction)
        if args.commit and rec.get("commit")!=args.commit: raise SystemExit("camera commit mismatch: "+direction)
        if args.run_id and str(rec.get("run_id"))!=str(args.run_id): raise SystemExit("camera run mismatch: "+direction)
        if rec.get("projection")!="orthographic" or rec.get("depthOK") is not True:
            raise SystemExit("camera projection/depth check failed: "+direction)
        by_direction[direction]=rec
        camera_hashes[direction]=rec["image_sha256"]
        shots.append((direction,path,im))
    if set(by_direction)!=CAMERAS:
        raise SystemExit("camera set incomplete")
    for i,(name,path,im) in enumerate(shots):
        for other,other_path,other_im in shots[:i]:
            if im.size==other_im.size and im.tobytes()==other_im.tobytes():
                raise SystemExit("duplicate camera pixels: "+other+"/"+name)
    return mesh_hash, camera_hashes, shots, digest(args.camera_evidence)

def legacy_pack(root, stage):
    mesh=root/(stage+"-editor-export.json")
    if not mesh.is_file(): raise SystemExit("missing actual editor export")
    required={"front":"正面","back":"背面","side":"侧面","top":"top","angle":"3/4"}
    shots=[]
    for view,suffix in required.items():
        path=root/(stage+"-"+suffix+".png")
        if not path.is_file(): raise SystemExit("missing required view: "+view)
        shots.append((view,path,usable(path)))
    for i,(view,path,im) in enumerate(shots):
        if any(im.size==o.size and im.tobytes()==o.tobytes() for _,_,o in shots[:i]):
            raise SystemExit("duplicate screenshots")
    bent=root/(stage+"-bent.png")
    if bent.is_file(): shots.append(("bent",bent,usable(bent)))
    return digest(mesh),{},shots,None


def legacy_camera_evidence(root,args,mesh_hash):
    records=json.loads(args.camera_evidence.read_text(encoding="utf-8"))
    if not isinstance(records,list) or not records: raise SystemExit("invalid camera evidence records")
    by_direction={}; hashes={}
    for rec in records:
        direction=rec.get("direction")
        if not isinstance(direction,str) or direction in by_direction: raise SystemExit("missing or duplicate camera direction")
        path=(root/str(rec.get("image",""))).resolve()
        if root not in path.parents or not path.is_file(): raise SystemExit("camera image missing: "+direction)
        if digest(path)!=rec.get("image_sha256"): raise SystemExit("camera image hash mismatch: "+direction)
        im=Image.open(path)
        if list(im.size)!=rec.get("raster_size") or list(im.size)!=rec.get("expected_raster_size"): raise SystemExit("camera raster dimensions mismatch: "+direction)
        if rec.get("renderer_backing_size")!=[rec.get("width"),rec.get("height")]: raise SystemExit("renderer backing dimensions mismatch: "+direction)
        if rec.get("mesh_sha256")!=mesh_hash: raise SystemExit("camera mesh hash mismatch: "+direction)
        by_direction[direction]=rec; hashes[direction]=rec["image_sha256"]
    if set(by_direction)!=CAMERAS: raise SystemExit("camera set must contain all ten named views")
    return hashes,digest(args.camera_evidence)
\ndef main():
    p=argparse.ArgumentParser()
    p.add_argument("folder",type=pathlib.Path); p.add_argument("--stage",required=True)
    p.add_argument("--review",type=pathlib.Path); p.add_argument("--run-id"); p.add_argument("--artifact-id")
    p.add_argument("--commit"); p.add_argument("--require-review",action="store_true")
    p.add_argument("--camera-evidence",type=pathlib.Path); p.add_argument("--mesh-export")
    args=p.parse_args(); root=args.folder.resolve(); stage=args.stage
    if not re.fullmatch(r"[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*",stage): raise SystemExit("invalid stage")
    manifest_path=root/(stage+"-review-manifest.json"); manifest_path.unlink(missing_ok=True)
    if args.camera_evidence and args.mesh_export:
        mesh_hash,camera_hashes,shots,camera_hash=native_pack(root,stage,args,manifest_path)
    else:
        if args.require_review and not args.camera_evidence: raise SystemExit("camera evidence is mandatory for a required visual review")
        mesh_hash,camera_hashes,shots,camera_hash=legacy_pack(root,stage)
        if args.camera_evidence: camera_hashes,camera_hash=legacy_camera_evidence(root,args,mesh_hash)
    sheet_path=root/(stage+"-visual-review.jpg")
    w,h=720,480; sheet=Image.new("RGB",(w*2,h*((len(shots)+1)//2)),(24,29,36)); draw=ImageDraw.Draw(sheet)
    image_records=[]
    for i,(view,path,im) in enumerate(shots):
        x,y=(i%2)*w,(i//2)*h; scaled=ImageOps.contain(im,(w-20,h-42))
        sheet.paste(scaled,(x+(w-scaled.width)//2,y+32+(h-42-scaled.height)//2))
        draw.text((x+12,y+10),view+" | "+stage,fill="white")
        image_records.append({"view":view,"path":str(path.relative_to(root)),"sha256":digest(path),"size":list(im.size)})
    sheet.save(sheet_path,quality=94)
    manifest={"schema":4,"stage":stage,"packaged_at":datetime.now(timezone.utc).isoformat(),"run_id":args.run_id,
      "artifact_id":args.artifact_id,"commit":args.commit,"mesh_export":args.mesh_export,"camera_evidence_sha256":camera_hash,
      "camera_images":camera_hashes,"mesh_sha256":mesh_hash,"sheet_sha256":digest(sheet_path),"images":image_records,
      "visual_status":"pending","geometry_status":"not_checked","camera_verification":"metadata_checked_manual_image_review_required"}
    manifest_path.write_text(json.dumps(manifest,indent=2),encoding="utf-8")
    print("VISUAL_REVIEW_PENDING",sheet_path,mesh_hash)
    if args.require_review and not args.review: raise SystemExit("visual review required")
    if args.review:
        review=json.loads(args.review.read_text(encoding="utf-8"))
        expected_images={r["view"]:r["sha256"] for r in image_records}
        if review.get("mesh_sha256")!=mesh_hash or review.get("sheet_sha256")!=manifest["sheet_sha256"]: raise SystemExit("review is stale")
        if review.get("image_sha256")!=expected_images: raise SystemExit("original screenshot hashes missing or stale")
        if camera_hash and review.get("camera_evidence_sha256")!=camera_hash: raise SystemExit("camera evidence missing or stale")
        if review.get("decision")!="pass" or not str(review.get("reviewer","")).strip(): raise SystemExit("visual review not approved")
        if args.require_review:
            if review.get("inspection_method")!="opened_original_images": raise SystemExit("review must attest that original images were opened")
            if review.get("observed_image_sha256")!=expected_images: raise SystemExit("review must bind every opened original image")
            if review.get("observed_camera_image_sha256")!=camera_hashes: raise SystemExit("review must bind every observed camera image")
            if not str(review.get("observer_basis","")).strip() or not str(review.get("observed_at","")).strip(): raise SystemExit("observer basis and timestamp are required")
        observations=review.get("observations",{})
        if not isinstance(observations,dict) or any(not str(observations.get(k,"")).strip() for k in expected_images): raise SystemExit("missing per-view observations")
        manifest["visual_status"]="reviewer_reported_pass"; manifest["review"]=review
        manifest_path.write_text(json.dumps(manifest,indent=2),encoding="utf-8")
        print("VISUAL_REVIEW_RECORDED; geometry remains independent")
if __name__=="__main__": main()
