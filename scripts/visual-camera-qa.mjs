import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';
const folder='visual-camera-evidence';
await mkdir(folder,{recursive:true});
const server=spawn('npm',['run','dev'],{stdio:'inherit'});
let browser;
try {
  let ready=false;
  for(let i=0;i<60;i++){try{if((await fetch('http://127.0.0.1:3000')).ok){ready=true;break;}}catch{} await new Promise(r=>setTimeout(r,500));}
  assert.ok(ready);
  browser=await chromium.launch({headless:true,args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  const context=await browser.newContext({viewport:{width:1680,height:1000}});
  const page=await context.newPage();
  await page.goto('http://127.0.0.1:3000');
  await page.getByRole('button',{name:'布线建模',exact:true}).click();
  const workspace=page.getByRole('dialog',{name:'场景顶点编辑'});
  const toolbar=workspace.getByRole('toolbar',{name:'三维视图工具栏'});
  const canvas=workspace.getByLabel('3D 旋转预览').locator('canvas');
  const ortho=toolbar.getByRole('button',{name:'正交投影',exact:true});
  if(await ortho.getAttribute('aria-pressed')!=='true')await ortho.click();
  const views={front:['正面',[0,0,1]],back:['背面',[0,0,-1]],side:['侧面',[1,0,0]],left:['左侧',[-1,0,0]],top:['俯视',[0,1,.00025]],bottom:['仰视',[0,-1,.00025]],angle:['3/4',[3,1.2,4]],low:['低角度',[3,-2,4]],angleLeft:['左 3/4',[-3,1.2,4]],lowLeft:['左低角度',[-3,-2,4]]};
  const hash=b=>createHash('sha256').update(b).digest('hex');
  await workspace.getByRole('button',{name:'塑形',exact:true}).click();
  await workspace.getByRole('button',{name:'展开精确选择',exact:true}).click();
  const faceId=workspace.getByLabel('控制面编号');
  await faceId.fill('0');
  await workspace.getByRole('button',{name:'面内插 · Inset',exact:true}).click();
  await workspace.getByRole('status').filter({hasText:'面内插完成'}).waitFor();
  const operationLog=[{operation:'face-inset',face:0,tool:'ReferenceTracing UI',result:'面内插完成'}];
  await workspace.getByRole('button',{name:'应用到场景',exact:true}).click();
  // The scene-edit panel intentionally keeps its local mesh marked dirty until it is closed;
  // "模型已同步" is therefore not a valid post-apply signal. Verify the parent scene changed
  // through the editor's actual exhibition export below instead of waiting for that stale label.
  await page.waitForTimeout(250);
  // Scene-edit mode omits the standalone JSON-save button. Export the applied
  // scene through the real RoomBoy exhibition handoff and decode its URL payload.
  // The handoff control is rendered in the page-level workspace shell, not inside the SVG editor panel.
  // This control is rendered by ReferenceTracing outside the inner editor toolbar.
  // Avoid role-name matching here: the Chinese label may be augmented by nested SVG
  // accessibility nodes. Capture DOM evidence before failing so the artifact survives.
  const exhibitButton=page.locator('[data-topology-workbench="true"] button').filter({hasText:'在 RoomBoy 展览馆查看'});
  const buttonCount=await exhibitButton.count();
  if(buttonCount!==1){
    await writeFile(folder+'/exhibition-button-diagnostic.json',JSON.stringify({buttonCount,buttons:await page.locator('[data-topology-workbench="true"] button').evaluateAll(els=>els.map(el=>({text:el.textContent,aria:el.getAttribute('aria-label'),disabled:el.disabled,html:el.outerHTML}))),bodyText:(await page.locator('body').innerText()).slice(-12000)},null,2));
    await page.screenshot({path:folder+'/exhibition-button-missing.png',fullPage:true});
    assert.equal(buttonCount,1,'expected one RoomBoy exhibition button; diagnostic captured');
  }
  const buttonState=await exhibitButton.evaluate(el=>({disabled:el.disabled,html:el.outerHTML}));
  const editorState=await page.locator('[role="dialog"]').allInnerTexts().catch(()=>[]);
  await writeFile(folder+'/pre-exhibition-diagnostic.json',JSON.stringify({buttonState,editorState,url:page.url(),workbenchText:(await page.locator('[data-topology-workbench="true"]').innerText().catch(()=>'' )).slice(-12000)},null,2));
  await page.screenshot({path:folder+'/editor-before-exhibition.png',fullPage:true});
  // window.open uses noopener,noreferrer; observe the context page event rather than opener-bound popup.
  const popupPromise=context.waitForEvent('page',{timeout:12000});
  await exhibitButton.click();
  let popup;
  try { popup=await popupPromise; }
  catch(error) {
    await page.screenshot({path:folder+'/page-popup-timeout.png',fullPage:true});
    await writeFile(folder+'/popup-timeout.txt',String(error));
    throw error;
  }
  await popup.waitForLoadState('domcontentloaded').catch(()=>{});
  const payload=new URLSearchParams(popup.url().split('#')[1]||'').get('mesh');
  assert.ok(payload,'exhibition handoff did not contain edited mesh payload');
  const raw=Buffer.from(payload,'base64');
  const mesh=JSON.parse(raw.toString('utf8'));
  await popup.close();
  assert.ok(mesh.vertices.length>8,'UI inset did not change control mesh');
  await writeFile(folder+'/asymmetric-editor-export.json',raw);
  await writeFile(folder+'/asymmetric-operations.json',JSON.stringify({fixture:'editor-generated inset cube',operations:operationLog,mesh_sha256:hash(raw)}));
  const records=[];
  for(const [direction,[label,expected]] of Object.entries(views)){
    await toolbar.getByRole('button',{name:label,exact:true}).click();
    await page.waitForFunction(({direction})=>{const el=document.querySelector('[aria-label="3D 旋转预览"] canvas');const e=JSON.parse(el?.dataset.cameraEvidence||'{}');return e.direction===direction&&e.projection==='orthographic';},{direction});
    const e=JSON.parse(await canvas.getAttribute('data-camera-evidence'));
    const [x,y,z,w]=e.quaternion;
    const actual=[2*(x*z+w*y),2*(y*z-w*x),1-2*(x*x+y*y)];
    const norm=Math.hypot(...expected);
    assert.ok(actual.reduce((s,v,i)=>s+v*expected[i]/norm,0)>.999,'wrong actual camera '+direction);
    assert.ok(e.depthOK&&e.ndcBounds.every(v=>Number.isFinite(v)&&Math.abs(v)<.98),'clipped mesh '+direction);
    assert.equal(e.vertexCount,mesh.vertices.length,'camera metadata vertex count differs from UI-edited export');
    const image=await canvas.screenshot({path:folder+'/'+direction+'.png'});
    assert.ok(image.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])),'not PNG');
    assert.equal(image.toString('ascii',12,16),'IHDR');
    const raster_size=[image.readUInt32BE(16),image.readUInt32BE(20)];
    assert.ok(raster_size.every(v=>v>=100),'undersized raster');
    const screenshot_css_bounds=await canvas.boundingBox();
    assert.ok(screenshot_css_bounds);
    const dpr=await page.evaluate(()=>window.devicePixelRatio);
    const expected_raster_size=[Math.ceil(screenshot_css_bounds.width*dpr-1e-6),Math.ceil(screenshot_css_bounds.height*dpr-1e-6)];
    assert.deepEqual(raster_size,expected_raster_size,'PNG raster does not match outward-rounded CSS capture bounds');
    assert.ok(e.width>0&&e.height>0,'missing WebGL drawing-buffer dimensions');
    const after=JSON.parse(await canvas.getAttribute('data-camera-evidence'));
    assert.deepEqual(after,e,'camera changed during screenshot');
    records.push({...e,renderer_backing_size:[e.width,e.height],raster_size,expected_raster_size,screenshot_css_bounds,device_pixel_ratio:dpr,capture_policy:'canvas locator screenshot; fractional CSS bounds rounded outward; no crop',image:direction+'.png',image_sha256:hash(image),mesh_sha256:hash(raw),captured_at:new Date().toISOString(),commit:process.env.GITHUB_SHA||null,run_id:process.env.GITHUB_RUN_ID||null});
  }
  await writeFile(folder+'/camera-records.json',JSON.stringify(records,null,2));
}finally{await browser?.close();server.kill();}
