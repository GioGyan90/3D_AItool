#!/usr/bin/env python3
"""Build a review packet from actual screenshots; never approve by screenshot existence."""
import argparse, hashlib, json, pathlib, re
from datetime import datetime, timezone
from PIL import Image, ImageOps, ImageDraw

def digest(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()

def main():
    p=argparse.ArgumentParser()
    p.add_argument("folder",type=pathlib.Path)
    p.add_argument("--stage",required=True)
    p.add_argument("--review",type=pathlib.Path)
    p.add_argument("--run-id")
    p.add_argument("--artifact-id")
    p.add_argument("--commit")
    p.add_argument("--require-review",action="store_true")
    p.add_argument("--camera-evidence",type=pathlib.Path)
    args=p.parse_args()
    if args.require_review and not args.camera_evidence:
        raise SystemExit("camera evidence is mandatory for a required visual review")
    root=args.folder.resolve()
    stage=args.stage
    if not re.fullmatch(r"[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*", stage): raise SystemExit("invalid stage")
    manifest_path=root/(stage+"-review-manifest.json")
    manifest_path.unlink(missing_ok=True)
    mesh=root/(stage+"-editor-export.json")
    if not mesh.is_file(): raise SystemExit("missing actual editor export")
    mesh_hash=digest(mesh)
    required={"front":"正面","back":"背面","side":"侧面","top":"top","angle":"3/4"}
    camera_hash=None
    duplicate_views=[]
    if args.camera_evidence:
        camera_hash=digest(args.camera_evidence)
    shots=[]
    camera_image_hashes={}
    for view, suffix in required.items():
        path=root/(stage+"-"+suffix+".png")
        if not path.is_file(): raise SystemExit("missing required view: "+view)
        im=Image.open(path).convert("RGB")
        if min(im.size)<100 or max(b-a for a,b in im.getextrema())<15:
            raise SystemExit("blank or undersized image: "+view)
        shots.append((view,path,im))
    if args.camera_evidence:
        camera_records=json.loads(args.camera_evidence.read_text(encoding="utf-8"))
        if not isinstance(camera_records,list) or not camera_records: raise SystemExit("invalid camera evidence records")
        camera_by_direction={}
        for record in camera_records:
            direction=record.get("direction")
            if not isinstance(direction,str) or direction in camera_by_direction: raise SystemExit("missing or duplicate camera direction")
            image_path=root/str(record.get("image",""))
            if not image_path.is_file(): raise SystemExit("camera image missing: "+direction)
            if digest(image_path)!=record.get("image_sha256"): raise SystemExit("camera image hash mismatch: "+direction)
            image=Image.open(image_path)
            raster=list(image.size)
            if raster!=record.get("raster_size") or raster!=record.get("expected_raster_size"):
                raise SystemExit("camera raster dimensions mismatch: "+direction)
            if record.get("renderer_backing_size")!=[record.get("width"),record.get("height")]:
                raise SystemExit("renderer backing dimensions mismatch: "+direction)
            bounds=record.get("screenshot_css_bounds") or {}
            dpr=record.get("device_pixel_ratio")
            expected=[__import__("math").ceil(bounds.get("width",0)*dpr-1e-6),__import__("math").ceil(bounds.get("height",0)*dpr-1e-6)] if isinstance(dpr,(int,float)) else []
            if expected!=raster: raise SystemExit("CSS/DPR raster expectation mismatch: "+direction)
            if "no crop" not in str(record.get("capture_policy","")): raise SystemExit("capture policy missing no-crop assertion: "+direction)
            if record.get("mesh_sha256")!=mesh_hash: raise SystemExit("camera mesh hash mismatch: "+direction)
            if args.commit and record.get("commit")!=args.commit: raise SystemExit("camera commit mismatch: "+direction)
            if args.run_id and str(record.get("run_id"))!=str(args.run_id): raise SystemExit("camera run mismatch: "+direction)
            camera_by_direction[direction]=record
            camera_image_hashes[direction]=record["image_sha256"]
        required_directions={"front","back","side","left","top","bottom","angle","angleLeft","low","lowLeft"}
        if set(camera_by_direction)!=required_directions:
            missing=sorted(required_directions-set(camera_by_direction))
            extra=sorted(set(camera_by_direction)-required_directions)
            raise SystemExit("camera set must contain all 10 named views; missing="+",".join(missing)+" extra="+",".join(extra))
        direction_for_view={"front":"front","back":"back","side":"side","top":"top","angle":"angle"}
        for view,path,image in shots:
            direction=direction_for_view.get(view)
            record=camera_by_direction.get(direction)
            if not record: raise SystemExit("camera evidence missing required view: "+view)
            if pathlib.PurePosixPath(str(record.get("image",""))).as_posix()!=path.relative_to(root).as_posix() or record.get("image_sha256")!=digest(path):
                raise SystemExit("camera record does not bind packaged original image: "+view)
    hashes=[digest(path) for _,path,_ in shots]
    for i,(view,path,im) in enumerate(shots):
        for other,other_path,other_im in shots[:i]:
            if im.size==other_im.size and im.tobytes()==other_im.tobytes():
                duplicate_views.append([other,view])
    if duplicate_views and not args.camera_evidence: raise SystemExit("duplicate screenshots")
    bent=root/(stage+"-bent.png")
    if bent.is_file():
        im=Image.open(bent).convert("RGB")
        if min(im.size)<100 or max(b-a for a,b in im.getextrema())<15: raise SystemExit("invalid bent screenshot")
        if any(im.size==other.size and im.tobytes()==other.tobytes() for _,_,other in shots): raise SystemExit("duplicate bent screenshot")
        shots.append(("bent",bent,im))
    w,h=720,480
    sheet=Image.new("RGB",(w*2,h*((len(shots)+1)//2)),(24,29,36))
    draw=ImageDraw.Draw(sheet)
    records=[]
    for i,(view,path,im) in enumerate(shots):
        x,y=(i%2)*w,(i//2)*h
        scaled=ImageOps.contain(im,(w-20,h-42))
        sheet.paste(scaled,(x+(w-scaled.width)//2,y+32+(h-42-scaled.height)//2))
        draw.text((x+12,y+10),view+" | "+stage,fill="white")
        records.append({"view":view,"path":str(path.relative_to(root)),"sha256":digest(path),"size":list(im.size)})
    sheet_path=root/(stage+"-visual-review.jpg")
    sheet.save(sheet_path,quality=92)
    manifest={"schema":3,"stage":stage,"packaged_at":datetime.now(timezone.utc).isoformat(),"run_id":args.run_id,"artifact_id":args.artifact_id,"commit":args.commit,"camera_evidence_sha256":camera_hash,"camera_images":camera_image_hashes,"duplicate_views":duplicate_views,"camera_verification":"manual_required","crop_verification":"manual_required","mesh_sha256":mesh_hash,"sheet_sha256":digest(sheet_path),"images":records,"visual_status":"pending","geometry_status":"not_checked"}
    (root/(stage+"-review-manifest.json")).write_text(json.dumps(manifest,indent=2),encoding="utf-8")
    print("VISUAL_REVIEW_PENDING",sheet_path,mesh_hash)
    if args.require_review and not args.review: raise SystemExit("visual review required")
    if args.review:
        review=json.loads(args.review.read_text(encoding="utf-8"))
        if review.get("mesh_sha256")!=mesh_hash or review.get("sheet_sha256")!=manifest["sheet_sha256"]:
            raise SystemExit("review is stale")
        if review.get("image_sha256")!={r["view"]:r["sha256"] for r in records}:
            raise SystemExit("original screenshot hashes missing or stale")
        if camera_hash is not None and review.get("camera_evidence_sha256")!=camera_hash:
            raise SystemExit("camera evidence missing or stale")
        if review.get("decision")!="pass" or not isinstance(review.get("reviewer"),str) or not review["reviewer"].strip():
            raise SystemExit("visual review not approved")
        if args.require_review:
            if review.get("inspection_method")!="opened_original_images":
                raise SystemExit("review must attest that original images were opened")
            if review.get("observed_image_sha256")!={r["view"]:r["sha256"] for r in records}:
                raise SystemExit("review must bind every packaged original image")
            if review.get("observed_camera_image_sha256")!=camera_image_hashes:
                raise SystemExit("review must bind every actually observed camera original image")
            if not isinstance(review.get("observer_basis"),str) or not review["observer_basis"].strip():
                raise SystemExit("observer basis is required")
            if not isinstance(review.get("observed_at"),str) or not review["observed_at"].strip():
                raise SystemExit("observation timestamp is required")
        if duplicate_views:
            explanations=review.get("duplicate_explanations",{})
            if not isinstance(explanations,dict) or any(not isinstance(explanations.get("/".join(pair)),str) or not explanations["/".join(pair)].strip() for pair in duplicate_views):
                raise SystemExit("duplicate views require explicit reviewer explanation")
        observations=review.get("observations",{})
        required_observations=([r["view"] for r in records]+list(camera_image_hashes)) if args.require_review else [r["view"] for r in records]
        if not isinstance(observations,dict) or any(not isinstance(observations.get(k),str) or not observations[k].strip() for k in required_observations):
            raise SystemExit("missing per-view observations")
        manifest["visual_status"]="reviewer_reported_pass"
        manifest["review"]=review
        (root/(stage+"-review-manifest.json")).write_text(json.dumps(manifest,indent=2),encoding="utf-8")
        print("VISUAL_REVIEW_RECORDED; geometric checks are independent")
if __name__=="__main__": main()
