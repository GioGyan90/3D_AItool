// Browser smoke test: topology editing on the real R3F Canvas (WebGL / SwiftShader).
// Run with: npm install --no-save --no-package-lock playwright && npx playwright install chromium
// then: node scripts/topology-visual-qa.mjs
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdir,writeFile,stat,readFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {chromium} from 'playwright';

const folder='artifacts/topology-qa';
await mkdir(folder,{recursive:true});
const vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','--port','3000','--host','127.0.0.1'],{stdio:'ignore'});
let browser;
const notes={shots:[],checks:[],errors:[]};
try{
  let available=false;
  for(let i=0;i<50;i++){
    if(vite.exitCode!==null)throw Error('Vite dev server exited early');
    try{const res=await fetch('http://127.0.0.1:3000/');if(res.ok){available=true;break;}}catch{}
    await new Promise(resolve=>setTimeout(resolve,400));
  }
  assert.ok(available,'Vite app did not start');
  const executablePath=['/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/usr/bin/chromium'].find(p=>existsSync(p));
  if(!executablePath)throw Error('CI runner lacks system Chrome; install a browser explicitly');
  console.log('[QA] Using system Chrome',executablePath);
  browser=await chromium.launch({executablePath,headless:true,args:[
    '--no-sandbox','--use-gl=angle','--use-angle=swiftshader',
    '--enable-webgl','--enable-unsafe-swiftshader'
  ]});
  const page=await browser.newPage({viewport:{width:1680,height:1000},deviceScaleFactor:1});
  page.on('pageerror',error=>notes.errors.push(error.message));
  await page.goto('http://127.0.0.1:3000/',{waitUntil:'domcontentloaded'});
  console.log('[QA] Editor launch');
  assert.equal(await page.getByRole('button',{name:'魔方示例',exact:true}).count(),0,
    'Rubik demo must not appear as a standalone homepage button');
  notes.checks.push('Rubik test is absent from home navigation');
  await page.getByRole('button',{name:'布线建模',exact:true}).click({timeout:30000});
  const dialog=page.getByRole('dialog',{name:/场景顶点编辑/});
  await dialog.waitFor();
  const counts=async(v,f)=>{
    console.log('[QA] Expected counts',v,f);
    await dialog.getByText(new RegExp(`${v} 顶点 / ${f} 面`)).waitFor({timeout:15000});
    notes.checks.push(`vertices=${v},faces=${f}`);
  };
  const selectFace=async n=>{
    const field=dialog.getByLabel('控制面编号');
    if(!await field.isVisible())await dialog.getByRole('button',{name:'展开精确选择'}).click();
    await field.fill(String(n));
    await dialog.getByText(`面 #${n}：`,{exact:false}).waitFor();
  };
  const screenshot=async(name)=>{
    const region=dialog.getByLabel('3D 旋转预览');
    const canvas=region.locator('canvas');
    await canvas.waitFor();
    const hasWebgl=await canvas.evaluate(el=>Boolean(el.getContext('webgl2')||el.getContext('webgl')));
    assert.ok(hasWebgl,'3D viewer lacks WebGL context');
    const path=`${folder}/${name}.png`;
    await region.screenshot({path,animations:'disabled'});
    const file=await stat(path);
    if(['01-loop-front','03-loop-three-quarter','05-local-cut','07-extruded-inset','00-rubik-from-cube','08-rubik-angle','09-rubik-front','10-rubik-low'].includes(name)){
      const jpeg=await region.screenshot({type:'jpeg',quality:35,animations:'disabled'});
      console.log('TOPOLOGY_QA_JPEG_'+name+':'+jpeg.toString('base64'));
    }
    console.log('[QA] Screenshot',name,file.size);
    assert.ok(file.size>3500,`3D preview screenshot ${name} seems empty (${file.size} B)`);
    notes.shots.push({name,path,size:file.size});
  };
  await counts(8,6);
  await dialog.getByRole('button',{name:'塑形',exact:true}).click();
  const precision=dialog.getByRole('button',{name:'展开精确选择'});
  if(await precision.count())await precision.click();
  const changes=[];
  for(let i=0;i<8;i++){
    await dialog.getByLabel('选择顶点编号').fill(String(i));
    const before={},after={};
    for(const [axis,factor] of [['X',0.85],['Y',1.25],['Z',0.32]]){
      const field=dialog.getByLabel('顶点 '+axis,{exact:true});
      before[axis]=Number(await field.inputValue());
      assert.ok(Number.isFinite(before[axis]));
      after[axis]=before[axis]*factor;
      await field.fill(String(after[axis]));
      await field.press('Tab');
    }
    changes.push({vertex:i,before,after});
  }
  await counts(8,6);
  for(const direction of ['正面','背面','3/4','低角度']){
    await dialog.getByRole('button',{name:direction,exact:true}).first().click();
    await screenshot('H01-'+notes.shots.length);
  }
  // Scene editor exports its actual geometry via the exhibition bridge.
  await page.evaluate(()=>{window.open=(url)=>{window.__h01ExhibitionURL=String(url);return null;};});
  await dialog.getByRole('button',{name:'在 RoomBoy 展览馆查看',exact:true}).click();
  const url=await page.evaluate(()=>window.__h01ExhibitionURL);
  assert.ok(url,'Exhibition bridge did not emit a URL');
  const encoded=new URLSearchParams(new URL(url).hash.slice(1)).get('mesh');
  assert.ok(encoded,'Exhibition bridge did not emit mesh');
  const raw=Buffer.from(encoded,'base64').toString('utf8');
  await writeFile(folder+'/H01-editor-export.json',raw);
  await writeFile(folder+'/H01-exhibition-url.txt',url);
  const mesh=JSON.parse(raw);
  assert.equal(mesh.vertices.length,8);
  assert.equal(mesh.faces.length,6);
  const edges=new Map();
  for(const f of mesh.faces){
    assert.equal(f.length,4);
    for(let i=0;i<f.length;i++){
      const a=f[i],b=f[(i+1)%f.length],k=[a,b].sort((a,b)=>a-b).join(':');
      const e=edges.get(k)||[];e.push(a<b?1:-1);edges.set(k,e);
    }
  }
  assert.equal(edges.size,12);
  for(const e of edges.values())assert.deepEqual(e.sort(),[-1,1]);
  for(const c of changes)for(const [i,axis] of ['X','Y','Z'].entries())assert.ok(Math.abs(mesh.vertices[c.vertex][i]-c.after[axis])<0.0001);
  assert.deepEqual(notes.errors,[]);
  await writeFile(folder+'/H01-operations.json',JSON.stringify({stage:'H01',changes,notes},null,2));
}finally{await browser?.close();vite.kill();}
