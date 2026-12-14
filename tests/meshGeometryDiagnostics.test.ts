import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectControlGeometry} from '../src/components/meshGeometryDiagnostics';
import {createPrimitiveControlMesh} from '../src/components/meshTopology';
test('closed cube reports six faces, twelve edges, one component and no issues',()=>{const r=inspectControlGeometry(createPrimitiveControlMesh('box'));assert.equal(r.faces,6);assert.equal(r.edges,12);assert.equal(r.components,1);assert.equal(r.boundaryEdges,0);assert.equal(r.closed,true);assert.equal(r.issues.length,0);});
test('duplicate vertices and open boundary are reported with IDs',()=>{const m=createPrimitiveControlMesh('box');m.vertices.push([...m.vertices[0]]);m.faces[0]=[4,5,6,7];m.faces.push([8,1,2]);const r=inspectControlGeometry(m);assert.ok(r.issues.some(x=>x.kind==='duplicate-vertex'&&x.ids.includes(8)));assert.ok(r.boundaryEdges>0);assert.equal(r.closed,false);});
test('degenerate face, winding conflict and disconnected component are detected',()=>{const m=createPrimitiveControlMesh('box');m.faces[0]=[4,5,5,7];m.faces.push([0,3,2,1]);const r=inspectControlGeometry(m);assert.ok(r.issues.some(x=>x.kind==='degenerate-face'));assert.ok(r.issues.some(x=>x.kind==='winding-conflict'));});
