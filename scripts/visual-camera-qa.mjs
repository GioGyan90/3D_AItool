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
  // Import the committed H07 duplicate through the real project-file input.
  // The fixture carries selectedIds=[h07-qa-copy], so the edit action targets
  // the imported unlocked control mesh rather than creating a fresh cube.
  const importDiagnostics={dialogs:[],pageErrors:[],consoleErrors:[]};
  page.on('dialog',async dialog=>{importDiagnostics.dialogs.push({type:dialog.type(),message:dialog.message()});await dialog.accept();});
  page.on('pageerror',error=>importDiagnostics.pageErrors.push(String(error)));
  page.on('console',message=>{if(message.type()==='error')importDiagnostics.consoleErrors.push(message.text());});
  await page.getByLabel('打开项目文件').setInputFiles('scripts/fixtures/h07-visual-qa-duplicate.shape3d.json');
  try {
    await page.getByRole('button',{name:'编辑顶点',exact:true}).waitFor({timeout:8000});
  } catch(error) {
    importDiagnostics.headerButtons=await page.locator('header button').allInnerTexts();
    importDiagnostics.alerts=await page.getByRole('alert').allInnerTexts();
    importDiagnostics.visibleText=(await page.locator('body').innerText()).slice(0,12000);
    importDiagnostics.selectedFixture=JSON.parse((await readFile('scripts/fixtures/h07-visual-qa-duplicate.shape3d.json')).toString('utf8')).selectedIds;
    await writeFile(folder+'/project-import-diagnostics.json',JSON.stringify(importDiagnostics,null,2));
    await page.screenshot({path:folder+'/project-import-failure.png',fullPage:true});
    throw new Error('Project import did not expose the selected editable control mesh; diagnostics saved: '+String(error));
  }
  await page.getByRole('button',{name:'编辑顶点',exact:true}).click();
  const workspace=page.getByRole('dialog',{name:'场景顶点编辑'});
  await workspace.getByText('96 个顶点',{exact:false}).waitFor().catch(()=>{});
  const toolbar=workspace.getByRole('toolbar',{name:'三维视图工具栏'});
  const canvas=workspace.locator('canvas[data-preview-canvas="true"]');
  const ortho=toolbar.getByRole('button',{name:'正交投影',exact:true});
  if(await ortho.getAttribute('aria-pressed')!=='true')await ortho.click();
  const views={front:['正面',[0,0,1]],back:['背面',[0,0,-1]],side:['侧面',[1,0,0]],left:['左侧',[-1,0,0]],top:['俯视',[0,1,.00025]],bottom:['仰视',[0,-1,.00025]],angle:['3/4',[3,1.2,4]],low:['低角度',[3,-2,4]],angleLeft:['左 3/4',[-3,1.2,4]],lowLeft:['左低角度',[-3,-2,4]]};
  const hash=b=>createHash('sha256').update(b).digest('hex');
  // Exercise the real geometry-diagnostic navigation before editing: clicking a
  // diagnostic must select its referenced face/vertex in the editor, not merely
  // update a text panel. The imported H07 QA fixture is intentionally preserved.
  // Geometry diagnostics live under the dedicated Inspect tool tab; opening the editor alone defaults to Topology.
  await workspace.getByRole('group',{name:'建模工具分类'}).getByRole('button',{name:'检查',exact:true}).click();
  const issueList=workspace.getByLabel('几何异常列表');
  await issueList.waitFor();
  const issueRows=issueList.getByRole('button');
  assert.ok(await issueRows.count()>0,'H07 QA fixture must expose at least one geometry diagnostic');
  const firstIssueText=await issueRows.first().innerText();
  const faceMatch=firstIssueText.match(/编号：([\s\S]*?)(?:\n|$)/);
  const ids=(faceMatch?.[1]??'').match(/#(\d+)/g)?.map(x=>Number(x.slice(1)))??[];
  const expectedFace=ids.find(id=>id<94);
  await issueRows.first().click();
  // A diagnostic can refer to vertices, faces, or both. Never infer the
  // selected element type from a numeric ID alone: vertex #16 is also a valid
  // face index. Read the actual editor controls after the issue-row click.
  await workspace.getByRole('button',{name:'展开精确选择',exact:true}).click();
  const faceControl=workspace.getByLabel('控制面编号');
  const vertexControl=workspace.getByLabel('选择顶点编号');
  const faceCount=await faceControl.count();
  const vertexCount=await vertexControl.count();
  let selectedDiagnosticElement=false;
  if(faceCount){
    const value=await faceControl.inputValue();
    if(value!=='' && ids.includes(Number(value))) selectedDiagnosticElement=true;
  }
  if(vertexCount){
    const value=await vertexControl.inputValue();
    if(value!=='' && ids.includes(Number(value))) selectedDiagnosticElement=true;
  }
  assert.ok(selectedDiagnosticElement,
    'diagnostic click must select one of the exact face/vertex IDs reported by the issue row');
  await workspace.getByRole('button',{name:'塑形',exact:true}).click();
  await workspace.getByRole('button',{name:'展开精确选择',exact:true}).click();
  const faceId=workspace.getByLabel('控制面编号');
  await faceId.fill('0');
  await workspace.getByRole('button',{name:'面内插 · Inset',exact:true}).click();
  await workspace.getByRole('status').filter({hasText:'面内插完成'}).waitFor();
  const operationLog=[{operation:'face-inset',face:0,tool:'ReferenceTracing UI',result:'面内插完成'}];
  // Apply the edited control mesh back to the selected scene node using the
  // editor's real commit action. The parent scene then owns the modified mesh.
  await workspace.getByRole('button',{name:'应用到场景',exact:true}).click();
  await workspace.waitFor({state:'hidden'});
  const projectMenu=page.getByRole('button',{name:/项目/});
  await projectMenu.click();
  // saveProject creates and clicks a Blob-backed <a download>. Capture that
  // exact browser-generated project payload while retaining the real menu/UI action.
  await page.evaluate(() => {
    window.__studioProjectDownload = null;
    const blobs = new Map();
    const originalCreate = URL.createObjectURL.bind(URL);
    URL.createObjectURL = blob => {
      const url = originalCreate(blob);
      blobs.set(url, blob);
      return url;
    };
    const originalClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.hasAttribute('download') && this.href.startsWith('blob:')) {
        const blob = blobs.get(this.href);
        if (blob) {
          const filename = this.download;
          window.__studioProjectDownload = blob.text().then(content => ({filename, content}));
        }
      }
      return originalClick.call(this);
    };
  });
  await page.getByRole('menuitem',{name:'保存项目',exact:true}).click();
  await page.waitForFunction(() => window.__studioProjectDownload instanceof Promise);
  const capturedProject = await page.evaluate(async () => await window.__studioProjectDownload);
  assert.ok(capturedProject?.content?.length>0,'project-save UI produced no Blob payload');
  await writeFile(folder+'/asymmetric-editor-export.shape3d.json', capturedProject.content);
  const raw=await readFile(folder+'/asymmetric-editor-export.shape3d.json');
  const project=JSON.parse(raw.toString('utf8'));
  const editedNode=project.nodes.find(n=>n.id==='h07-qa-copy');
  assert.ok(editedNode?.controlMesh,'saved project omitted the edited H07 duplicate control mesh');
  const mesh=editedNode.controlMesh;
  assert.ok(mesh.vertices.length>96,'UI inset did not add control vertices');
  assert.ok(mesh.faces.length>=94,'saved duplicate lost faces');
  assert.notDeepEqual(mesh,JSON.parse((await readFile('scripts/fixtures/h07-visual-qa-duplicate.shape3d.json')).toString()).nodes.find(n=>n.id==='h07-qa-copy').controlMesh,'saved control mesh did not change from H07 fixture');
  await writeFile(folder+'/asymmetric-operations.json',JSON.stringify({fixture:'h07-qa-copy imported from shape3d project',source:'RoomBoy H07 duplicate',operations:operationLog,mesh_sha256:hash(Buffer.from(JSON.stringify(mesh))),vertexCount:mesh.vertices.length,faceCount:mesh.faces.length,project_file_sha256:hash(raw)},null,2));
  // Re-open the exact edited node for camera evidence; no geometry changes occur
  // between the saved project and the ten captures.
  await page.getByLabel('打开项目文件').setInputFiles(folder+'/asymmetric-editor-export.shape3d.json');
  await page.getByRole('button',{name:'编辑顶点',exact:true}).click();
  const captureWorkspace=page.getByRole('dialog',{name:'场景顶点编辑'});
  await captureWorkspace.waitFor({state:'visible'});
  // Re-import creates a fresh editor instance whose camera defaults to perspective.
  // Re-apply orthographic mode in this second, actual UI session before evidence capture.
  const captureToolbar=captureWorkspace.getByRole('toolbar',{name:'三维视图工具栏'});
  const captureOrtho=captureToolbar.getByRole('button',{name:'正交投影',exact:true});
  if(await captureOrtho.getAttribute('aria-pressed')!=='true') await captureOrtho.click();
  await page.waitForFunction(()=>{const el=document.querySelector('canvas[data-preview-canvas="true"]');if(!el)return false;try{return JSON.parse(el.dataset.cameraEvidence||'{}').projection==='orthographic'}catch{return false;}},{timeout:10000});
  const workspaceForCapture=captureWorkspace;
  const records=[];
  for(const [direction,[label,expected]] of Object.entries(views)){
    await workspaceForCapture.getByRole('toolbar',{name:'三维视图工具栏'}).getByRole('button',{name:label,exact:true}).click();
    await workspaceForCapture.getByRole('button',{name:label,exact:true}).waitFor({state:'visible'});
    await workspaceForCapture.getByRole('button',{name:label,exact:true}).waitFor({state:'attached'});
    const expectedVector=expected;
    await page.waitForFunction((v)=>{const el=document.querySelector('canvas[data-preview-canvas="true"]');if(!el)return false;let e;try{e=JSON.parse(el.dataset.cameraEvidence||'{}')}catch{return false}if(e.projection!=='orthographic'||!Array.isArray(e.quaternion)||e.quaternion.length!==4)return false;const [x,y,z,w]=e.quaternion;const actual=[2*(x*z+w*y),2*(y*z-w*x),1-2*(x*x+y*y)];const n=Math.hypot(...v);return actual.reduce((sum,a,i)=>sum+a*v[i]/n,0)>.999;},expectedVector,{timeout:15000}).catch(async error=>{await page.screenshot({path:folder+'/failure-'+direction+'.png',fullPage:true});await writeFile(folder+'/failure-'+direction+'.dom.txt',await page.locator('body').innerText());const diagnostics=await page.locator('canvas').evaluateAll(nodes=>nodes.map((el,i)=>({index:i,preview:el.dataset.previewCanvas||null,evidence:el.dataset.cameraEvidence||null,width:el.width,height:el.height,rect:(()=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()})));await writeFile(folder+'/failure-'+direction+'.canvases.json',JSON.stringify({requested:direction,expectedVector,diagnostics},null,2));throw error;});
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
