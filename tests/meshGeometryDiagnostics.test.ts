import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectControlGeometry} from '../src/components/meshGeometryDiagnostics';
import {createPrimitiveControlMesh} from '../src/components/meshTopology';

test('closed cube reports six faces, twelve edges, one component and no issues',()=>{
 const r=inspectControlGeometry(createPrimitiveControlMesh('box'));
 assert.equal(r.faces,6);assert.equal(r.edges,12);assert.equal(r.components,1);
 assert.equal(r.boundaryEdges,0);assert.equal(r.closed,true);assert.equal(r.issues.length,0);
});
test('duplicate vertices and open boundary are reported with IDs',()=>{
 const m=createPrimitiveControlMesh('box');m.vertices.push([...m.vertices[0]]);
 m.faces[0]=[4,5,6,7];m.faces.push([8,1,2]);
 const r=inspectControlGeometry(m);
 assert.ok(r.issues.some(x=>x.kind==='duplicate-vertex'&&x.ids.includes(8)));
 assert.ok(r.boundaryEdges>0);assert.equal(r.closed,false);
});
test('degenerate face and winding conflict are detected independently',()=>{
 const degenerate=createPrimitiveControlMesh('box');degenerate.faces[0]=[4,5,5,7];
 assert.ok(inspectControlGeometry(degenerate).issues.some(x=>x.kind==='degenerate-face'));
 const reversed=createPrimitiveControlMesh('box');reversed.faces[0]=[7,6,5,4];
 const r=inspectControlGeometry(reversed);
 assert.ok(r.issues.some(x=>x.kind==='winding-conflict'));
});
test('non-adjacent crossing triangles are reported; indexed-neighbor cube faces are not false positives',()=>{
 const cube=inspectControlGeometry(createPrimitiveControlMesh('box'));
 assert.equal(cube.issues.some(x=>x.kind==='triangle-intersection'),false);
 const m=createPrimitiveControlMesh('box');
 const start=m.vertices.length;
 m.vertices.push([-1,-1,0],[1,-1,0],[0,1,0],[0,-.5,-1],[0,-.5,1],[0,.8,.5]);
 m.faces.push([start,start+1,start+2],[start+3,start+4,start+5]);
 const r=inspectControlGeometry(m);
 assert.ok(r.issues.some(x=>x.kind==='triangle-intersection'));
});

test('disconnected component diagnostics reference real face IDs and non-manifold edges cannot be closed',()=>{
 const disconnected=createPrimitiveControlMesh('box');
 const start=disconnected.vertices.length;
 disconnected.vertices.push([3,0,0],[4,0,0],[3,1,0]);
 disconnected.faces.push([start,start+1,start+2]);
 const report=inspectControlGeometry(disconnected);
 const issue=report.issues.find(x=>x.kind==='disconnected-components');
 assert.ok(issue);assert.ok(issue!.ids.includes(6));
 assert.equal(issue!.ids.includes(1),false);
 const nonManifold=createPrimitiveControlMesh('box');
 nonManifold.vertices.push([0,0,2]);
 nonManifold.faces.push([0,1,8]);
 const broken=inspectControlGeometry(nonManifold);
 assert.ok(broken.issues.some(x=>x.kind==='non-manifold-edge'));
 assert.equal(broken.closed,false);
});
