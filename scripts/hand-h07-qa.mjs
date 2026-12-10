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

  await page.evaluate(()=>{window.open=(url)=>{window.__h01ExhibitionURL=String(url);return null;};});
  const exportMesh=async()=>{
    await page.evaluate(()=>{window.__h01ExhibitionURL=null;});
    await dialog.getByRole('button',{name:'在 RoomBoy 展览馆查看',exact:true}).click();
    const url=await page.evaluate(()=>window.__h01ExhibitionURL);
    assert.ok(url);
    const raw=Buffer.from(new URLSearchParams(new URL(url).hash.slice(1)).get('mesh'),'base64').toString('utf8');
    return {mesh:JSON.parse(raw),raw,url};
  };
  const initial=await exportMesh();
  const bounds=(m,a)=>[Math.min(...m.vertices.map(v=>v[a])),Math.max(...m.vertices.map(v=>v[a]))];
  const near=(a,b)=>Math.abs(a-b)<1e-5;
  const [lo,hi]=bounds(initial.mesh,0),top=bounds(initial.mesh,1)[1];
  assert.ok(near(hi-lo,.85)&&near(top-bounds(initial.mesh,1)[0],1.25));
  const cuts=[];
  await dialog.getByRole('button',{name:'布线',exact:true}).click();
  for(const target of [(lo+hi)/2,lo+(hi-lo)/4,lo+3*(hi-lo)/4]){
    const before=(await exportMesh()).mesh;
    const face=before.faces.findIndex(f=>f.every(i=>near(before.vertices[i][1],top))&&Math.min(...f.map(i=>before.vertices[i][0]))<target-1e-5&&Math.max(...f.map(i=>before.vertices[i][0]))>target+1e-5);
    assert.ok(face>=0,'finger cap not found');
    const f=before.faces[face];
    const edge=f.findIndex((a,i)=>{const u=before.vertices[a],v=before.vertices[f[(i+1)%f.length]];return near(u[1],v[1])&&near(u[2],v[2])&&near((u[0]+v[0])/2,target);});
    assert.ok(edge>=0,'X edge not found');
    await selectFace(face);
    const field=dialog.getByLabel('布线起始边');
    await field.selectOption(String(edge));
    await dialog.getByRole('button',{name:'连续环线'}).click();
    await counts(before.vertices.length+4,before.faces.length+4);
    const after=(await exportMesh()).mesh;
    assert.ok(after.vertices.slice(before.vertices.length).every(v=>near(v[0],target)),'wrong cut direction or ratio');
    cuts.push({face,edge,target,vertices:after.vertices.length,faces:after.faces.length});
    await screenshot('H02-cut-'+cuts.length);
  }

  const base=(await exportMesh()).mesh;
  assert.equal(base.vertices.length,20);assert.equal(base.faces.length,18);
  const published=await fetch('https://raw.githubusercontent.com/GioGyan90/RoomBoy/main/public/exhibits/hand-h02.json');
  assert.ok(published.ok);assert.deepEqual(base,await published.json(),'H02 replay differs from published cage');
  const fingers=[];
  await dialog.getByRole('button',{name:'塑形',exact:true}).click();
  const lengths=[.74,.94,.86,.61];
  for(let k=0;k<4;k++){
    const before=(await exportMesh()).mesh;
    const center=lo+(k+.5)*(hi-lo)/4;
    const face=before.faces.findIndex(f=>f.every(i=>near(before.vertices[i][1],top))&&near(f.reduce((sum,i)=>sum+before.vertices[i][0],0)/4,center));
    assert.ok(face>=0,'missing root '+k);
    await selectFace(face);
    await dialog.getByRole('button',{name:'面挤出 · Extrude'}).click();
    await counts(before.vertices.length+4,before.faces.length+4);
    const extruded=(await exportMesh()).mesh;
    const ids=Array.from({length:4},(_,i)=>before.vertices.length+i);
    assert.ok(ids.every(i=>extruded.vertices[i][1]>top),'extrusion must point outward');
    for(const id of ids){
      await dialog.getByLabel('选择顶点编号').fill(String(id));
      const v=extruded.vertices[id];
      for(const [axis,value] of [['X',center+(v[0]-center)*.78],['Y',top+lengths[k]],['Z',v[2]*.72]]){
        const field=dialog.getByLabel('顶点 '+axis,{exact:true});
        await field.fill(String(value));await field.press('Tab');
      }
    }
    const after=(await exportMesh()).mesh;
    assert.ok(ids.every(i=>near(after.vertices[i][1],top+lengths[k])));
    assert.ok(ids.every(i=>Math.abs(after.vertices[i][0]-center)<(hi-lo)/8));
    fingers.push({root:face,ids,center,length:lengths[k]});
    await writeFile(folder+'/H03-progress.json',JSON.stringify({fingers,mesh:after}));
  }
  const h03=(await exportMesh()).mesh;
  const published03=await fetch('https://raw.githubusercontent.com/GioGyan90/RoomBoy/main/public/exhibits/hand-h03.json');
  assert.ok(published03.ok);assert.deepEqual(h03,await published03.json());
  // Split the palm horizontally to isolate a thumb root on the radial side.
  await dialog.getByRole('button',{name:'布线',exact:true}).click();
  const side=h03.faces.findIndex(f=>f.every(i=>near(h03.vertices[i][0],lo))&&f.every(i=>Math.abs(h03.vertices[i][1])<=top+1e-5));
  assert.ok(side>=0);
  const sf=h03.faces[side];
  const edge=sf.findIndex((a,i)=>{const u=h03.vertices[a],v=h03.vertices[sf[(i+1)%4]];return near(u[0],v[0])&&near(u[2],v[2])&&Math.abs(u[1]-v[1])>1;});
  assert.ok(edge>=0);await selectFace(side);
  await dialog.getByLabel('布线起始边').selectOption(String(edge));
  await dialog.getByRole('button',{name:'连续环线'}).click();
  const split=(await exportMesh()).mesh;
  assert.ok(split.vertices.length>36);
  const root=split.faces.findIndex(f=>f.every(i=>near(split.vertices[i][0],lo))&&f.every(i=>split.vertices[i][1]>=-1e-5&&split.vertices[i][1]<=top+1e-5));
  assert.ok(root>=0,'upper radial thumb root missing');
  await dialog.getByRole('button',{name:'塑形',exact:true}).click();
  await selectFace(root);
  await dialog.getByRole('button',{name:'面挤出 · Extrude'}).click();
  await counts(split.vertices.length+4,split.faces.length+4);
  const ext=(await exportMesh()).mesh;
  const ids=Array.from({length:4},(_,i)=>split.vertices.length+i);
  assert.ok(ids.every(i=>ext.vertices[i][0]<lo));
  for(const id of ids){
    await dialog.getByLabel('选择顶点编号').fill(String(id));
    const v=ext.vertices[id];
    for(const [axis,value] of [['X',lo-.34+(v[1]-.3125)*.24],['Y',.48+(v[1]-.3125)*.48],['Z',v[2]*.8]]){
      const field=dialog.getByLabel('顶点 '+axis,{exact:true});await field.fill(String(value));await field.press('Tab');
    }
  }
  const h04=(await exportMesh()).mesh;
  const published04=await fetch('https://raw.githubusercontent.com/GioGyan90/RoomBoy/main/public/exhibits/hand-h04.json');
  assert.ok(published04.ok);assert.deepEqual(h04,await published04.json());
  // A continuous wrist transition: reshape the existing four bottom cap faces
  // together, preserving their shared vertices; no individual extrusions that split the wrist.
  const bottom=bounds(h04,1)[0];
  const wristIds=h04.vertices.map((v,i)=>near(v[1],bottom)?i:-1).filter(i=>i>=0);
  assert.equal(wristIds.length,10);
  // Insert a horizontal loop in the lower palm, then move the original bottom ring.
  await dialog.getByRole('button',{name:'布线',exact:true}).click();
  const wristSide=h04.faces.findIndex(f=>f.every(i=>near(h04.vertices[i][0],lo))&&f.every(i=>h04.vertices[i][1]<=1e-5));
  assert.ok(wristSide>=0);
  const wf=h04.faces[wristSide];
  const we=wf.findIndex((a,i)=>{const u=h04.vertices[a],v=h04.vertices[wf[(i+1)%4]];return near(u[0],v[0])&&near(u[2],v[2])&&Math.abs(u[1]-v[1])>.6;});
  assert.ok(we>=0);await selectFace(wristSide);
  await dialog.getByLabel('布线起始边').selectOption(String(we));
  await dialog.getByRole('button',{name:'连续环线'}).click();
  await counts(60,58);
  const wristSplit=(await exportMesh()).mesh;
  await dialog.getByRole('button',{name:'塑形',exact:true}).click();
  for(const id of [...wristIds,...Array.from({length:10},(_,i)=>50+i)]){
    const v=wristSplit.vertices[id],end=wristIds.includes(id);
    await dialog.getByLabel('选择顶点编号').fill(String(id));
    for(const [axis,value] of [['X',v[0]*(end?.68:.88)],['Y',end?bottom-.32:bottom+.06],['Z',v[2]*(end?.82:.94)]]){
      const field=dialog.getByLabel('顶点 '+axis,{exact:true});await field.fill(String(value));await field.press('Tab');
    }
  }
  const h05=(await exportMesh()).mesh;
  const published05=await fetch('https://raw.githubusercontent.com/GioGyan90/RoomBoy/main/public/exhibits/hand-h05.json');
  assert.ok(published05.ok);assert.deepEqual(h05,await published05.json());
  const joints=[];
  // Cut each finger independently, twice, along its longitudinal edges.
  for(const finger of fingers){
    for(const fraction of [.5,.75]){
      const before=(await exportMesh()).mesh;
      const target=top+finger.length*fraction;
      let choice;
      for(let fi=0;fi<before.faces.length&&!choice;fi++){
        const f=before.faces[fi];
        if(!f.every(i=>before.vertices[i][1]>=top-1e-5&&Math.abs(before.vertices[i][0]-finger.center)<=(hi-lo)/8+1e-5))continue;
        for(let ei=0;ei<4;ei++){
          const a=before.vertices[f[ei]],b=before.vertices[f[(ei+1)%4]];
          if(near((a[1]+b[1])/2,target)&&Math.abs(a[1]-b[1])>.05){choice={fi,ei};break;}
        }
      }
      assert.ok(choice,'finger joint edge missing');
      await dialog.getByRole('button',{name:'布线',exact:true}).click();
      await selectFace(choice.fi);
      await dialog.getByLabel('布线起始边').selectOption(String(choice.ei));
      await dialog.getByRole('button',{name:'连续环线'}).click();
      await counts(before.vertices.length+4,before.faces.length+4);
      const after=(await exportMesh()).mesh;
      const ring=after.vertices.slice(before.vertices.length);
      assert.ok(ring.every(v=>near(v[1],target)));
      joints.push({center:finger.center,fraction,choice,ids:ring.map((_,i)=>before.vertices.length+i)});
    }
  }
  await dialog.getByRole('button',{name:'塑形',exact:true}).click();
  const cage=(await exportMesh()).mesh;
  for(const joint of joints){
    for(const id of joint.ids){
      const v=cage.vertices[id];
      await dialog.getByLabel('选择顶点编号').fill(String(id));
      for(const [axis,value] of [['X',joint.center+(v[0]-joint.center)*.96],['Z',v[2]*(joint.fraction===.5?1.06:.92)]]){
        const field=dialog.getByLabel('顶点 '+axis,{exact:true});await field.fill(String(value));await field.press('Tab');
      }
    }
  }
  const h06=(await exportMesh()).mesh;
  const published06=await fetch('https://raw.githubusercontent.com/GioGyan90/RoomBoy/main/public/exhibits/hand-h06.json');
  assert.ok(published06.ok);assert.deepEqual(h06,await published06.json());
  const edit=async(id,v)=>{await dialog.getByLabel('选择顶点编号').fill(String(id));for(let a=0;a<3;a++){const field=dialog.getByLabel('顶点 '+'XYZ'[a],{exact:true});await field.fill(String(v[a]));await field.press('Tab');}};
  // Thumb loop: select a side face joining the root and extruded cap.
  const thumbFace=h06.faces.findIndex(f=>f.filter(i=>ids.includes(i)).length===2);
  assert.ok(thumbFace>=0);
  const tf=h06.faces[thumbFace],te=tf.findIndex((a,i)=>ids.includes(a)!==ids.includes(tf[(i+1)%4]));
  await dialog.getByRole('button',{name:'布线',exact:true}).click();
  await selectFace(thumbFace);await dialog.getByLabel('布线起始边').selectOption(String(te));
  await dialog.getByRole('button',{name:'连续环线'}).click();await counts(96,94);
  await dialog.getByRole('button',{name:'塑形',exact:true}).click();
  const splitThumb=(await exportMesh()).mesh;
  const shaping=[];
  for(let i=0;i<splitThumb.vertices.length;i++){
    const v=splitThumb.vertices[i];
    if(v[1]>top-1e-5||v[1]<-.6||v[0]<lo-1e-5)continue;
    const factor=1+.12*Math.max(0,1-Math.abs(v[0])/.425);
    const next=[v[0],v[1],v[2]*factor];
    await edit(i,next);shaping.push({id:i,before:v,after:next});
  }
  const rest=await exportMesh();
  await writeFile(folder+'/H07-editor-export.json',rest.raw);
  await writeFile(folder+'/H07-operations.json',JSON.stringify({stage:'H07',thumbFace,te,shaping,joints},null,2));
  const bends=[];
  for(const finger of fingers){
    const pivot=top+finger.length*.5,angle=Math.PI/9;
    const moved=rest.mesh.vertices.map((v,i)=>({v,i})).filter(({v})=>v[1]>pivot+1e-5&&Math.abs(v[0]-finger.center)<(hi-lo)/8);
    assert.ok(moved.length>=8);
    for(const {v,i} of moved){const y=v[1]-pivot,z=v[2];await edit(i,[v[0],pivot+y*Math.cos(angle)-z*Math.sin(angle),y*Math.sin(angle)+z*Math.cos(angle)]);}
    const bent=await exportMesh();assert.deepEqual(bent.mesh.faces,rest.mesh.faces);
    await writeFile(folder+'/H07-bent-'+bends.length+'.json',bent.raw);
    bends.push({center:finger.center,angle,ids:moved.map(x=>x.i)});
  }
  await screenshot('H07-bent');
  for(const bend of bends)for(const id of bend.ids)await edit(id,rest.mesh.vertices[id]);
  assert.deepEqual((await exportMesh()).mesh,rest.mesh,'bend restoration differs');
  await writeFile(folder+'/H07-bend-report.json',JSON.stringify({bends,restored:true,shaping,thumbFace,te},null,2));
  const {mesh,raw,url}=await exportMesh();
  assert.ok(wristIds.every(i=>near(mesh.vertices[i][1],bottom-.32)));
  assert.equal(mesh.vertices.length,96);assert.equal(mesh.faces.length,94);
  const edges=new Map();
  for(const f of mesh.faces){assert.equal(f.length,4);assert.equal(new Set(f).size,4);for(let i=0;i<4;i++){const a=f[i],b=f[(i+1)%4],k=[a,b].sort((a,b)=>a-b).join(':');const e=edges.get(k)||[];e.push(a<b?1:-1);edges.set(k,e);}}
  for(const e of edges.values())assert.deepEqual(e.sort(),[-1,1]);
  assert.equal(mesh.vertices.length-edges.size+mesh.faces.length,2);
  assert.equal(new Set(mesh.vertices.map(v=>v.map(n=>n.toFixed(6)).join(','))).size,mesh.vertices.length);
  assert.ok(ids.every(i=>mesh.vertices[i][0]<lo));
  await writeFile(folder+'/H07-editor-export.json',raw);
  await writeFile(folder+'/H07-operations.json',JSON.stringify({stage:'H07',joints,changes,cuts,fingers,thumb:{side,edge,root,ids},wrist:{wristSide,we,wristIds},notes},null,2));
  console.log('H07_EXPORT:'+raw);
  assert.deepEqual(notes.errors,[]);
  for(const direction of ['正面','背面','侧面','3/4']){
    await dialog.getByRole('button',{name:direction,exact:true}).first().click();
    await screenshot('H07-'+direction);
  }
  const topButton=dialog.getByRole('button',{name:/^(顶部|顶面|俯视|顶视)$/}).first();
  if(await topButton.count()){
    await topButton.click();await screenshot('H07-top');
  }else{
    await dialog.getByRole('button',{name:'正交编辑',exact:true}).click();
    await dialog.getByRole('button',{name:'顶部',exact:true}).first().click();
    const board=dialog.locator('svg[viewBox="0 0 1000 1000"]:visible').first();
    await board.screenshot({path:folder+'/H07-top.png'});
    notes.shots.push({name:'H07-top',path:folder+'/H07-top.png',mode:'orthographic editor'});
  }
  await writeFile(folder+'/H07-operations.json',JSON.stringify({stage:'H07',joints,changes,cuts,fingers,thumb:{side,edge,root,ids},wrist:{wristSide,we,wristIds},notes},null,2));
  assert.deepEqual(notes.errors,[]);
}finally{await browser?.close();vite.kill();}
