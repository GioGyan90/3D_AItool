import type {ControlMesh} from '../types';
type V=[number,number,number];
type Issue={kind:string;ids:number[];severity:'error'|'warning';detail:string};
const edgeKey=(a:number,b:number)=>a<b?`${a}:${b}`:`${b}:${a}`;
const sub=(a:V,b:V):V=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const cross=(a:V,b:V):V=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const dot=(a:V,b:V)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const len=(a:V)=>Math.hypot(...a);
export type GeometryReport={issues:Issue[];vertices:number;edges:number;faces:number;components:number;boundaryEdges:number;closed:boolean;bounds:V;limitations:string[]};
/** Indexed-cage diagnostics. Intersection tests operate on fan-triangulated polygons and skip triangle pairs sharing an indexed vertex. */
export function inspectControlGeometry(mesh:ControlMesh,tolerance=1e-7):GeometryReport{
 const issues:Issue[]=[],v=mesh.vertices as V[],f=mesh.faces;
 const edgeOwners=new Map<string,{face:number;from:number;to:number}[]>(), adjacency=Array.from({length:f.length},()=>new Set<number>());
 const add=(kind:string,ids:number[],severity:'error'|'warning',detail:string)=>issues.push({kind,ids,severity,detail});
 const quant=new Map<string,number[]>();
 v.forEach((p,i)=>{const k=p.map(x=>Math.round(x/tolerance)).join(':');const old=quant.get(k);if(old)add('duplicate-vertex',[old[0],i],'error','不同索引顶点在容差内重合');else quant.set(k,[i]);});
 const faceNormals:(V|null)[]=f.map((face,fi)=>{
  if(face.length<3){add('degenerate-face',[fi],'error','少于三个顶点');return null;}
  if(new Set(face).size<face.length){add('degenerate-face',[fi],'error','面包含重复顶点索引或零长度边');return null;}
  let n:V=[0,0,0];for(let j=0;j<face.length;j++){const a=v[face[j]],b=v[face[(j+1)%face.length]];if(!a||!b){add('invalid-index',[fi],'error','面引用无效顶点');return null;}const c=cross(a,b);n=[n[0]+c[0],n[1]+c[1],n[2]+c[2]];}
  if(len(n)<=tolerance){add('degenerate-face',[fi],'error','面面积接近零');return null;}return n;
 });
 void faceNormals; // Keep computed normals available for future orientation diagnostics without an unused-local lint error.
 f.forEach((face,fi)=>face.forEach((a,j)=>{const b=face[(j+1)%face.length],k=edgeKey(a,b),owners=edgeOwners.get(k)??[];owners.push({face:fi,from:a,to:b});edgeOwners.set(k,owners);if(owners.length>2)add('non-manifold-edge',[a,b,...owners.map(x=>x.face)],'error','边被超过两个面共享');}));
 for(const [key,owners] of edgeOwners){if(owners.length===2){const [a,b]=owners;if(a.from!==b.to||a.to!==b.from)add('winding-conflict',[a.face,b.face,...key.split(':').map(Number)],'error','共享边绕序相同');adjacency[a.face].add(b.face);adjacency[b.face].add(a.face);}}
 const boundaryEdges=[...edgeOwners.values()].filter(x=>x.length===1).length;
 const visited=new Set<number>(),componentFaces:number[][]=[];
 for(let i=0;i<f.length;i++)if(!visited.has(i)){const stack=[i],members:number[]=[];visited.add(i);while(stack.length){const current=stack.pop()!;members.push(current);for(const j of adjacency[current])if(!visited.has(j)){visited.add(j);stack.push(j);}}componentFaces.push(members.sort((a,b)=>a-b));}
 const components=componentFaces.length;
 if(components>1){const ordered=[...componentFaces].sort((a,b)=>b.length-a.length);const detached=ordered.slice(1).flat().sort((a,b)=>a-b);add('disconnected-components',detached,'warning',`检测到 ${components} 个面连通分量；编号仅列出非主连通分量的实际面索引`);}
 const lengths=[...edgeOwners.entries()].map(([k])=>{const [a,b]=k.split(':').map(Number);return len(sub(v[a],v[b]));}).filter(x=>x>tolerance).sort((a,b)=>a-b);
 const median=lengths.length?lengths[Math.floor(lengths.length/2)]:0;
 if(median)edgeOwners.forEach((owners,k)=>{const [a,b]=k.split(':').map(Number),d=len(sub(v[a],v[b]));if(d>median*8)add('stretched-edge',[a,b,...owners.map(x=>x.face)],'warning',`边长 ${d.toPrecision(4)}，中位边长 ${median.toPrecision(4)}`);});
 const bounds:[number,number,number]=[0,1,2].map(axis=>v.length?Math.max(...v.map(p=>p[axis]))-Math.min(...v.map(p=>p[axis])):0) as V;
 // Fan triangulation is intentionally conservative: only non-coplanar segment/triangle crossings
 // are reported. Coplanar overlap and concave n-gon triangulation need a robust external predicate.
 const triangles:{face:number;ids:[number,number,number]}[]=[];
 f.forEach((face,faceId)=>{for(let i=1;i<face.length-1;i++)triangles.push({face:faceId,ids:[face[0],face[i],face[i+1]]});});
 const segmentHit=(p:V,q:V,a:V,b:V,c:V)=>{const dir=sub(q,p),e1=sub(b,a),e2=sub(c,a),h=cross(dir,e2),det=dot(e1,h);if(Math.abs(det)<tolerance)return false;const inv=1/det,s=sub(p,a),u=inv*dot(s,h);if(u< -tolerance||u>1+tolerance)return false;const r=cross(s,e1),w=inv*dot(dir,r);if(w< -tolerance||u+w>1+tolerance)return false;const t=inv*dot(e2,r);return t>tolerance&&t<1-tolerance;};
 const aabb=(t:{ids:[number,number,number]})=>{const ps=t.ids.map(i=>v[i]);return [0,1,2].map(k=>[Math.min(...ps.map(p=>p[k])),Math.max(...ps.map(p=>p[k]))]);};
 for(let i=0;i<triangles.length;i++)for(let j=i+1;j<triangles.length;j++){const A=triangles[i],B=triangles[j];if(A.ids.some(x=>B.ids.includes(x)))continue;const ba=aabb(A),bb=aabb(B);if(ba.some((r,k)=>r[1]<bb[k][0]-tolerance||bb[k][1]<r[0]-tolerance))continue;const [a,b,c]=A.ids.map(x=>v[x]),[d,e,g]=B.ids.map(x=>v[x]);if(segmentHit(a,b,d,e,g)||segmentHit(b,c,d,e,g)||segmentHit(c,a,d,e,g)||segmentHit(d,e,a,b,c)||segmentHit(e,g,a,b,c)||segmentHit(g,d,a,b,c))add('triangle-intersection',[A.face,B.face,...A.ids,...B.ids],'error','非邻接三角形发生非共面穿越');}
 const nonManifoldEdges=[...edgeOwners.values()].filter(owners=>owners.length>2).length;
 return {issues,vertices:v.length,edges:edgeOwners.size,faces:f.length,components,boundaryEdges,closed:edgeOwners.size>0&&boundaryEdges===0&&nonManifoldEdges===0&&[...edgeOwners.values()].every(owners=>owners.length===2),bounds,limitations:['仅检查索引共享；几何上重合但索引不同的接触可能被重复点检查发现。','多边形使用扇形三角化；凹多边形可能产生错误三角片。','共面重叠、切触和极小角度相交不保证检出。','组件穿模仅通过非邻接三角形非共面穿越近似检测；不是完整布尔/自交证明。']};
}
