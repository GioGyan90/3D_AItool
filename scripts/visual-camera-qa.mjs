import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdir,writeFile} from 'node:fs/promises';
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
  const page=await browser.newPage({viewport:{width:1680,height:1000}});
  await page.goto('http://127.0.0.1:3000');
  await page.getByRole('button',{name:'布线建模',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:/场景顶点编辑/});
  const toolbar=dialog.getByRole('toolbar',{name:'三维视图工具栏'});
  const canvas=dialog.getByLabel('3D 旋转预览').locator('canvas');
  const ortho=toolbar.getByRole('button',{name:'正交投影',exact:true});
  if(await ortho.getAttribute('aria-pressed')!=='true')await ortho.click();
  const views={front:['正面',[0,0,1]],back:['背面',[0,0,-1]],side:['侧面',[1,0,0]],left:['左侧',[-1,0,0]],top:['俯视',[0,1,.00025]],bottom:['仰视',[0,-1,.00025]],angle:['3/4',[3,1.2,4]],low:['低角度',[3,-2,4]],angleLeft:['左 3/4',[-3,1.2,4]],lowLeft:['左低角度',[-3,-2,4]]};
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
    assert.equal(e.vertexCount,8);
    await canvas.screenshot({path:folder+'/'+direction+'.png'});
    records.push(e);
  }
  await writeFile(folder+'/camera-records.json',JSON.stringify(records,null,2));
}finally{await browser?.close();server.kill();}
